/**
 * Golden-fixture builders — deterministic inputs for the painter op-stream
 * snapshots (`painterGoldens.test.ts`).
 *
 * Everything a painter can branch on is pinned here: the config, the
 * display value, the helper callbacks, and the realtime history. Two runs
 * of the same painter with these fixtures must produce byte-identical op
 * streams.
 */

import type { PainterContext, RealtimeAccess } from '../painters/types';
import type { TsColor, TsGaugeConfig } from '../model/gauge';

/** Base gauge config — a plausible RPM dial the painters can all render. */
export function makeGaugeConfig(overrides: Partial<TsGaugeConfig> = {}): TsGaugeConfig {
  return {
    id: 'golden_gauge',
    gauge_painter: 'AnalogGauge',
    gauge_style: '',
    output_channel: 'rpm',
    title: 'RPM',
    units: 'rpm',
    value: 4200,
    min: 0,
    max: 8000,
    min_vp: null,
    max_vp: null,
    default_min: null,
    default_max: null,
    peg_limits: true,
    low_warning: null,
    high_warning: 6500,
    low_critical: null,
    high_critical: 7400,
    low_warning_vp: null,
    high_warning_vp: null,
    low_critical_vp: null,
    high_critical_vp: null,
    back_color: { alpha: 255, red: 24, green: 26, blue: 32 },
    font_color: { alpha: 255, red: 226, green: 232, blue: 240 },
    trim_color: { alpha: 255, red: 148, green: 163, blue: 184 },
    warn_color: { alpha: 255, red: 234, green: 179, blue: 8 },
    critical_color: { alpha: 255, red: 239, green: 68, blue: 68 },
    needle_color: { alpha: 255, red: 244, green: 63, blue: 94 },
    value_digits: 0,
    label_digits: 0,
    font_family: 'GoldenSans',
    font_size_adjustment: 0,
    italic_font: false,
    sweep_angle: 270,
    start_angle: 225,
    face_angle: 360,
    sweep_begin_degree: 225,
    counter_clockwise: false,
    // TunerStudio semantics: MajorTicks is the tick STEP in channel units
    // (not a count) — 1000 over a 0..8000 range gives the classic 9-tick
    // dial. A small value here explodes the tick loops (see the painters).
    major_ticks: 1000,
    minor_ticks: 4,
    relative_x: 0,
    relative_y: 0,
    relative_width: 0.25,
    relative_height: 0.25,
    border_width: 3,
    shortest_size: 0,
    shape_locked_to_aspect: true,
    antialiasing_on: true,
    background_image_file_name: null,
    needle_image_file_name: null,
    needle_length: 0.85,
    history_value: 6100,
    history_delay: 1500,
    needle_smoothing: 1,
    short_click_action: null,
    long_click_action: null,
    display_value_at_180: false,
    enabled_condition: null,
    peak_hold: true,
    hysteresis: null,
    ...overrides,
  };
}

/** Deterministic realtime stub: a fixed rpm history plus trend channels. */
export function makeGoldenRealtime(): RealtimeAccess {
  const history: Record<string, number[]> = {
    rpm: [1200, 1800, 2400, 2600, 3100, 3500, 4200, 4400, 4600, 4800, 5000, 4200],
    map: [30, 35, 42, 48, 55, 60, 64, 66, 68, 70, 72, 74],
    clt: [72, 74, 76, 78, 80, 82, 84, 85, 86, 86, 87, 87],
  };
  const latest: Record<string, number> = { rpm: 4200, map: 74, clt: 87 };
  return {
    getChannelValue: (channel) => latest[channel],
    getChannelHistory: (channel) => history[channel],
  };
}

export interface GoldenPainterOptions {
  width: number;
  height: number;
  /** Display value the painter renders (already animation-smoothed). */
  value?: number;
  /** Peak-hold marker value. */
  peakValue?: number;
  config: TsGaugeConfig;
  ctx: CanvasRenderingContext2D;
}

/** Build a fully deterministic PainterContext for golden rendering. */
export function makeGoldenPainterContext(opts: GoldenPainterOptions): PainterContext {
  const { ctx, width, height, config } = opts;
  const value = opts.value ?? Math.round(config.min + (config.max - config.min) * 0.55);
  const peakValue = opts.peakValue ?? Math.min(config.max, value * 1.18);
  const fontColor: TsColor = config.font_color;

  return {
    ctx,
    width,
    height,
    value,
    peakValue,
    config,
    legacyMode: false,
    bgImage: null,
    needleImage: null,
    getValueColor: () => fontColor,
    getFontSpec: (size, o) =>
      `${o?.bold ? 'bold ' : ''}${size}px ${o?.monospace ? 'GoldenMono' : 'GoldenSans'}`,
    getFontFamily: (preferMonospace) => (preferMonospace ? 'GoldenMono' : 'GoldenSans'),
    getEmbeddedImage: () => null,
    rightAlignValues: true,
    spikeActive: false,
    realtime: makeGoldenRealtime(),
  };
}
