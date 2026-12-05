/**
 * Motion presets and per-family motion defaults.
 *
 * Presets are the vocabulary a user (or the assistant) picks by name:
 * **Instant · Responsive · Smooth · Analog · Heavy · Racing**. A gauge can
 * reference one with `motion.preset`; the resolver folds it in directly
 * beneath the gauge's explicit fields, so a gauge that says "racing" still
 * races even when the app-wide default is "analog".
 *
 * Family defaults are the bottom of the cascade: a bar and a dial get
 * different baselines from the same preset vocabulary (bars are
 * EMA-plus-slew, dials are springs).
 */

import type { MotionSpec } from '../generated/MotionSpec';
import type { GaugeFamily } from '../style/families';

export interface FeelPreset {
  /** Stable id used by `motion.preset` in gauge files. */
  id: string;
  /** Human label for pickers. */
  label: string;
  /** One line the designer tooltip and the AI tool description reuse. */
  description: string;
  /** The preset's contributed motion fields (explicit gauge fields win). */
  spec: MotionSpec;
}

/**
 * The six built-in feels. Tuned and measured with `simulateMotion`:
 * analog settles in ~250 ms, racing overshoots, heavy takes ~700 ms.
 */
export const FEEL_PRESETS: readonly FeelPreset[] = [
  {
    id: 'instant',
    label: 'Instant',
    description: 'Snaps to each new sample — digital values, PID outputs, duty cycles.',
    spec: { model: 'instant' },
  },
  {
    id: 'responsive',
    label: 'Responsive',
    description: 'Quick EMA (~45 ms) — tracks without feeling laggy.',
    spec: { model: 'ema', tau_ms: 45 },
  },
  {
    id: 'smooth',
    label: 'Smooth',
    description: 'Gentle EMA (~160 ms) — averages sensor noise for calm digits and bars.',
    spec: { model: 'ema', tau_ms: 160 },
  },
  {
    id: 'analog',
    label: 'Analog',
    description:
      'Critically-ish damped spring, ~250 ms settle, slower falling — how a car gauge moves.',
    spec: {
      model: 'spring',
      stiffness: 300,
      damping_ratio: 0.9,
      fall_scale: 0.7,
    },
  },
  {
    id: 'heavy',
    label: 'Heavy',
    description: 'Slow, fully damped spring (~700 ms) — big needles, older dashes.',
    spec: { model: 'spring', stiffness: 90, damping_ratio: 1.0, fall_scale: 0.8 },
  },
  {
    id: 'racing',
    label: 'Racing',
    description: 'Stiff, underdamped spring with a visible overshoot — aggressive tach feel.',
    spec: { model: 'spring', stiffness: 900, damping_ratio: 0.55, fall_scale: 0.5 },
  },
];

const PRESET_BY_ID = new Map(FEEL_PRESETS.map((p) => [p.id, p]));

/** Look up a built-in feel preset by id. */
export function feelPreset(id: string | null | undefined): FeelPreset | undefined {
  return id ? PRESET_BY_ID.get(id) : undefined;
}

/**
 * Family-level motion defaults (cascade base). Charts and readouts snap;
 * bars are EMA with a slew cap; circular needles are springs with a bit
 * less damping on the rise and a spike flash so transients stay visible.
 */
export const FAMILY_MOTION_DEFAULTS: Readonly<Record<GaugeFamily, MotionSpec>> = {
  circular: {
    model: 'spring',
    stiffness: 300,
    damping_ratio: 0.9,
    fall_scale: 0.7,
    spike: { enabled: true, fraction: 0.15, hold_ms: 400 },
    blink: { enabled: false },
    // Digits snap while the needle springs — per-element timing.
    elements: { value: { model: 'instant' } },
  },
  bars: {
    model: 'ema',
    tau_ms: 80,
    max_slew: 3,
    spike: { enabled: true, fraction: 0.15, hold_ms: 400 },
    blink: { enabled: false },
    elements: { value: { model: 'instant' } },
  },
  readout: {
    model: 'instant',
    spike: { enabled: false },
    blink: { enabled: false },
  },
  timeseries: {
    model: 'instant',
    spike: { enabled: false },
    blink: { enabled: false },
  },
  indicator: {
    model: 'instant',
    spike: { enabled: false },
    // Off by default: a lamp that flashes unless asked to is a distraction.
    blink: { enabled: false, period_ms: 500, duty: 0.5, phase_ms: 0 },
  },
};
