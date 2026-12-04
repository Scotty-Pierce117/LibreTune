//! v2 gauge & dashboard model — LibreTune's own JSON format.
//!
//! This is the source of truth for the gauge-overhaul format (`.ltgauge` /
//! `.ltdash`, `schema_version: 2`): a clean, AI-writable vocabulary with no
//! TunerStudio heritage. The old TS-shaped model in `super::{types, parser,
//! writer, templates}` keeps compiling alongside until the Phase-3 frontend
//! swap deletes it.
//!
//! Design rules the whole overhaul depends on:
//!
//! 1. **Everything is optional in the style/motion layers.** Gauge files hold
//!    *partials*; the cascade (built-in family default → preset → app default
//!    → dashboard default → gauge → instance) fills in the rest during
//!    resolution (Phase 2). `Option` + `skip_serializing_if` keep files small.
//! 2. **Colors are CSS strings** (`#rrggbb`, `#rrggbbaa`, `rgb()/rgba()`),
//!    centralized in [`Palette`] — one vocabulary, no per-element color
//!    fields that could disagree.
//! 3. **Ids are ULIDs.** Renaming a gauge never breaks a dashboard reference.
//! 4. **Unknown keys are errors** (`deny_unknown_fields` everywhere) — a
//!    typo from a model or a human must surface, not silently vanish.
//! 5. **One crate defines all four consumers:** this module derives
//!    `Serialize`/`Deserialize` (file IO + Tauri payloads), `JsonSchema`
//!    (AI tool schemas), and `TS` (TypeScript bindings generated into
//!    `packages/gauge-core/src/generated/` via `cargo test export_bindings`).

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// File-format version this build reads and writes.
pub const SCHEMA_VERSION: u32 = 2;

/// Drawing API version AI-authored renderer scripts are written against.
pub const RENDERER_API: &str = "ltgauge-draw/1";

/// Hard cap on inline renderer source (sandbox budget, Phase 5).
pub const MAX_RENDERER_SOURCE_BYTES: usize = 64 * 1024;

/// The curated built-in renderer set (Phase 3 implements them; forkable by
/// id + inline source). AI-authored gauges may use any id but must carry
/// their own `source`.
pub const BUILTIN_RENDERERS: &[&str] = &[
    "analog-dial",
    "tach",
    "arc-sweep",
    "round",
    "h-bar",
    "v-bar",
    "segmented-bar",
    "digital-readout",
    "trend",
    "histogram",
    "fuel-meter",
    "led",
];

/// Generate a fresh ULID for a gauge/page id.
pub fn new_id() -> String {
    ulid::Ulid::generate().to_string()
}

// ---------------------------------------------------------------------------
// Gauge file (.ltgauge)
// ---------------------------------------------------------------------------

/// A self-contained gauge definition: data binding, renderer, style partial,
/// motion partial, and embedded assets.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
#[ts(export, export_to = "../../../packages/gauge-core/src/generated/")]
pub struct GaugeFile {
    /// Must equal [`SCHEMA_VERSION`]; other values are rejected at parse.
    pub schema_version: u32,
    /// ULID — stable across renames, referenced by dashboard instances.
    pub id: String,
    /// Human-facing name (also the default on-gauge title).
    pub name: String,
    pub data: GaugeData,
    pub renderer: RendererRef,
    /// Style partial — every field optional, merged by the cascade.
    #[serde(default, skip_serializing_if = "StyleTokens::is_unset")]
    pub style: StyleTokens,
    /// Motion partial — every field optional, merged by the cascade.
    #[serde(default, skip_serializing_if = "MotionSpec::is_unset")]
    pub motion: MotionSpec,
    #[serde(default, skip_serializing_if = "Assets::is_empty")]
    pub assets: Assets,
}

/// Data binding and display thresholds of one gauge.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
#[ts(export, export_to = "../../../packages/gauge-core/src/generated/")]
pub struct GaugeData {
    /// Primary ECU output channel name (case-insensitive host-side lookup).
    pub channel: String,
    /// Alternate channel names accepted at bind time (e.g. `["MAP"]`).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub fallbacks: Vec<String>,
    /// Unit suffix shown in the readout (e.g. `"kPa"`). Empty = none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub units: Option<String>,
    pub range: Range,
    /// High-side warning threshold, in channel units.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub warn: Option<f64>,
    /// High-side critical threshold, in channel units.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub crit: Option<f64>,
    /// Low-side warning threshold, in channel units.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub low_warn: Option<f64>,
    /// Low-side critical threshold, in channel units.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub low_crit: Option<f64>,
    /// When an indicator lamp is lit (lamp renderers only).
    ///
    /// Absent keeps the historical `led` rule — lit above the range
    /// midpoint — so gauges authored before this token existed do not move.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub on_when: Option<OnWhen>,
    /// Decimal digits in the value readout.
    #[serde(default, skip_serializing_if = "is_zero_u32")]
    pub digits: u32,
    /// Draw a peak-hold marker at the highest value seen (the old
    /// `ShowHistory` behaviour).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub peak_hold: Option<bool>,
    /// Optional INI boolean expression; gauge hidden when false.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub enabled_condition: Option<String>,
}

