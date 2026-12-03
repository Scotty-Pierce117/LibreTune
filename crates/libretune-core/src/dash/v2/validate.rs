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
    DashFile, GaugeFile, MotionSpec, StyleTokens, BUILTIN_RENDERERS, MAX_RENDERER_SOURCE_BYTES,
    RENDERER_API, SCHEMA_VERSION,
};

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
        if let Err(e) = base64::engine::general_purpose::STANDARD.decode(&image.data) {
            r.error(
                &format!("assets.images[{i}].data"),
                format!("not valid base64 ({e})"),
            );
        }
    }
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

    #[test]
    fn reversed_range_is_an_error_with_path() {
        let mut g = valid_gauge();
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
