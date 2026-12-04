//! Semantic validation for the v2 gauge/dashboard model.
//!
//! Structure (types, unknown keys, enum values) is enforced by serde at
//! parse time; this module enforces everything serde *can't* see — range
//! sanity, threshold ordering, ULID well-formedness, color-string syntax,
//! motion parameter bounds, budget caps — and reports every finding with a
//! JSON field path so both humans and models get actionable messages.
//!
//! Findings are errors vs. warnings. Errors mean the file must not be
//! trusted as-is; warnings mean it renders but probably surprises someone.

use base64::Engine as _;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use super::model::{
    DashFile, GaugeData, GaugeFile, ImageKind, MotionSpec, OnWhenOp, StyleTokens,
    BUILTIN_RENDERERS, MAX_RENDERER_SOURCE_BYTES, RENDERER_API, SCHEMA_VERSION,
};

/// Hard cap on a single embedded image, decoded. A gauge file is JSON and
/// travels through the AI path and the clipboard, so an unbounded data URL
/// is a denial-of-service waiting to happen.
pub const MAX_IMAGE_BYTES: usize = 2 * 1024 * 1024;

/// Size above which an image is worth a second look (not an error).
pub const IMAGE_WARN_BYTES: usize = 256 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
pub struct Finding {
    /// JSON field path, e.g. `data.range.max`.
    pub path: String,
    pub message: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
pub struct ValidationReport {
    pub errors: Vec<Finding>,
    pub warnings: Vec<Finding>,
}

impl ValidationReport {
    fn error(&mut self, path: &str, message: impl Into<String>) {
        self.errors.push(Finding {
            path: path.to_string(),
            message: message.into(),
        });
    }
    fn warning(&mut self, path: &str, message: impl Into<String>) {
        self.warnings.push(Finding {
            path: path.to_string(),
            message: message.into(),
        });
    }
    pub fn is_ok(&self) -> bool {
        self.errors.is_empty()
    }
}

/// Validate a gauge file. Structural shape was already checked at parse.
pub fn validate_gauge(g: &GaugeFile) -> ValidationReport {
    let mut r = ValidationReport::default();

    if g.schema_version != SCHEMA_VERSION {
        r.error(
            "schema_version",
            format!("must be {SCHEMA_VERSION}; this build cannot read other versions"),
        );
    }
    validate_ulid(&mut r, "id", &g.id);
    if g.name.trim().is_empty() {
        r.error("name", "must not be empty");
    }

    // --- data binding ---
    if g.data.channel.trim().is_empty() {
        r.error("data.channel", "must not be empty");
    }
    for (i, f) in g.data.fallbacks.iter().enumerate() {
        if f.trim().is_empty() {
            r.error(&format!("data.fallbacks[{i}]"), "must not be empty");
        }
    }
    if g.data.range.min >= g.data.range.max {
        r.error(
            "data.range",
            format!(
                "min ({}) must be less than max ({})",
                g.data.range.min, g.data.range.max
            ),
        );
    }
    validate_threshold(&mut r, "data.warn", g.data.warn, &g.data.range, "warning");
    validate_threshold(&mut r, "data.crit", g.data.crit, &g.data.range, "critical");
    validate_threshold(
        &mut r,
        "data.low_warn",
        g.data.low_warn,
        &g.data.range,
        "low warning",
    );
    validate_threshold(
        &mut r,
        "data.low_crit",
        g.data.low_crit,
        &g.data.range,
        "low critical",
    );
    if let (Some(warn), Some(crit)) = (g.data.warn, g.data.crit) {
        if warn >= crit {
            r.error(
                "data.warn",
                format!("high warning ({warn}) must be below high critical ({crit})"),
            );
        }
    }
    if let (Some(low_warn), Some(low_crit)) = (g.data.low_warn, g.data.low_crit) {
        if low_warn <= low_crit {
            r.error(
                "data.low_warn",
                format!("low warning ({low_warn}) must be above low critical ({low_crit})"),
            );
        }
    }
    if g.data.digits > 6 {
        r.error(
            "data.digits",
            format!("{} exceeds the maximum of 6", g.data.digits),
        );
    }
    validate_on_when(&mut r, &g.data);
    if g.data.on_when.is_some() && g.renderer.source.is_none() && g.renderer.id != "led" {
        r.warning(
            "data.on_when",
            format!(
                "\"{}\" does not read on_when — only lamp renderers and custom painters do",
                g.renderer.id
            ),
        );
    }

    // --- renderer ---
    if g.renderer.id.trim().is_empty() {
        r.error("renderer.id", "must not be empty");
    } else if g.renderer.source.is_none() && !BUILTIN_RENDERERS.contains(&g.renderer.id.as_str()) {
        r.error(
            "renderer.id",
            format!(
                "\"{}\" is not a built-in renderer; a gauge with a custom renderer id must inline its source",
                g.renderer.id
            ),
        );
    }
    if let Some(source) = &g.renderer.source {
        if g.renderer.api.as_deref() != Some(RENDERER_API) {
            r.error(
                "renderer.api",
                format!("required and must be \"{RENDERER_API}\" when renderer.source is present"),
            );
        }
        if source.len() > MAX_RENDERER_SOURCE_BYTES {
            r.error(
                "renderer.source",
                format!(
                    "{} bytes exceeds the {} byte budget",
                    source.len(),
                    MAX_RENDERER_SOURCE_BYTES
                ),
            );
        }
    } else if let Some(api) = &g.renderer.api {
        // api without source is meaningless — drop it rather than fail.
        r.warning(
            "renderer.api",
            format!("api (\"{api}\") is ignored without renderer.source"),
        );
    }

    // --- style / motion / assets ---
    validate_style(&mut r, "style", &g.style);
    validate_motion(&mut r, "motion", &g.motion);
    validate_assets(&mut r, &g.assets);
    // Blink is lamp behaviour: the host derives the phase, and only the `led`
    // renderer (or a custom painter, which can read `frame.lamp`) draws it.
    // Enabled elsewhere it is silently inert — and, before the host grew the
    // guard, pinned the frame loop at full rate for nothing.
    if g.renderer.source.is_none()
        && g.renderer.id != "led"
        && g.motion.blink.as_ref().and_then(|b| b.enabled).unwrap_or(false)
    {
        r.warning(
            "motion.blink.enabled",
            format!(
                "\"{}\" does not draw lamp state — blink only affects the led \
                 renderer and custom painters, so this setting does nothing",
                g.renderer.id
            ),
        );
    }
    if let Some(face) = &g.style.face {
        if let Some(image) = &face.image {
            if !g.assets.images.iter().any(|a| &a.id == image) {
                r.error(
                    "style.face.image",
                    format!("asset id \"{image}\" is not in the gauge assets"),
                );
            }
        }
    }
    if let Some(needle) = &g.style.needle {
        if let Some(image) = &needle.image {
            if !g.assets.images.iter().any(|a| &a.id == image) {
                r.error(
                    "style.needle.image",
                    format!("asset id \"{image}\" is not in the gauge assets"),
                );
            }
        }
    }
    if let Some(lamp) = &g.style.lamp {
        for (field, id) in [("on_image", &lamp.on_image), ("off_image", &lamp.off_image)] {
            if let Some(image) = id {
                if !g.assets.images.iter().any(|a| &a.id == image) {
                    r.error(
                        &format!("style.lamp.{field}"),
                        format!("asset id \"{image}\" is not in the gauge assets"),
                    );
                }
            }
        }
        if lamp.text_only.unwrap_or(false)
            && (lamp.on_image.is_some() || lamp.off_image.is_some())
        {
            r.warning(
                "style.lamp.text_only",
                "a text lamp draws its name; the on_image / off_image artwork is ignored",
            );
        }
        if lamp.text_only.unwrap_or(false) && g.name.trim().is_empty() {
            r.warning(
                "style.lamp.text_only",
                "a text lamp draws its name, and the name is empty — nothing is rendered",
            );
        }
        if !lamp.text_only.unwrap_or(false)
            && lamp.on_image.is_some() != lamp.off_image.is_some()
        {
            r.warning(
                "style.lamp",
                "on_image and off_image should be set together — the missing state \
                 falls back to the other one, dimmed by off_dim",
            );
        }
    }

    r
}

/// Validate a dashboard file.
pub fn validate_dash(d: &DashFile) -> ValidationReport {
    let mut r = ValidationReport::default();

    if d.schema_version != SCHEMA_VERSION {
        r.error(
            "schema_version",
            format!("must be {SCHEMA_VERSION}; this build cannot read other versions"),
        );
    }
    if d.name.trim().is_empty() {
        r.error("name", "must not be empty");
    }
    if d.pages.is_empty() {
        r.error("pages", "a dashboard needs at least one page");
    }

    let mut page_ids: Vec<&str> = Vec::new();
    for (pi, page) in d.pages.iter().enumerate() {
        let base = format!("pages[{pi}]");
        if page.id.trim().is_empty() {
            r.error(&format!("{base}.id"), "must not be empty");
        } else if page_ids.contains(&page.id.as_str()) {
            r.error(
                &format!("{base}.id"),
                format!("duplicate page id \"{}\"", page.id),
            );
        } else {
            page_ids.push(&page.id);
        }
        if page.name.trim().is_empty() {
            r.error(&format!("{base}.name"), "must not be empty");
        }
        if let Some(bg) = &page.background {
            if let Some(color) = &bg.color {
                if !is_valid_color(color) {
                    r.error(
                        &format!("{base}.background.color"),
                        format!("\"{color}\" is not a CSS color (use #rrggbb / #rrggbbaa / rgb() / rgba())"),
                    );
                }
            }
            if let Some(image) = &bg.image {
                if !d.assets.images.iter().any(|a| &a.id == image) {
                    r.error(
                        &format!("{base}.background.image"),
                        format!("asset id \"{image}\" is not in the dashboard assets"),
                    );
                }
            }
        }
        for (ii, item) in page.items.iter().enumerate() {
            let ibase = format!("{base}.items[{ii}]");
            validate_ulid(&mut r, &format!("{ibase}.gauge_ref"), &item.gauge_ref);
            let l = &item.layout;
            if !(0.0..=1.0).contains(&l.x) || !(0.0..=1.0).contains(&l.y) {
                r.error(&format!("{ibase}.layout"), "x and y must be within 0..1");
            }
            if l.w <= 0.0 || l.h <= 0.0 {
                r.error(&format!("{ibase}.layout"), "w and h must be greater than 0");
            }
            if l.w > 1.0 || l.h > 1.0 {
                r.error(&format!("{ibase}.layout"), "w and h must be within 0..1");
            }
            if l.x + l.w > 1.000_001 {
                r.warning(
                    &format!("{ibase}.layout"),
                    format!(
                        "gauge extends past the right edge (x + w = {:.3})",
                        l.x + l.w
                    ),
                );
            }
            if l.y + l.h > 1.000_001 {
                r.warning(
                    &format!("{ibase}.layout"),
                    format!(
                        "gauge extends past the bottom edge (y + h = {:.3})",
                        l.y + l.h
                    ),
                );
            }
            if let Some(tokens) = &item.style_overrides {
                validate_style(&mut r, &format!("{ibase}.style_overrides"), tokens);
            }
            if let Some(motion) = &item.motion_overrides {
                validate_motion(&mut r, &format!("{ibase}.motion_overrides"), motion);
            }
        }
    }

    if let Some(defaults) = &d.defaults {
        if let Some(tokens) = &defaults.style {
            validate_style(&mut r, "defaults.style", tokens);
        }
        if let Some(motion) = &defaults.motion {
            validate_motion(&mut r, "defaults.motion", motion);
        }
    }

    validate_assets(&mut r, &d.assets);

    r
}

fn validate_threshold(
    r: &mut ValidationReport,
    path: &str,
    value: Option<f64>,
    range: &super::model::Range,
    label: &str,
) {
    let Some(v) = value else { return };
    if v < range.min || v > range.max {
        r.warning(
            path,
            format!(
                "{label} threshold ({v}) lies outside the display range {}..{} and will never show",
                range.min, range.max
            ),
        );
    }
}

fn op_id(op: OnWhenOp) -> &'static str {
    match op {
        OnWhenOp::Truthy => "truthy",
        OnWhenOp::Gt => "gt",
        OnWhenOp::Gte => "gte",
        OnWhenOp::Lt => "lt",
        OnWhenOp::Lte => "lte",
        OnWhenOp::Eq => "eq",
        OnWhenOp::Neq => "neq",
    }
}