/// The rule that lights an indicator lamp.
///
/// Evaluated by the host against the **raw** channel value, so a motion
/// preset can never make a warning lamp lag behind the sensor. `jitter`
/// from the motion layer acts as a hysteresis band on the flip.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
#[ts(export, export_to = "../../../packages/gauge-core/src/generated/")]
pub struct OnWhen {
    pub op: OnWhenOp,
    /// Threshold, in channel units. Required for every op except `truthy`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub value: Option<f64>,
    /// Swap the result (a low-oil switch that reads 1 when healthy).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub invert: Option<bool>,
}

/// Comparison used by [`OnWhen`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../../packages/gauge-core/src/generated/")]
pub enum OnWhenOp {
    /// Non-zero (boolean channels and switches).
    Truthy,
    Gt,
    Gte,
    Lt,
    Lte,
    Eq,
    Neq,
}

/// Inclusive display range. `min < max` is validated.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
#[ts(export, export_to = "../../../packages/gauge-core/src/generated/")]
pub struct Range {
    pub min: f64,
    pub max: f64,
}

/// Which renderer draws this gauge, and where its code lives.
///
/// Without `source` the id names a built-in resolved from the engine.
/// With `source` the gauge is forked/AI-authored and fully self-contained
/// (export never needs the engine's copy); `api` is then required.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
#[ts(export, export_to = "../../../packages/gauge-core/src/generated/")]
pub struct RendererRef {
    /// Renderer id — a [`BUILTIN_RENDERERS`] entry, or any name when
    /// `source` is present.
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
    /// Renderer API version (e.g. [`RENDERER_API`]); required with `source`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub api: Option<String>,
}

// ---------------------------------------------------------------------------
// Style tokens
// ---------------------------------------------------------------------------

/// Partial style layer. Fields are merged most-specific-wins by the
/// cascade; a gauge that sets nothing renders with family defaults.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
#[ts(export, export_to = "../../../packages/gauge-core/src/generated/")]
pub struct StyleTokens {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub palette: Option<Palette>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub face: Option<FaceStyle>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bezel: Option<BezelStyle>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ticks: Option<TickStyle>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub labels: Option<LabelStyle>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub needle: Option<NeedleStyle>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub readout: Option<ReadoutStyle>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<TitleStyle>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub zones: Option<ZoneStyle>,
    /// Indicator lamp artwork and placement (lamp renderers only).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lamp: Option<LampStyle>,
    /// Dial clocking — where the scale starts and how far it sweeps.
    /// Circular renderers only; unset keeps the renderer's own geometry.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dial: Option<DialStyle>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effects: Option<EffectStyle>,
}

impl StyleTokens {
    /// True when no token is set — the layer is skipped in the cascade and
    /// omitted from serialized files.
    pub fn is_unset(&self) -> bool {
        *self == Self::default()
    }
}

/// The single color vocabulary. All colors are CSS strings; anything set
/// here overrides the family/preset default of the same name.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
#[ts(export, export_to = "../../../packages/gauge-core/src/generated/")]
pub struct Palette {
    /// Gauge face / panel background.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub face: Option<String>,
    /// Face accent (gradients, inset edges).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub face_accent: Option<String>,
    /// Needle (or bar fill / primary line).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub needle: Option<String>,
    /// Needle hub / center cap.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hub: Option<String>,
    /// Tick marks and structural lines.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trim: Option<String>,
    /// Static text (titles, tick labels).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    /// Live value text.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub value: Option<String>,
    /// Warning zone / state.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub warn: Option<String>,
    /// Critical zone / state.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub crit: Option<String>,
    /// Readout plate backdrop.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plate: Option<String>,
    /// Glow color (needle tip, live dot).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub glow: Option<String>,
}

