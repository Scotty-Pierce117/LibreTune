/**
 * Resolved motion model — what the renderer host actually integrates.
 *
 * A `MotionSpec` in a gauge file is a *partial* with nullable fields; the
 * cascade (`resolveMotion`) fills it in from family defaults, app and
 * dashboard layers, an optional named preset, and the gauge's own values.
 * The result of that merge is these concrete types: no nulls, no
 * inheritance left to resolve at frame time.
 *
 * Units are deliberate and consistent:
 *  - `tauMs` — milliseconds (EMA time constant)
 *  - `stiffness` — ωn² in 1/s² (spring)
 *  - `dampingRatio` — dimensionless (1.0 = critically damped)
 *  - `maxSlew` — multiples of the gauge range per second (null = off)
 *  - `deadband` — fraction of the gauge range
 *  - `jitter` — channel units
 */

import type { MotionModel } from '../generated/MotionModel';

/** Concrete settings for one animated element (needle, value text, bar, zone). */
export interface ResolvedElementMotion {
  model: MotionModel;
  /** EMA time constant in ms. */
  tauMs: number;
  /** Spring stiffness (ωn², 1/s²). */
  stiffness: number;
  /** Damping ratio: 1.0 critically damped, < 1 overshoots. */
  dampingRatio: number;
  /** Response multiplier while the value rises (time dilation). */
  riseScale: number;
  /** Response multiplier while the value falls (time dilation). */
  fallScale: number;
  /** Max change, multiples of range per second (null = unlimited). */
  maxSlew: number | null;
  /** Deadband as a fraction of the range. */
  deadband: number;
  /** Input hysteresis in channel units. */
  jitter: number;
}

/** Fully resolved motion for a gauge, including per-element overrides. */
export interface ResolvedMotion extends ResolvedElementMotion {
  spike: { enabled: boolean; fraction: number; holdMs: number };
  /**
   * Blink for lamp renderers. The phase is derived from wall-clock time, so
   * two lamps with the same spec stay in lockstep and a frame is testable.
   */
  blink: { enabled: boolean; periodMs: number; duty: number; phaseMs: number };
  /** Per-gauge draw-rate override in Hz (null = follow the app setting). */
  refreshHz: number | null;
  /** Per-element integrators. Elements inherit the parent's values above. */
  elements: {
    needle: ResolvedElementMotion;
    value: ResolvedElementMotion;
    bar: ResolvedElementMotion;
    zone: ResolvedElementMotion;
  };
}

/**
 * Integrator state for one animated value.
 *
 * `value` is what the renderer draws; `target` is the input after
 * deadband/jitter filtering (what the value chases); `velocity` is in
 * units/ms (spring model) and is kept for convergence detection.
 */
export interface MotionState {
  value: number;
  velocity: number;
  target: number;
}

/** Initial state for a freshly mounted gauge (no motion on first frame). */
export function createMotionState(initial: number): MotionState {
  return { value: initial, velocity: 0, target: initial };
}