/// The lamp state rule must be answerable: every op except `truthy` needs a
/// threshold, and a stray value on `truthy` is a mistake worth flagging.
fn validate_on_when(r: &mut ValidationReport, data: &GaugeData) {
    let Some(rule) = &data.on_when else { return };
    let needs_value = rule.op != OnWhenOp::Truthy;
    match rule.value {
        Some(v) => {
            if !v.is_finite() {
                r.error(
                    "data.on_when.value",
                    format!("{v} is not a finite number"),
                );
            }
            if !needs_value {
                r.warning(
                    "data.on_when.value",
                    format!("ignored by op \"{}\" — truthy only tests for non-zero", op_id(rule.op)),
                );
            }
        }
        None => {
            if needs_value {
                r.error(
                    "data.on_when.value",
                    format!("required for op \"{}\"", op_id(rule.op)),
                );
            }
        }
    }
}

fn validate_style(r: &mut ValidationReport, base: &str, tokens: &StyleTokens) {
    if let Some(palette) = &tokens.palette {
        let fields: [(&str, &Option<String>); 10] = [
            ("face", &palette.face),
            ("face_accent", &palette.face_accent),
            ("needle", &palette.needle),
            ("hub", &palette.hub),
            ("trim", &palette.trim),
            ("label", &palette.label),
            ("value", &palette.value),
            ("warn", &palette.warn),
            ("crit", &palette.crit),
            ("plate", &palette.plate),
        ];
        for (name, value) in fields {
            if let Some(color) = value {
                if !is_valid_color(color) {
                    r.error(
                        &format!("{base}.palette.{name}"),
                        format!("\"{color}\" is not a CSS color (use #rrggbb / #rrggbbaa / rgb() / rgba())"),
                    );
                }
            }
        }
        if let Some(color) = &palette.glow {
            if !is_valid_color(color) {
                r.error(
                    &format!("{base}.palette.glow"),
                    format!("\"{color}\" is not a CSS color"),
                );
            }
        }
    }
    if let Some(face) = &tokens.face {
        if let Some(radius) = face.radius {
            if !(0.0..=0.5).contains(&radius) {
                r.error(
                    &format!("{base}.face.radius"),
                    format!("{radius} must be within 0..0.5"),
                );
            }
        }
    }
    if let Some(dial) = &tokens.dial {
        if let Some(start) = dial.start_deg {
            if !(0.0..360.0).contains(&start) {
                r.error(
                    &format!("{base}.dial.start_deg"),
                    format!("{start} must be within 0..360 (degrees clockwise from 12 o'clock)"),
                );
            }
        }
        if let Some(sweep) = dial.sweep_deg {
            if !(30.0..=360.0).contains(&sweep) {
                r.error(
                    &format!("{base}.dial.sweep_deg"),
                    format!("{sweep} must be within 30..360 degrees"),
                );
            }
        }
        if let (Some(start), Some(sweep)) = (dial.start_deg, dial.sweep_deg) {
            if start + sweep > 720.0 {
                r.error(
                    &format!("{base}.dial"),
                    "start_deg + sweep_deg must not exceed 720 (two full turns)",
                );
            }
        }
    }
    if let Some(lamp) = &tokens.lamp {
        for (name, value) in [("glow", lamp.glow), ("off_dim", lamp.off_dim)] {
            if let Some(v) = value {
                if !(0.0..=1.0).contains(&v) {
                    r.error(
                        &format!("{base}.lamp.{name}"),
                        format!("{v} must be within 0..1"),
                    );
                }
            }
        }
        for (name, id) in [("on_image", &lamp.on_image), ("off_image", &lamp.off_image)] {
            if let Some(s) = id {
                if s.trim().is_empty() {
                    r.error(
                        &format!("{base}.lamp.{name}"),
                        "must not be empty (leave the field out instead)",
                    );
                }
            }
        }
    }
}

