/**
 * Gauge model — the configuration surface the renderers draw from.
 *
 * Phase 0 of the gauge-engine extraction: this is the *mechanical* subset of
 * the app's old `dashTypes.ts` (TunerStudio-derived gauge fields, colors, and
 * the painter enum) moved verbatim so the 20 painters can live in this
 * package without importing app code. Phase 1 replaces it with the clean v2
 * `GaugeDef` model (JSON, schemars/ts-rs generated); until then the field
 * names and TS-quirk semantics (e.g. `alpha: 0` meaning opaque) are frozen so
 * rendering is byte-identical to the pre-extraction app.
 */

/** TS color format (ARGB) */
export interface TsColor {
  alpha: number;
  red: number;
  green: number;
  blue: number;
}

/** Convert TsColor to CSS rgba string */
export function tsColorToRgba(color: TsColor | null | undefined): string {
  if (!color) {
    return 'rgba(128, 128, 128, 1)'; // Default gray if color is null/undefined
  }
  // TunerStudio treats alpha=0 as fully opaque (their default), not transparent
  // So we map 0 -> 1.0 (fully opaque) and 1-255 -> normal alpha range
  const alpha = (color.alpha ?? 255) === 0 ? 1 : (color.alpha ?? 255) / 255;
  return `rgba(${color.red ?? 128}, ${color.green ?? 128}, ${color.blue ?? 128}, ${alpha})`;
}

/** Convert TsColor to CSS hex string */
export function tsColorToHex(color: TsColor | null | undefined): string {
  if (!color) {
    return '#808080'; // Default gray if color is null/undefined
  }
  const r = (color.red ?? 128).toString(16).padStart(2, '0');
  const g = (color.green ?? 128).toString(16).padStart(2, '0');
  const b = (color.blue ?? 128).toString(16).padStart(2, '0');
  return `#${r}${g}${b}`;
}

/** Gauge painter type - determines rendering style */
export type GaugePainter =
  | 'AnalogGauge'
  | 'BasicAnalogGauge'
  | 'CircleAnalogGauge'
  | 'AsymmetricSweepGauge'
  | 'BasicReadout'
  | 'HorizontalBarGauge'
  | 'HorizontalDashedBar'
  | 'VerticalBarGauge'
  | 'HorizontalLineGauge'
  | 'VerticalDashedBar'
  | 'AnalogBarGauge'
  | 'AnalogMovingBarGauge'
  | 'Histogram'
  | 'LineGraph'
  | 'RoundGauge'
  | 'RoundDashedGauge'
  | 'FuelMeter'
  | 'Tachometer'
  | 'TelemetryStat'
  | 'MultiChannelTrend';

export const SUPPORTED_GAUGE_PAINTERS = [
  'AnalogGauge',
  'BasicAnalogGauge',
  'CircleAnalogGauge',
  'AsymmetricSweepGauge',
  'BasicReadout',
  'HorizontalBarGauge',
  'HorizontalDashedBar',
  'VerticalBarGauge',
  'HorizontalLineGauge',
  'VerticalDashedBar',
  'AnalogBarGauge',
  'AnalogMovingBarGauge',
  'Histogram',
  'LineGraph',
  'RoundGauge',
  'RoundDashedGauge',
  'FuelMeter',
  'Tachometer',
  'TelemetryStat',
  'MultiChannelTrend',
] as const satisfies readonly GaugePainter[];

/** Gauge configuration from TS .dash file */
export interface TsGaugeConfig {
  // Identification
  id: string;
  gauge_painter: GaugePainter;
  /** Provenance only — never applied at render (issue #129): painter
   * selection is `gauge_painter`; TS "styles" are free-form names with no
   * definition inside the .dash file. */
  gauge_style: string;

  // Data binding
  output_channel: string;
  title: string;
  units: string;

  // Value
  value: number;

  // Range
  min: number;
  max: number;
  min_vp: string | null;
  max_vp: string | null;
  default_min: number | null;
  default_max: number | null;
  peg_limits: boolean;

  // Thresholds
  low_warning: number | null;
  high_warning: number | null;
  low_critical: number | null;
  high_critical: number | null;
  low_warning_vp: string | null;
  high_warning_vp: string | null;
  low_critical_vp: string | null;
  high_critical_vp: string | null;

  // Colors
  back_color: TsColor;
  font_color: TsColor;
  trim_color: TsColor;
  warn_color: TsColor;
  critical_color: TsColor;
  needle_color: TsColor;

  // Display
  value_digits: number;
  label_digits: number;
  font_family: string;
  font_size_adjustment: number;
  italic_font: boolean;

  // Geometry (analog/sweep gauges)
  sweep_angle: number;
  start_angle: number;
  face_angle: number;
  sweep_begin_degree: number;
  counter_clockwise: boolean;

  // Tick marks
  major_ticks: number;
  minor_ticks: number;

  // Layout (relative 0.0-1.0)
  relative_x: number;
  relative_y: number;
  relative_width: number;
  relative_height: number;

  // Appearance
  border_width: number;
  shortest_size: number;
  shape_locked_to_aspect: boolean;
  antialiasing_on: boolean;

  // Custom images
  background_image_file_name: string | null;
  needle_image_file_name: string | null;

  // Needle configuration (optional)
  needle_length?: number; // fraction of radius (0.0-1.5) or absolute pixels if >1.5
  needle_image_offset_x?: number;
  needle_image_offset_y?: number;
  needle_pivot_offset_x?: number;
  needle_pivot_offset_y?: number;

  // History/tracking
  /** Last peak persisted by TunerStudio; seeds the peak-hold marker. */
  history_value: number;
  /** Peak-hold hold time in ms before the marker falls back (`<= 0` holds forever). */
  history_delay: number;
  /** Round-trip only — never applied at render (issue #129): uniformly 1
   * across the stock corpus with undocumented semantics; the renderer
   * already smooths the needle via a fixed lerp. */
  needle_smoothing: number;

  // Interaction
  short_click_action: string | null;
  long_click_action: string | null;

  // Display options
  display_value_at_180: boolean;

  // --- Plan v2 / D-1 lossless model additions (mirrors Rust GaugeConfig) ---
  /** Optional INI expression that hides this gauge when false. */
  enabled_condition?: string | null;
  /** Render a persistent peak-hold marker tracking the maximum observed value. */
  peak_hold: boolean;
  /** Hysteresis (in channel units) on warning/critical state transitions. */
  hysteresis?: number | null;
  /** Catch-all for un-modeled `.dash` attributes (round-trip safety). */
  extra_attrs?: Record<string, string>;
}
