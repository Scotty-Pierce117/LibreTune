/**
 * Renderer contract — the two-phase drawing interface every built-in (and,
 * later, AI-authored) gauge implements.
 *
 *   drawStatic   face, bezel, tracks, ticks, labels, title — changes only
 *                when size/style/data change, so the host caches it into
 *                an offscreen bitmap keyed by a hash of those inputs.
 *   drawDynamic  needle, fills, value text, peak marker, spike tint — runs
 *                every frame.
 *
 * Renderers draw exclusively through a `DrawSink` and read exclusively
 * from `ResolvedStyle` / `ResolvedMotion` — never raw `StyleTokens`, never
 * a canvas context directly, never an app import.
 */

import type { DrawSink } from '../draw/sink';
import type { GaugeData } from '../generated/GaugeData';
import type { ImageResolver } from '../host/assets';
import type { GaugeFamily } from '../style/families';
import type { ResolvedStyle } from '../style/types';

/** Host-integrated values, one per animated element slot. */
export interface GaugeValues {
  /** Needle / arc angle. */
  needle: number;
  /** Numeric readout. */
  value: number;
  /** Bar fill. */
  bar: number;
  /** Zone colouring. */
  zone: number;
}

export type ZoneLevel = 'normal' | 'warn' | 'crit';

/** Indicator-lamp state for one frame, computed by the host. */
export interface LampState {
  /** The channel satisfies `data.on_when` (before blink gating). */
  on: boolean;
  /** The lamp is on and configured to blink. */
  blinking: boolean;
  /** What to draw this frame — on, and lit by the blink phase if blinking. */
  visible: boolean;
  /** Position within the blink cycle, 0..1 (0 when not blinking). */
  phase: number;
}

/** Everything a renderer needs for one frame. */
export interface RenderFrame {
  /** Component size in CSS pixels. */
  width: number;
  height: number;
  style: ResolvedStyle;
  data: GaugeData;
  /** Gauge name — the on-gauge title text. */
  name: string;
  values: GaugeValues;
  /** Peak-hold marker value, or null when off / never exceeded the range. */
  peakValue: number | null;
  /** Recent raw samples, oldest → newest (time-series renderers). */
  history: readonly number[];
  /** Threshold level of the current needle value. */
  zone: ZoneLevel;
  /** True while a transient-spike flash is active. */
  spikeActive: boolean;
  /**
   * Embedded artwork by asset id. Returns null while an image is still
   * decoding, so a renderer never blocks — the host redraws when it lands.
   */
  images: ImageResolver;
  /** Lamp state; only lamp renderers read this. */
  lamp: LampState;
}

export interface GaugeRenderer {
  id: string;
  family: GaugeFamily;
  drawStatic?(frame: RenderFrame, sink: DrawSink): void;
  drawDynamic(frame: RenderFrame, sink: DrawSink): void;
}

/** Convenience: the value formatted for display (no unit). */
export function formattedValue(frame: RenderFrame, value: number): string {
  const digits = Math.max(0, Math.min(6, frame.data.digits ?? 0));
  return value.toFixed(digits);
}