fn validate_motion(r: &mut ValidationReport, base: &str, spec: &MotionSpec) {
    if let Some(preset) = &spec.preset {
        if preset.trim().is_empty() {
            r.warning(
                &format!("{base}.preset"),
                "empty preset id is ignored (leave the field out instead)",
            );
        }
    }
    if let Some(tau) = spec.tau_ms {
        if tau <= 0.0 {
            r.error(
                &format!("{base}.tau_ms"),
                format!("{tau} must be greater than 0"),
            );
        } else if tau > 5_000.0 {
            r.warning(
                &format!("{base}.tau_ms"),
                format!("{tau} ms is very slow — is that intended?"),
            );
        }
    }
    if let Some(stiffness) = spec.stiffness {
        if stiffness <= 0.0 {
            r.error(
                &format!("{base}.stiffness"),
                format!("{stiffness} must be greater than 0"),
            );
        }
    }
    if let Some(damping) = spec.damping_ratio {
        if damping <= 0.0 {
            r.error(
                &format!("{base}.damping_ratio"),
                format!("{damping} must be greater than 0"),
            );
        } else if damping > 2.0 {
            r.warning(
                &format!("{base}.damping_ratio"),
                format!("{damping} is heavily damped and will move like the EMA model"),
            );
        }
    }
    for (name, value) in [
        ("rise_scale", spec.rise_scale),
        ("fall_scale", spec.fall_scale),
    ] {
        if let Some(v) = value {
            if v <= 0.0 {
                r.error(
                    &format!("{base}.{name}"),
                    format!("{v} must be greater than 0"),
                );
            } else if v > 10.0 {
                r.warning(
                    &format!("{base}.{name}"),
                    format!("{v} is a very aggressive response multiplier"),
                );
            }
        }
    }
    if let Some(slew) = spec.max_slew {
        if slew <= 0.0 {
            r.error(
                &format!("{base}.max_slew"),
                format!("{slew} must be greater than 0"),
            );
        }
    }
    if let Some(deadband) = spec.deadband {
        if !(0.0..0.5).contains(&deadband) {
            r.error(
                &format!("{base}.deadband"),
                format!("{deadband} must be within 0..0.5"),
            );
        }
    }
    if let Some(jitter) = spec.jitter {
        if jitter < 0.0 {
            r.error(
                &format!("{base}.jitter"),
                format!("{jitter} must not be negative"),
            );
        }
    }
    if let Some(spike) = &spec.spike {
        if let Some(fraction) = spike.fraction {
            if !(0.0..=1.0).contains(&fraction) {
                r.error(
                    &format!("{base}.spike.fraction"),
                    format!("{fraction} must be within 0..1"),
                );
            }
        }
        if let Some(hold) = spike.hold_ms {
            if hold < 0.0 {
                r.error(
                    &format!("{base}.spike.hold_ms"),
                    format!("{hold} must not be negative"),
                );
            }
        }
    }
    if let Some(hz) = spec.refresh_hz {
        if !(1.0..=120.0).contains(&hz) {
            r.error(
                &format!("{base}.refresh_hz"),
                format!("{hz} must be within 1..120"),
            );
        }
    }
    if let Some(blink) = &spec.blink {
        if let Some(period) = blink.period_ms {
            if period <= 0.0 {
                r.error(
                    &format!("{base}.blink.period_ms"),
                    format!("{period} must be greater than 0"),
                );
            } else if period > 10_000.0 {
                r.warning(
                    &format!("{base}.blink.period_ms"),
                    format!("{period} ms is a very slow blink — is that intended?"),
                );
            }
        }
        if let Some(duty) = blink.duty {
            if duty <= 0.0 || duty > 1.0 {
                r.error(
                    &format!("{base}.blink.duty"),
                    format!("{duty} must be within 0..1 (exclusive of 0, so the lamp is visible)"),
                );
            }
        }
        if let Some(phase) = blink.phase_ms {
            if phase < 0.0 {
                r.error(
                    &format!("{base}.blink.phase_ms"),
                    format!("{phase} must not be negative"),
                );
            }
        }
    }
    if let Some(elements) = &spec.elements {
        for (name, element) in [
            ("needle", &elements.needle),
            ("value", &elements.value),
            ("bar", &elements.bar),
            ("zone", &elements.zone),
        ] {
            if let Some(sub) = element {
                if sub.elements.is_some() {
                    r.error(
                        &format!("{base}.elements.{name}.elements"),
                        "per-element motion only supports one level — the element inherits the parent spec",
                    );
                }
                if sub.blink.is_some() {
                    r.error(
                        &format!("{base}.elements.{name}.blink"),
                        "blink is a whole-gauge behaviour, not a per-element one",
                    );
                }
                validate_motion(r, &format!("{base}.elements.{name}"), sub);
            }
        }
    }
}