/// Face material and geometry. Colors come from [`Palette`].
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
#[ts(export, export_to = "../../../packages/gauge-core/src/generated/")]
pub struct FaceStyle {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub material: Option<FaceMaterial>,
    /// Corner rounding, fraction of half the short edge (0..0.5). Rect
    /// faces only; circular renderers ignore it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub radius: Option<f64>,
    /// Inset of the face inside the component box, fraction of short edge.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub inset: Option<f64>,
    /// Asset id of a face image (overrides `material` when set).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../../packages/gauge-core/src/generated/")]
pub enum FaceMaterial {
    Flat,
    Gradient,
    Brushed,
    Carbon,
    Matte,
    Image,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
#[ts(export, export_to = "../../../packages/gauge-core/src/generated/")]
pub struct BezelStyle {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub style: Option<BezelKind>,
    /// Bezel width, fraction of face radius.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub width: Option<f64>,
    /// Draw the inner highlight ring.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub highlight: Option<bool>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../../packages/gauge-core/src/generated/")]
pub enum BezelKind {
    Flat,
    Metallic,
    Double,
    None,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
#[ts(export, export_to = "../../../packages/gauge-core/src/generated/")]
pub struct TickStyle {
    /// Number of major ticks across the range.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub major: Option<u32>,
    /// Minor ticks between adjacent majors.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub minor_per_major: Option<u32>,
    /// Major tick length, fraction of face radius.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub length: Option<f64>,
    /// Major tick width, fraction of face radius.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub width: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub placement: Option<TickLabelPlacement>,
    /// Hide tick labels when the face is too small for them.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub skip_small: Option<bool>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../../packages/gauge-core/src/generated/")]
pub enum TickLabelPlacement {
    Inside,
    Outside,
}

/// Tick-label typography and placement.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
#[ts(export, export_to = "../../../packages/gauge-core/src/generated/")]
pub struct LabelStyle {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font: Option<FontRef>,
    /// Font size, fraction of face radius.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size: Option<f64>,
    /// Label rotation (degrees) — mostly for bar-style renderers.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rotation: Option<f64>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
#[ts(export, export_to = "../../../packages/gauge-core/src/generated/")]
pub struct NeedleStyle {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shape: Option<NeedleShape>,
    /// Needle length, fraction of face radius.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub length: Option<f64>,
    /// Needle width at the base, fraction of face radius.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub width: Option<f64>,
    /// How much the needle thins from base to tip (0..1).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub taper: Option<f64>,
    /// Hub (center cap) radius, fraction of face radius.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hub_radius: Option<f64>,
    /// Glow strength (0..1); color from `palette.glow`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub glow: Option<f64>,
    /// Drop shadow under the needle.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shadow: Option<bool>,
    /// Asset id of a needle image (overrides `shape` when set).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../../packages/gauge-core/src/generated/")]
pub enum NeedleShape {
    Blade,
    Tapered,
    Sword,
    Dot,
    Image,
}

/// Live value readout typography and plate.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
#[ts(export, export_to = "../../../packages/gauge-core/src/generated/")]
pub struct ReadoutStyle {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font: Option<FontRef>,
    /// Font size, fraction of face radius (or short edge for bars).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size: Option<f64>,
    /// Fixed-width digits so value changes don't shift glyphs.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tabular: Option<bool>,
    /// Draw a plate behind the readout.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plate: Option<bool>,
    /// Plate corner rounding, fraction of half the plate height.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plate_radius: Option<f64>,
    /// Units rendered inline after the value (false = below).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unit_inline: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub align: Option<TextAlign>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../../packages/gauge-core/src/generated/")]
pub enum TextAlign {
    Left,
    Center,
    Right,
}

/// On-gauge title typography. The text itself is the gauge `name`.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
#[ts(export, export_to = "../../../packages/gauge-core/src/generated/")]
pub struct TitleStyle {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font: Option<FontRef>,
    /// Font size, fraction of face radius.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transform: Option<TitleTransform>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub position: Option<TitlePosition>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../../packages/gauge-core/src/generated/")]
pub enum TitleTransform {
    Upper,
    AsIs,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../../packages/gauge-core/src/generated/")]
pub enum TitlePosition {
    Auto,
    Top,
    Bottom,
}

/// Warning/critical zone arcs (or bar segments).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
#[ts(export, export_to = "../../../packages/gauge-core/src/generated/")]
pub struct ZoneStyle {
    /// Zone arc/segment width, fraction of face radius.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub width: Option<f64>,
    /// Inset of the zone from the face edge, fraction of face radius.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub inset: Option<f64>,
    /// Zone opacity (0..1).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opacity: Option<f64>,
    /// Rounded zone ends.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rounded_caps: Option<bool>,
}

/// How an indicator lamp is drawn: one image per state.
///
/// An LED is a **stateful element**, not a picture. `on_image` and
/// `off_image` are asset ids in the gauge's own `assets.images` (PNG, GIF
/// or inline SVG), and the host swaps between them as the channel crosses
/// `data.on_when`. With neither set, the `led` renderer falls back to its
/// procedural lamp, which is what every pre-artwork gauge expects.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
#[ts(export, export_to = "../../../packages/gauge-core/src/generated/")]
pub struct LampStyle {
    /// Asset id of the lit (on) state.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub on_image: Option<String>,
    /// Asset id of the unlit (off) state. When absent, the lit art is drawn
    /// dimmed by `off_dim` instead — an asymmetric pair is warned about.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub off_image: Option<String>,
    /// How the artwork fills the gauge box.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fit: Option<ImageFit>,
    /// Halo around the lit image, 0..1; colour from `palette.glow`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub glow: Option<f64>,
    /// Opacity used when the off state has no dedicated image and the lit art
    /// is substituted for it, 0..1. Ignored when `off_image` is present.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub off_dim: Option<f64>,
    /// Draw the gauge name under the lamp.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<bool>,
    /// Draw the live channel value under the lamp (the historical `led`
    /// behaviour, hence the default of `true`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub value: Option<bool>,
    /// Draw the gauge name *as* the lamp — a printed word tell-tale such as
    /// `BRAKE` or `MAINT REQ'D`. No lens and no artwork; the text is coloured
    /// from `palette.label` and dims when the lamp is off. Any
    /// `on_image` / `off_image` is ignored (the validator warns), so toggling
    /// this on does not destroy artwork the author already picked.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text_only: Option<bool>,
}

/// Artwork placement inside the gauge box.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../../packages/gauge-core/src/generated/")]
pub enum ImageFit {
    /// Preserve aspect ratio, fit entirely inside (default).
    Contain,
    /// Preserve aspect ratio, cover the box (may crop).
    Cover,
    /// Stretch to the box.
    Fill,
}

/// Dial clocking. Angles are **degrees clockwise from 12 o'clock**, so 225
/// is the lower-left (the classic 0 position) and 270 is three quarters of a
/// turn. Leaving a field unset keeps the renderer's own geometry, which is
/// what a gauge authored before this token existed expects.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
#[ts(export, export_to = "../../../packages/gauge-core/src/generated/")]
pub struct DialStyle {
    /// Scale start, 0..360 (225 = lower-left).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start_deg: Option<f64>,
    /// Total sweep, 30..360 (270 = three quarters of a turn).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sweep_deg: Option<f64>,
}

/// Whole-gauge visual effects. Strengths are 0..1.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
#[ts(export, export_to = "../../../packages/gauge-core/src/generated/")]
pub struct EffectStyle {
    /// Outer drop shadow strength (0 = off).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub outer_shadow: Option<f64>,
    /// Glass reflection sweep.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reflection: Option<bool>,
    /// Edge vignette.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vignette: Option<bool>,
    /// Shadow behind text.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text_shadow: Option<bool>,
    /// Outline around text (uses `palette.trim`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text_outline: Option<bool>,
}

/// Font reference — family plus optional modulation. Sizes live on the
/// element styles, not here.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
#[ts(export, export_to = "../../../packages/gauge-core/src/generated/")]
pub struct FontRef {
    /// Family name — a system font, or one embedded in `assets.fonts`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub family: Option<String>,
    /// CSS weight (100..900).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub weight: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub italic: Option<bool>,
    /// Letter spacing, ems.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tracking: Option<f64>,
}

// ---------------------------------------------------------------------------
// Motion
// ---------------------------------------------------------------------------

/// Partial motion layer — how a gauge *moves*, merged by the cascade like
/// style tokens.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
#[ts(export, export_to = "../../../packages/gauge-core/src/generated/")]
pub struct MotionSpec {
    /// Named feel preset this gauge starts from (e.g. `"analog"`,
    /// `"racing"`). The resolver folds it underneath the gauge's explicit
    /// fields; unknown ids are ignored with a diagnostic, so user-defined
    /// presets can arrive later without a schema change.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preset: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<MotionModel>,
    /// EMA time constant in ms (model = ema).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tau_ms: Option<f64>,
    /// Spring stiffness (ωn², 1/s²). For a ~250 ms settle at
    /// `damping_ratio` 0.9 use 300 (ωn ≈ 17.3 rad/s); 42 gives the slow,
    /// heavy ~700 ms feel.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stiffness: Option<f64>,
    /// Damping ratio: 1.0 critically damped (car-like), < 1 overshoots.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub damping_ratio: Option<f64>,
    /// Response multiplier while the value moves up (1 = symmetric).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rise_scale: Option<f64>,
    /// Response multiplier while the value moves down (1 = symmetric).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fall_scale: Option<f64>,
    /// Max change per second, as multiples of the gauge range.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_slew: Option<f64>,
    /// Deadband as a fraction of range; motion starts only beyond it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub deadband: Option<f64>,
    /// Input hysteresis in channel units (kills threshold jitter).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub jitter: Option<f64>,
    /// Transient-spike flash (Phase 2 integrators; tunable or off).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub spike: Option<SpikeSpec>,
    /// Flash an indicator lamp while it is lit (turn signals, alarms).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blink: Option<BlinkSpec>,
    /// Per-gauge draw-rate override in Hz (null = follow app setting).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub refresh_hz: Option<f64>,
    /// Per-element overrides — a needle can spring while the readout snaps.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub elements: Option<MotionElements>,
}

impl MotionSpec {
    /// True when no motion field is set — layer skipped in the cascade.
    pub fn is_unset(&self) -> bool {
        *self == Self::default()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../../packages/gauge-core/src/generated/")]
pub enum MotionModel {
    Instant,
    Ema,
    Spring,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
#[ts(export, export_to = "../../../packages/gauge-core/src/generated/")]
pub struct SpikeSpec {
    /// Flash when the raw value jumps far from the smoothed display value.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub enabled: Option<bool>,
    /// Deviation (fraction of range) that counts as a spike.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fraction: Option<f64>,
    /// Flash hold time in ms.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hold_ms: Option<f64>,
}

/// Lamp blink. Phase is derived from wall-clock time (`now_ms`), so two
/// lamps with the same spec stay in lockstep and a dashboard can stagger
/// them with `phase_ms` — and so a test can assert an exact frame.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
#[ts(export, export_to = "../../../packages/gauge-core/src/generated/")]
pub struct BlinkSpec {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub enabled: Option<bool>,
    /// Full on+off cycle in ms (500 = 2 Hz). Must be greater than 0.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub period_ms: Option<f64>,
    /// Fraction of the period spent lit, 0..1 exclusive of 0.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duty: Option<f64>,
    /// Phase offset in ms, for staggering lamps across a dashboard.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub phase_ms: Option<f64>,
}

/// Element slots with distinct motion. `None` = inherit the parent spec.
/// One level deep — element specs carrying their own `elements` are a
/// validation error. (Boxed to break the type recursion; transparent in
/// JSON, schema, and the generated TypeScript.)
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
#[ts(export, export_to = "../../../packages/gauge-core/src/generated/")]
pub struct MotionElements {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub needle: Option<Box<MotionSpec>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub value: Option<Box<MotionSpec>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bar: Option<Box<MotionSpec>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub zone: Option<Box<MotionSpec>>,
}

// ---------------------------------------------------------------------------
// Assets
// ---------------------------------------------------------------------------

/// Fonts and images embedded in the file. Fonts are subset on export so a
/// portable gauge stays small; images are referenced by asset id from
/// style/face/needle fields.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
#[ts(export, export_to = "../../../packages/gauge-core/src/generated/")]
pub struct Assets {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub fonts: Vec<FontAsset>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub images: Vec<ImageAsset>,
}

impl Assets {
    pub fn is_empty(&self) -> bool {
        self.fonts.is_empty() && self.images.is_empty()
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
#[ts(export, export_to = "../../../packages/gauge-core/src/generated/")]
pub struct FontAsset {
    /// Family name referenced by `FontRef.family`.
    pub family: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub weight: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub italic: Option<bool>,
    /// Base64-encoded (subset) TTF data.
    pub data: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
#[ts(export, export_to = "../../../packages/gauge-core/src/generated/")]
pub struct ImageAsset {
    /// Asset id referenced from style fields.
    pub id: String,
    pub kind: ImageKind,
    /// Base64-encoded image data.
    pub data: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../../packages/gauge-core/src/generated/")]
pub enum ImageKind {
    Png,
    Gif,
    /// Inline SVG document. Rendered as an image (no scripts, no external
    /// references), so it scales cleanly at any gauge size.
    Svg,
}

// ---------------------------------------------------------------------------
// Dashboard file (.ltdash)
// ---------------------------------------------------------------------------

/// A dashboard: pages of gauge instances plus the dashboard-level cascade
/// layer. Gauges live in their own `.ltgauge` files and are referenced by
/// ULID.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
#[ts(export, export_to = "../../../packages/gauge-core/src/generated/")]
pub struct DashFile {
    pub schema_version: u32,
    pub name: String,
    /// Dashboard cascade layer, applied over app defaults and under gauge
    /// files.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub defaults: Option<DashDefaults>,
    #[serde(default)]
    pub pages: Vec<Page>,
    /// Dashboard-owned assets (e.g. background images).
    #[serde(default, skip_serializing_if = "Assets::is_empty")]
    pub assets: Assets,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
#[ts(export, export_to = "../../../packages/gauge-core/src/generated/")]
pub struct DashDefaults {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub style: Option<StyleTokens>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub motion: Option<MotionSpec>,
}

/// One page/tab of gauges — the "sections" of a dashboard.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
#[ts(export, export_to = "../../../packages/gauge-core/src/generated/")]
pub struct Page {
    pub id: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub background: Option<Background>,
    #[serde(default)]
    pub items: Vec<GaugeInstance>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
#[ts(export, export_to = "../../../packages/gauge-core/src/generated/")]
pub struct Background {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    /// Asset id of a page background image (in `DashFile.assets`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image: Option<String>,
}

/// One placed gauge on a page.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
#[ts(export, export_to = "../../../packages/gauge-core/src/generated/")]
pub struct GaugeInstance {
    /// ULID of the referenced gauge file.
    pub gauge_ref: String,
    pub layout: LayoutRect,
    /// Layout anchor — how x/y/w/h adjust on resize (null = top-left).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub anchor: Option<Anchor>,
    /// Draw order within the page (higher = on top).
    #[serde(default, skip_serializing_if = "is_zero_u32")]
    pub z: u32,
    /// Overrides the gauge's data binding on this instance.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub channel_override: Option<String>,
    /// Instance-level cascade layer (most specific).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub style_overrides: Option<StyleTokens>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub motion_overrides: Option<MotionSpec>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub enabled_condition: Option<String>,
}

/// Normalized (0..1) rectangle within the page.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
#[ts(export, export_to = "../../../packages/gauge-core/src/generated/")]
pub struct LayoutRect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../../packages/gauge-core/src/generated/")]
pub enum Anchor {
    TopLeft,
    Top,
    TopRight,
    Left,
    Center,
    Right,
    BottomLeft,
    Bottom,
    BottomRight,
    Fill,
}

fn is_zero_u32(v: &u32) -> bool {
    *v == 0
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The TypeScript constants file in packages/gauge-core is
    /// hand-mirrored (ts-rs cannot export consts). This test is the drift
    /// gate: it fails whenever the Rust side changes without the TS side
    /// following.
    #[test]
    fn generated_constants_ts_in_sync() {
        // CARGO_MANIFEST_DIR = <repo>/crates/libretune-core — the repo root
        // (and packages/) is two levels up from there.
        let ts_path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../packages/gauge-core/src/generated/constants.ts"
        );
        let ts = std::fs::read_to_string(ts_path)
            .expect("packages/gauge-core/src/generated/constants.ts must exist next to the crate");
        assert!(
            ts.contains(&format!("SCHEMA_VERSION: number = {SCHEMA_VERSION}")),
            "SCHEMA_VERSION drifted from constants.ts"
        );
        assert!(
            ts.contains(&format!("RENDERER_API: string = '{RENDERER_API}'")),
            "RENDERER_API drifted from constants.ts"
        );
        for renderer in BUILTIN_RENDERERS {
            assert!(
                ts.contains(&format!("'{renderer}',")),
                "BUILTIN_RENDERERS drifted from constants.ts: missing '{renderer}'"
            );
        }
        // And no extras: count the quoted entries.
        let quoted = ts
            .lines()
            .filter(|l| l.trim().starts_with('\'') && l.trim().ends_with("',"))
            .count();
        assert_eq!(
            quoted,
            BUILTIN_RENDERERS.len(),
            "BUILTIN_RENDERERS drifted from constants.ts: entry count mismatch"
        );
    }
}
