/**
 * `stepMotion` — the gauge motion integrator.
 *
 * One pure function turns a raw channel target into the next display state
 * for a single frame, honouring the resolved motion spec:
 *
 *  - **instant** — snap.
 *  - **ema** — time-constant exponential smoothing (the Phase-0 model),
 *    numerically identical to `emaStep` at default scales.
 *  - **spring** — semi-implicit Euler with damping ratio; this is what
 *    makes a needle feel like a car gauge. Substepped so high stiffness
 *    stays stable at low frame rates.
 *
 * Layered on top of all three:
 *  - **asymmetry** (`riseScale`/`fallScale`) as *time dilation* — the same
 *    dynamics, advanced faster or slower depending on direction. 0.72 on
 *    the fall means "comes down in ~1.4× the time", the classic
 *    tip-in-fast / lift-off-slow needle.
 *  - **deadband + jitter** as input hysteresis, so a value hovering at a
 *    threshold doesn't make the needle twitch.
 *  - **slew clamp** as a hard speed limit, applied after integration for
 *    every model (an "instant" gauge with a slew cap is a rate limiter).
 *
 * Time-based throughout: identical motion at 30, 60, or 144 fps. Large
 * frame gaps (backgrounded tab) are clamped so gauges don't snap on
 * return, matching the Phase-0 host behaviour.
 */

import { emaStep } from './ema';
import type { MotionState, ResolvedElementMotion } from './types';

// Re-exported here so integrator users import everything from one module.
export { createMotionState } from './types';

/** Frame gaps longer than this are treated as this much time (tab hidden). */
export const MAX_FRAME_GAP_MS = 100;

/** Spring substep size — keeps semi-implicit Euler stable at high stiffness. */
const SPRING_SUBSTEP_MS = 8;

/** Smallest asymmetry scale we accept from a (validated, but defensive) spec. */
const MIN_SCALE = 0.05;

function clampScale(scale: number): number {
  return Number.isFinite(scale) && scale > MIN_SCALE ? scale : 1;
}

/**
 * Advance one frame.
 *
 * @param state    Current integrator state (see {@link MotionState}).
 * @param rawTarget Latest channel value (unfiltered).
 * @param dtMs     Elapsed time since the previous frame, in ms.
 * @param spec     Resolved motion settings for this element.
 * @param span     Gauge range span (max - min) for fraction-based settings.
 * @returns The next state — never mutates the input.
 */
export function stepMotion(
  state: MotionState,
  rawTarget: number,
  dtMs: number,
  spec: ResolvedElementMotion,
  span: number,
): MotionState {
  if (dtMs <= 0 || !Number.isFinite(rawTarget)) return state;
  const dt = Math.min(dtMs, MAX_FRAME_GAP_MS);
  const safeSpan = Number.isFinite(span) ? Math.max(span, 0) : 0;

  // 1. Input filtering — deadband (fraction of range) and jitter (units)
  //    both widen the band the raw value must leave before we retarget.
  const band = Math.max(spec.deadband * safeSpan, spec.jitter);
  const target =
    Math.abs(rawTarget - state.target) > band ? rawTarget : state.target;

  // 2. Integrate one frame toward the filtered target.
  const integrated = integrate(state.value, state.velocity, target, dt, spec);

  // 3. Slew clamp (all models): max change as multiples of range/second.
  if (spec.maxSlew !== null && spec.maxSlew > 0 && safeSpan > 0) {
    const maxDelta = (spec.maxSlew * safeSpan * dt) / 1000;
    const delta = integrated.value - state.value;
    if (Math.abs(delta) > maxDelta) {
      const clamped = state.value + Math.sign(delta) * maxDelta;
      return { value: clamped, velocity: (clamped - state.value) / dt, target };
    }
  }

  return { value: integrated.value, velocity: integrated.velocity, target };
}