fn validate_assets(r: &mut ValidationReport, assets: &super::model::Assets) {
    for (i, font) in assets.fonts.iter().enumerate() {
        if font.family.trim().is_empty() {
            r.error(&format!("assets.fonts[{i}].family"), "must not be empty");
        }
        if let Err(e) = base64::engine::general_purpose::STANDARD.decode(&font.data) {
            r.error(
                &format!("assets.fonts[{i}].data"),
                format!("not valid base64 ({e})"),
            );
        }
    }
    let mut image_ids: Vec<&str> = Vec::new();
    for (i, image) in assets.images.iter().enumerate() {
        if image.id.trim().is_empty() {
            r.error(&format!("assets.images[{i}].id"), "must not be empty");
        } else if image_ids.contains(&image.id.as_str()) {
            r.error(
                &format!("assets.images[{i}].id"),
                format!("duplicate asset id \"{}\"", image.id),
            );
        } else {
            image_ids.push(&image.id);
        }
        match base64::engine::general_purpose::STANDARD.decode(&image.data) {
            Err(e) => r.error(
                &format!("assets.images[{i}].data"),
                format!("not valid base64 ({e})"),
            ),
            Ok(bytes) => {
                let path = format!("assets.images[{i}]");
                if bytes.len() > MAX_IMAGE_BYTES {
                    r.error(
                        &format!("{path}.data"),
                        format!(
                            "{} bytes exceeds the {MAX_IMAGE_BYTES} byte image budget",
                            bytes.len()
                        ),
                    );
                } else if bytes.len() > IMAGE_WARN_BYTES {
                    r.warning(
                        &format!("{path}.data"),
                        format!(
                            "{} bytes is a large embedded image (warning above {IMAGE_WARN_BYTES})",
                            bytes.len()
                        ),
                    );
                }
                if image.kind == ImageKind::Svg {
                    validate_svg(r, &path, &bytes);
                }
            }
        }
    }
}

/// Conservative SVG check.
///
/// An inline SVG is rendered as an *image*, where browsers already refuse to
/// run scripts — but the same document reaches exporters, the clipboard and
/// future renderers, so a document that carries active content is rejected at
/// the door rather than trusted downstream.
///
/// Matching is done on attribute *names* and URL values, not on substrings:
/// `onload = "…"`, `href = "https:…"` and `xlink:href='//host'` are the same
/// declarations as their unspaced, double-quoted spellings, and a substring
/// blocklist sees none of them.
fn validate_svg(r: &mut ValidationReport, path: &str, bytes: &[u8]) {
    let Ok(text) = std::str::from_utf8(bytes) else {
        r.error(&format!("{path}.data"), "svg asset is not valid UTF-8");
        return;
    };
    let lower = strip_xml_comments(&text.to_ascii_lowercase());

    const FORBIDDEN: [&str; 6] = [
        "<script",
        "<foreignobject",
        "<iframe",
        "<embed",
        "<object",
        "<!entity",
    ];
    for needle in FORBIDDEN {
        if lower.contains(needle) {
            r.error(
                &format!("{path}.data"),
                format!("svg asset contains active content (\"{needle}\")"),
            );
            return;
        }
    }
    if lower.contains("javascript:") {
        r.error(
            &format!("{path}.data"),
            "svg asset contains active content (\"javascript:\")",
        );
        return;
    }

    for attribute in svg_attributes(&lower) {
        // Namespace prefixes (`xlink:href`, `ev:onload`) do not change what
        // the attribute means.
        let name = attribute
            .name
            .rsplit(':')
            .next()
            .unwrap_or(attribute.name);
        if is_event_attribute(name) {
            r.error(
                &format!("{path}.data"),
                format!(
                    "svg asset declares the event handler attribute \"{}\"",
                    attribute.name
                ),
            );
            return;
        }
        if matches!(name, "href" | "src") {
            if let Some(value) = attribute.value {
                if is_external_url(value) {
                    r.error(
                        &format!("{path}.data"),
                        "svg asset references an external document — inline every resource",
                    );
                    return;
                }
            }
        }
    }

    // `url(...)` may also appear in a `style` attribute or a `<style>` block,
    // where the attribute scan cannot see it.
    for value in css_urls(&lower) {
        if is_external_url(value) {
            r.error(
                &format!("{path}.data"),
                "svg asset references an external document — inline every resource",
            );
            return;
        }
    }
}

/// Remove `<!-- … -->` spans so a URL mentioned in a comment is not mistaken
/// for a reference (and vice versa: comments are inert either way).
fn strip_xml_comments(lower: &str) -> String {
    let mut out = String::with_capacity(lower.len());
    let mut rest = lower;
    while let Some(start) = rest.find("<!--") {
        out.push_str(&rest[..start]);
        match rest[start + 4..].find("-->") {
            Some(end) => rest = &rest[start + 4 + end + 3..],
            None => return out,
        }
    }
    out.push_str(rest);
    out
}

/// One attribute declaration of one element in a lower-cased SVG document.
struct SvgAttribute<'a> {
    name: &'a str,
    value: Option<&'a str>,
}

/// Attribute names and values of every element in a lower-cased document.
///
/// A hand-rolled scan rather than a parser: the input is untrusted, but all
/// this needs is to be more accurate than `contains`, and it must not reject
/// the namespace declarations every real SVG carries
/// (`xmlns="http://www.w3.org/2000/svg"` is not a reference to a document).
fn svg_attributes(lower: &str) -> Vec<SvgAttribute<'_>> {
    let mut out = Vec::new();
    let bytes = lower.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] != b'<' {
            i += 1;
            continue;
        }
        // Element interior: up to the first `>` outside a quoted value.
        let body_start = i + 1;
        let mut j = body_start;
        let mut quote: Option<u8> = None;
        while j < bytes.len() {
            let b = bytes[j];
            match quote {
                Some(q) => {
                    if b == q {
                        quote = None;
                    }
                }
                None => {
                    if b == b'"' || b == b'\'' {
                        quote = Some(b);
                    } else if b == b'>' {
                        break;
                    }
                }
            }
            j += 1;
        }
        let body = &lower[body_start..j.min(bytes.len())];
        let b = body.as_bytes();
        // The element name is the first token; everything after it is an
        // attribute declaration.
        let mut k = 0;
        while k < b.len() && !b[k].is_ascii_whitespace() && b[k] != b'/' && b[k] != b'>' {
            k += 1;
        }
        while k < b.len() {
            while k < b.len() && (b[k].is_ascii_whitespace() || b[k] == b'/') {
                k += 1;
            }
            let name_start = k;
            while k < b.len()
                && !b[k].is_ascii_whitespace()
                && b[k] != b'='
                && b[k] != b'/'
                && b[k] != b'>'
            {
                k += 1;
            }
            if k == name_start {
                k += 1;
                continue;
            }
            let name = &body[name_start..k];
            while k < b.len() && b[k].is_ascii_whitespace() {
                k += 1;
            }
            let mut value = None;
            if k < b.len() && b[k] == b'=' {
                k += 1;
                while k < b.len() && b[k].is_ascii_whitespace() {
                    k += 1;
                }
                if k < b.len() && (b[k] == b'"' || b[k] == b'\'') {
                    let q = b[k];
                    k += 1;
                    let value_start = k;
                    while k < b.len() && b[k] != q {
                        k += 1;
                    }
                    value = Some(&body[value_start..k]);
                    k += 1;
                } else {
                    let value_start = k;
                    while k < b.len() && !b[k].is_ascii_whitespace() && b[k] != b'>' {
                        k += 1;
                    }
                    value = Some(&body[value_start..k]);
                }
            }
            out.push(SvgAttribute { name, value });
        }
        i = j.saturating_add(1);
    }
    out
}

/// `onload`, `onclick`, `onbegin` … — `on` followed by letters. Attribute
/// names cannot contain whitespace, so the scan has already normalised
/// `onload = "…"` to a name and a value.
fn is_event_attribute(name: &str) -> bool {
    let Some(rest) = name.strip_prefix("on") else {
        return false;
    };
    !rest.is_empty() && rest.bytes().all(|b| b.is_ascii_alphanumeric())
}

/// True when a URL names another document: an absolute URL (`https:`,
/// `//host`, `file:`) or an executable scheme (`javascript:`).
///
/// Fragments (`#lamp`) and `data:` URIs are self-contained — Illustrator-style
/// SVGs embed their rasters as `data:` images — so they are not external.
fn is_external_url(value: &str) -> bool {
    let value = value.trim().trim_matches(|c| c == '"' || c == '\'');
    if value.starts_with("//") {
        return true;
    }
    let Some(colon) = value.find(':') else {
        return false;
    };
    let scheme = &value[..colon];
    if scheme.is_empty() || !scheme.as_bytes()[0].is_ascii_alphabetic() {
        return false;
    }
    if !scheme
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'-' || b == b'.')
    {
        return false;
    }
    !scheme.eq_ignore_ascii_case("data")
}

/// Values inside `url(...)` anywhere in the document (a `style` attribute or
/// a `<style>` block).
fn css_urls(lower: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut rest = lower;
    while let Some(start) = rest.find("url(") {
        let after = &rest[start + 4..];
        let Some(end) = after.find(')') else { break };
        out.push(after[..end].trim().trim_matches(|c| c == '"' || c == '\''));
        rest = &after[end..];
    }
    out
}

// --- primitive syntax checks -----------------------------------------------

/// ULIDs are 26 Crockford base32 characters (`0-9 A-H J K M N P-T V-Z`,
/// case-insensitive). A hand-editable id must still be one so dashboard
/// references survive renames.
pub fn is_valid_ulid(s: &str) -> bool {
    if s.len() != 26 {
        return false;
    }
    s.bytes().all(|b| {
        matches!(b,
            b'0'..=b'9'
            | b'A'..=b'H' | b'J' | b'K' | b'M' | b'N'
            | b'P'..=b'T' | b'V'..=b'Z'
            | b'a'..=b'h' | b'j' | b'k' | b'm' | b'n'
            | b'p'..=b't' | b'v'..=b'z')
    })
}

fn validate_ulid(r: &mut ValidationReport, path: &str, value: &str) {
    if !is_valid_ulid(value) {
        r.error(
            path,
            format!(
                "\"{value}\" is not a ULID (26 Crockford base32 characters, e.g. \"{}\")",
                super::model::new_id()
            ),
        );
    }
}