function integrate(
  value: number,
  velocity: number,
  target: number,
  dtMs: number,
  spec: ResolvedElementMotion,
): { value: number; velocity: number } {
  switch (spec.model) {
    case 'instant':
      return { value: target, velocity: 0 };

    case 'ema': {
      // Time dilation: moving down with fallScale 0.72 is the same as a
      // 1/0.72× longer tau. At scale 1 this is exactly emaStep().
      const delta = target - value;
      const scale = clampScale(delta >= 0 ? spec.riseScale : spec.fallScale);
      const tau = Math.max(spec.tauMs / scale, 0.001);
      const next = emaStep(value, target, dtMs, tau);
      return { value: next, velocity: (next - value) / dtMs };
    }

    case 'spring': {
      const omega2 = Math.max(spec.stiffness, 0);
      const omega = Math.sqrt(omega2);
      const damping = 2 * Math.max(spec.dampingRatio, 0) * omega;

      // Velocity is carried in units/ms; the spring equations work in
      // seconds, so convert in and out.
      let vSec = velocity * 1000;
      let v = value;
      let remaining = dtMs;

      while (remaining > 0) {
        const hMs = Math.min(remaining, SPRING_SUBSTEP_MS);
        // Time dilation, same semantic as the EMA branch above.
        const delta = target - v;
        const scale = clampScale(delta >= 0 ? spec.riseScale : spec.fallScale);
        const h = (hMs * scale) / 1000;
        const accel = omega2 * (target - v) - damping * vSec;
        vSec += accel * h;
        v += vSec * h;
        remaining -= hMs;
      }

      return { value: v, velocity: vSec / 1000 };
    }
  }
}

/**
 * Has the integrator come to rest? Position within 0.1 % of the range
 * (matching the Phase-0 host epsilon) and velocity below a small fraction
 * of it — used by hosts to idle the frame loop and by [simulateMotion] to
 * report settle time.
 */
export function isSettled(state: MotionState, span: number): boolean {
  const safeSpan = Math.max(span, 0);
  const positionEps = Math.max(safeSpan * 0.001, 1e-9);
  const velocityEps = Math.max(safeSpan * 0.0001, 1e-12);
  return (
    Math.abs(state.value - state.target) < positionEps &&
    Math.abs(state.velocity) < velocityEps
  );
}

/** Snap a settled state exactly onto its target (avoids sub-pixel drift). */
export function settle(state: MotionState): MotionState {
  return { value: state.target, velocity: 0, target: state.target };
}

export interface SimulationOptions {
  /** Total simulated time (ms). Default 2000. */
  durationMs?: number;
  /** Frame step (ms). Default 16 (≈60 fps). */
  dtMs?: number;
}

export interface SimulationResult {
  /** Display value after each frame. */
  samples: number[];
  /** Time until the value first settles and stays settled, or null. */
  settleMs: number | null;
  /** Peak overshoot past the target, as a fraction of the range (0 = none). */
  overshoot: number;
  /** Largest absolute velocity observed, in units/ms. */
  maxAbsVelocity: number;
}

/**
 * Run a step response and measure it — the shared implementation behind
 * the unit tests today and the Motion tab's response graph in the design
 * tooling. Deterministic: same inputs, same samples.
 */
export function simulateMotion(
  spec: ResolvedElementMotion,
  span: number,
  initial: number,
  target: number,
  opts: SimulationOptions = {},
): SimulationResult {
  const durationMs = opts.durationMs ?? 2000;
  const dtMs = opts.dtMs ?? 16;
  let state: MotionState = { value: initial, velocity: 0, target: initial };
  const samples: number[] = [];
  let settleMs: number | null = null;
  let lastUnsettledFrame = -1;
  let overshoot = 0;
  let maxAbsVelocity = 0;

  const frames = Math.max(1, Math.round(durationMs / dtMs));
  for (let i = 0; i < frames; i++) {
    state = stepMotion(state, target, dtMs, spec, span);
    samples.push(state.value);
    maxAbsVelocity = Math.max(maxAbsVelocity, Math.abs(state.velocity));

    if (span > 0 && target !== initial) {
      const past = target > initial ? state.value - target : target - state.value;
      if (past > 0) overshoot = Math.max(overshoot, past / span);
    }

    const settled = isSettled(state, span) || state.value === target;
    if (!settled) lastUnsettledFrame = i;
  }

  // Settled from frame `lastUnsettledFrame + 1` onward.
  if (lastUnsettledFrame < frames - 1) {
    settleMs = (lastUnsettledFrame + 1) * dtMs;
  }

  return { samples, settleMs, overshoot, maxAbsVelocity };
}