/// Accept `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, `rgb(r,g,b)`,
/// `rgba(r,g,b,a)`, and `transparent`. Anything else is a validation
/// error — the AI-facing schema is deliberately narrow.
pub fn is_valid_color(s: &str) -> bool {
    let s = s.trim();
    if s == "transparent" {
        return true;
    }
    if let Some(hex) = s.strip_prefix('#') {
        return matches!(hex.len(), 3 | 4 | 6 | 8) && hex.bytes().all(|b| b.is_ascii_hexdigit());
    }
    let lower = s.to_ascii_lowercase();
    if let Some(rest) = lower.strip_prefix("rgb(") {
        return rest.ends_with(')')
            && rest.trim_end_matches(')').split(',').count() == 3
            && rest
                .trim_end_matches(')')
                .split(',')
                .all(|p| p.trim().parse::<u8>().is_ok());
    }
    if let Some(rest) = lower.strip_prefix("rgba(") {
        let inner = rest.trim_end_matches(')');
        let parts: Vec<&str> = inner.split(',').map(|p| p.trim()).collect();
        return rest.ends_with(')')
            && parts.len() == 4
            && parts[..3].iter().all(|p| p.parse::<u8>().is_ok())
            && parts[3].parse::<f64>().is_ok();
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dash::v2::model::{Assets, GaugeData, Palette, Range, RendererRef};

    fn valid_gauge() -> GaugeFile {
        GaugeFile {
            schema_version: SCHEMA_VERSION,
            id: super::super::model::new_id(),
            name: "RPM".into(),
            data: GaugeData {
                channel: "rpm".into(),
                fallbacks: vec![],
                units: Some("rpm".into()),
                range: Range {
                    min: 0.0,
                    max: 8000.0,
                },
                warn: Some(6500.0),
                crit: Some(7400.0),
                low_warn: None,
                low_crit: None,
                on_when: None,
                digits: 0,
                peak_hold: None,
                enabled_condition: None,
            },
            renderer: RendererRef {
                id: "analog-dial".into(),
                source: None,
                api: None,
            },
            style: StyleTokens::default(),
            motion: MotionSpec::default(),
            assets: Assets::default(),
        }
    }

    #[test]
    fn valid_gauge_passes() {
        let r = validate_gauge(&valid_gauge());
        assert!(r.is_ok(), "unexpected findings: {:?}", r.errors);
    }

    #[test]
    fn face_image_must_exist_in_the_gauge_assets() {
        let mut g = valid_gauge();
        g.style.face = Some(crate::dash::v2::model::FaceStyle {
            image: Some("missing".into()),
            ..Default::default()
        });
        let r = validate_gauge(&g);
        assert!(
            r.errors
                .iter()
                .any(|f| f.path == "style.face.image" && f.message.contains("missing")),
            "{:?}",
            r.errors
        );

        g.assets.images = vec![crate::dash::v2::model::ImageAsset {
            id: "missing".into(),
            kind: crate::dash::v2::model::ImageKind::Svg,
            data: "PHN2Zy8+".into(),
        }];
        let r = validate_gauge(&g);
        assert!(r.is_ok(), "unexpected findings: {:?}", r.errors);
    }

    /// A lamp gauge with both states pointing at embedded SVG assets.
    fn lamp_gauge() -> GaugeFile {
        use crate::dash::v2::model::{
            BlinkSpec, ImageAsset, ImageKind, LampStyle, OnWhen, OnWhenOp,
        };
        let mut g = valid_gauge();
        g.name = "OIL".into();
        g.renderer.id = "led".into();
        g.renderer.api = None;
        g.data.range = Range {
            min: 0.0,
            max: 1.0,
        };
        g.data.warn = None;
        g.data.crit = None;
        g.data.on_when = Some(OnWhen {
            op: OnWhenOp::Truthy,
            value: None,
            invert: None,
        });
        g.style.lamp = Some(LampStyle {
            on_image: Some("lamp-on".into()),
            off_image: Some("lamp-off".into()),
            ..Default::default()
        });
        g.motion.blink = Some(BlinkSpec::default());
        g.assets.images = vec![
            ImageAsset {
                id: "lamp-on".into(),
                kind: ImageKind::Svg,
                data: "PHN2Zy8+".into(),
            },
            ImageAsset {
                id: "lamp-off".into(),
                kind: ImageKind::Svg,
                data: "PHN2Zy8+".into(),
            },
        ];
        g
    }

    #[test]
    fn a_complete_lamp_gauge_validates_cleanly() {
        let r = validate_gauge(&lamp_gauge());
        assert!(
            r.is_ok() && r.warnings.is_empty(),
            "unexpected findings: {:?} / {:?}",
            r.errors,
            r.warnings
        );
    }

    #[test]
    fn lamp_images_must_exist_in_the_gauge_assets() {
        let mut g = lamp_gauge();
        g.style.lamp.as_mut().unwrap().on_image = Some("missing".into());
        let r = validate_gauge(&g);
        assert!(
            r.errors
                .iter()
                .any(|f| f.path == "style.lamp.on_image" && f.message.contains("missing")),
            "{:?}",
            r.errors
        );
    }

    #[test]
    fn an_asymmetric_lamp_pair_warns() {
        let mut g = lamp_gauge();
        g.style.lamp.as_mut().unwrap().off_image = None;
        let r = validate_gauge(&g);
        assert!(r.is_ok());
        assert!(
            r.warnings.iter().any(|f| f.path == "style.lamp"),
            "{:?}",
            r.warnings
        );
    }

    #[test]
    fn a_text_lamp_validates_without_artwork() {
        let mut g = lamp_gauge();
        g.style.lamp = Some(crate::dash::v2::model::LampStyle {
            text_only: Some(true),
            label: Some(true),
            ..Default::default()
        });
        g.assets.images.clear();
        let r = validate_gauge(&g);
        assert!(
            r.is_ok() && r.warnings.is_empty(),
            "unexpected findings: {:?} / {:?}",
            r.errors,
            r.warnings
        );
    }

    #[test]
    fn a_text_lamp_ignores_artwork_with_a_warning() {
        let mut g = lamp_gauge();
        g.style.lamp.as_mut().unwrap().text_only = Some(true);
        let r = validate_gauge(&g);
        assert!(
            r.errors.is_empty(),
            "artwork beside text_only must stay valid: {:?}",
            r.errors
        );
        assert!(
            r.warnings
                .iter()
                .any(|f| f.path == "style.lamp.text_only"),
            "{:?}",
            r.warnings
        );
    }

    #[test]
    fn a_text_lamp_without_a_name_warns_that_it_draws_nothing() {
        let mut g = lamp_gauge();
        g.name = "   ".into();
        g.style.lamp = Some(crate::dash::v2::model::LampStyle {
            text_only: Some(true),
            ..Default::default()
        });
        g.assets.images.clear();
        let r = validate_gauge(&g);
        // The empty name is already an error of its own; the warning explains
        // the consequence for the lamp, which the name error does not.
        assert!(
            r.warnings
                .iter()
                .any(|f| f.path == "style.lamp.text_only"),
            "{:?}",
            r.warnings
        );
    }

    #[test]
    fn lamp_bounds_are_enforced() {
        let mut g = lamp_gauge();
        g.style.lamp.as_mut().unwrap().glow = Some(1.5);
        g.style.lamp.as_mut().unwrap().off_dim = Some(-0.1);
        let r = validate_gauge(&g);
        assert!(r
            .errors
            .iter()
            .any(|f| f.path == "style.lamp.glow"));
        assert!(r
            .errors
            .iter()
            .any(|f| f.path == "style.lamp.off_dim"));
    }

    #[test]
    fn on_when_requires_a_threshold_except_for_truthy() {
        use crate::dash::v2::model::{OnWhen, OnWhenOp};
        let mut g = lamp_gauge();
        g.data.on_when = Some(OnWhen {
            op: OnWhenOp::Gte,
            value: None,
            invert: None,
        });
        let r = validate_gauge(&g);
        assert!(
            r.errors.iter().any(|f| f.path == "data.on_when.value"),
            "{:?}",
            r.errors
        );

        g.data.on_when = Some(OnWhen {
            op: OnWhenOp::Gte,
            value: Some(0.5),
            invert: None,
        });
        assert!(validate_gauge(&g).is_ok());
    }

    #[test]
    fn on_when_value_is_ignored_by_truthy() {
        use crate::dash::v2::model::{OnWhen, OnWhenOp};
        let mut g = lamp_gauge();
        g.data.on_when = Some(OnWhen {
            op: OnWhenOp::Truthy,
            value: Some(1.0),
            invert: None,
        });
        let r = validate_gauge(&g);
        assert!(r.is_ok());
        assert!(r.warnings.iter().any(|f| f.path == "data.on_when.value"));
    }

    #[test]
    fn on_when_on_a_non_lamp_renderer_warns() {
        let mut g = lamp_gauge();
        g.renderer.id = "analog-dial".into();
        let r = validate_gauge(&g);
        assert!(r.warnings.iter().any(|f| f.path == "data.on_when"));
    }

    #[test]
    fn blink_bounds_are_enforced() {
        use crate::dash::v2::model::BlinkSpec;
        let mut g = lamp_gauge();
        g.motion.blink = Some(BlinkSpec {
            enabled: Some(true),
            period_ms: Some(0.0),
            duty: Some(0.0),
            phase_ms: Some(-5.0),
        });
        let r = validate_gauge(&g);
        for path in [
            "motion.blink.period_ms",
            "motion.blink.duty",
            "motion.blink.phase_ms",
        ] {
            assert!(
                r.errors.iter().any(|f| f.path == path),
                "missing {path}: {:?}",
                r.errors
            );
        }
    }

    #[test]
    fn blink_is_not_a_per_element_setting() {
        use crate::dash::v2::model::{BlinkSpec, MotionElements, MotionSpec};
        let mut g = lamp_gauge();
        g.motion.elements = Some(MotionElements {
            needle: Some(Box::new(MotionSpec {
                blink: Some(BlinkSpec::default()),
                ..Default::default()
            })),
            ..Default::default()
        });
        let r = validate_gauge(&g);
        assert!(
            r.errors
                .iter()
                .any(|f| f.path == "motion.elements.needle.blink"),
            "{:?}",
            r.errors
        );
    }

    #[test]
    fn blink_on_a_non_lamp_renderer_warns() {
        use crate::dash::v2::model::BlinkSpec;
        // Blink is lamp behaviour; on a dial it is inert.
        let mut g = lamp_gauge();
        g.renderer.id = "analog-dial".into();
        g.motion.blink = Some(BlinkSpec {
            enabled: Some(true),
            ..Default::default()
        });
        let r = validate_gauge(&g);
        assert!(
            r.warnings
                .iter()
                .any(|f| f.path == "motion.blink.enabled"),
            "{:?}",
            r.warnings
        );

        // A custom painter may read `frame.lamp`, so it is not warned about.
        g.renderer.id = "my-lamp".into();
        g.renderer.source = Some("function drawDynamic() {}".into());
        g.renderer.api = Some(crate::dash::v2::model::RENDERER_API.into());
        let r = validate_gauge(&g);
        assert!(
            !r.warnings.iter().any(|f| f.path == "motion.blink.enabled"),
            "{:?}",
            r.warnings
        );
    }

    #[test]
    fn needle_image_must_exist_in_the_gauge_assets() {
        use crate::dash::v2::model::NeedleStyle;
        let mut g = valid_gauge();
        g.style.needle = Some(NeedleStyle {
            image: Some("missing".into()),
            ..Default::default()
        });
        let r = validate_gauge(&g);
        assert!(
            r.errors
                .iter()
                .any(|f| f.path == "style.needle.image"),
            "{:?}",
            r.errors
        );
    }

    #[test]
    fn svg_with_active_content_is_rejected() {
        use crate::dash::v2::model::{ImageAsset, ImageKind};
        use base64::Engine as _;
        for payload in [
            r#"<svg><script>alert(1)</script></svg>"#,
            r#"<svg onload="alert(1)"/>"#,
            r#"<svg><use href="http://evil/x.svg#a"/></svg>"#,
            r#"<svg><image xlink:href="https://evil/x.png"/></svg>"#,
            // Spacing and quoting variants a substring blocklist misses.
            r#"<svg onload = "alert(1)"/>"#,
            r#"<svg onerror ='alert(1)'/>"#,
            r#"<svg><use href = "https://evil/x.svg#a"/></svg>"#,
            r#"<svg><use href = 'https://evil/x.svg#a'/></svg>"#,
            r#"<svg><image xlink:href='//evil/x.png'/></svg>"#,
            r#"<svg><a href="//evil/x">x</a></svg>"#,
            r#"<svg><rect style="fill:url( 'https://evil/p.svg#g' )"/></svg>"#,
            r#"<svg><style>@import url(//evil/x.css);</style></svg>"#,
            // Element / scheme matching stays case-insensitive.
            r#"<svg><SCRIPT>alert(1)</SCRIPT></svg>"#,
            r#"<svg><foreignObject/></svg>"#,
            r#"<svg><use href="JAVASCRIPT:alert(1)"/></svg>"#,
        ] {
            let mut g = lamp_gauge();
            g.assets.images[0].data =
                base64::engine::general_purpose::STANDARD.encode(payload);
            g.assets.images[0].kind = ImageKind::Svg;
            let r = validate_gauge(&g);
            assert!(
                r.errors.iter().any(|f| f.path == "assets.images[0].data"),
                "not rejected: {payload}"
            );
        }

        // A plain, self-contained SVG still passes.
        let mut g = lamp_gauge();
        g.assets.images[0] = ImageAsset {
            id: "lamp-on".into(),
            kind: ImageKind::Svg,
            data: base64::engine::general_purpose::STANDARD
                .encode(r#"<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>"#),
        };
        assert!(validate_gauge(&g).is_ok());

        // So does real exported art: namespace declarations are not external
        // references, local fragment hrefs and `data:` images are inline, and
        // a URL inside a comment is inert.
        let mut g = lamp_gauge();
        g.assets.images[0] = ImageAsset {
            id: "lamp-on".into(),
            kind: ImageKind::Svg,
            data: base64::engine::general_purpose::STANDARD.encode(
                r##"<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 10 10">
                    <!-- exported by https://example.com/tool -->
                    <defs><linearGradient id="g"><stop offset="0" stop-color="#fff"/></linearGradient></defs>
                    <rect width="10" height="10" fill="url(#g)"/>
                    <use xlink:href="#g"/>
                    <image href="data:image/png;base64,iVBORw0KGgo="/>
                </svg>"##,
            ),
        };
        assert!(
            validate_gauge(&g).is_ok(),
            "self-contained SVG must stay valid: {:?}",
            validate_gauge(&g).errors
        );
    }

    #[test]
    fn oversized_images_are_rejected_and_large_ones_warn() {
        use crate::dash::v2::model::ImageKind;
        use base64::Engine as _;
        let mut g = lamp_gauge();
        g.assets.images[0].kind = ImageKind::Png;
        g.assets.images[0].data = base64::engine::general_purpose::STANDARD
            .encode(vec![0u8; MAX_IMAGE_BYTES + 1]);
        let r = validate_gauge(&g);
        assert!(
            r.errors
                .iter()
                .any(|f| f.path == "assets.images[0].data" && f.message.contains("budget")),
            "{:?}",
            r.errors
        );

        let mut g = lamp_gauge();
        g.assets.images[0].kind = ImageKind::Png;
        g.assets.images[0].data = base64::engine::general_purpose::STANDARD
            .encode(vec![0u8; IMAGE_WARN_BYTES + 1]);
        let r = validate_gauge(&g);
        assert!(r.is_ok());
        assert!(
            r.warnings
                .iter()
                .any(|f| f.path == "assets.images[0].data"),
            "{:?}",
            r.warnings
        );
    }

    #[test]
    fn reversed_range_is_an_error_with_path() {        let mut g = valid_gauge();
        g.data.range = Range {
            min: 100.0,
            max: 0.0,
        };
        let r = validate_gauge(&g);
        assert!(r.errors.iter().any(|f| f.path == "data.range"));
    }

    #[test]
    fn warn_above_crit_is_an_error() {
        let mut g = valid_gauge();
        g.data.warn = Some(7800.0);
        let r = validate_gauge(&g);
        assert!(r.errors.iter().any(|f| f.path == "data.warn"));
    }

    #[test]
    fn threshold_outside_range_warns() {
        let mut g = valid_gauge();
        g.data.crit = Some(9000.0);
        let r = validate_gauge(&g);
        assert!(r.warnings.iter().any(|f| f.path == "data.crit"));
        assert!(r.is_ok());
    }

    #[test]
    fn unknown_builtin_renderer_without_source_is_an_error() {
        let mut g = valid_gauge();
        g.renderer.id = "smiley-face".into();
        let r = validate_gauge(&g);
        assert!(r.errors.iter().any(|f| f.path == "renderer.id"));
    }

    #[test]
    fn custom_renderer_with_source_requires_api() {
        let mut g = valid_gauge();
        g.renderer.id = "my-dial".into();
        g.renderer.source = Some("function render() {}".into());
        let r = validate_gauge(&g);
        assert!(r.errors.iter().any(|f| f.path == "renderer.api"));

        g.renderer.api = Some(RENDERER_API.into());
        let r = validate_gauge(&g);
        assert!(r.is_ok(), "unexpected findings: {:?}", r.errors);
    }

    #[test]
    fn bad_color_reports_palette_path() {
        let mut g = valid_gauge();
        g.style.palette = Some(Palette {
            needle: Some("not-a-color".into()),
            ..Default::default()
        });
        let r = validate_gauge(&g);
        assert!(r
            .errors
            .iter()
            .any(|f| f.path == "style.palette.needle" && f.message.contains("not-a-color")));
    }

    #[test]
    fn element_motion_may_not_nest() {
        let mut g = valid_gauge();
        g.motion.elements = Some(super::super::model::MotionElements {
            needle: Some(Box::new(MotionSpec {
                elements: Some(super::super::model::MotionElements::default()),
                ..Default::default()
            })),
            ..Default::default()
        });
        let r = validate_gauge(&g);
        assert!(r
            .errors
            .iter()
            .any(|f| f.path == "motion.elements.needle.elements"));
    }

    #[test]
    fn refresh_hz_bounds() {
        let mut g = valid_gauge();
        g.motion.refresh_hz = Some(240.0);
        let r = validate_gauge(&g);
        assert!(r.errors.iter().any(|f| f.path == "motion.refresh_hz"));
    }

    #[test]
    fn ulid_and_color_primitives() {
        assert!(is_valid_ulid("01J8DASHRPM000000000000000"));
        assert!(is_valid_ulid("01j8dashrpm000000000000000"));
        assert!(!is_valid_ulid("01J8DASH")); // too short
        assert!(!is_valid_ulid("01I8DASHRPM000000000000000")); // I/L/O/U excluded

        assert!(is_valid_color("#1a1f2a"));
        assert!(is_valid_color("#1a1f2acc"));
        assert!(is_valid_color("#abc"));
        assert!(is_valid_color("rgb(10, 20, 30)"));
        assert!(is_valid_color("rgba(10,20,30,0.5)"));
        assert!(is_valid_color("transparent"));
        assert!(!is_valid_color("red")); // deliberately narrow
        assert!(!is_valid_color("#12345"));
        assert!(!is_valid_color("teal-ish"));
    }
}
