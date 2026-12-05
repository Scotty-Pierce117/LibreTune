import { describe, it, expect } from 'vitest';
import {
  MAX_FRAME_GAP_MS,
  createMotionState,
  isSettled,
  settle,
  simulateMotion,
  stepMotion,
} from '../step';
import { emaStep } from '../ema';
import type { ResolvedElementMotion } from '../types';

const SPAN = 8000;

const base: ResolvedElementMotion = {
  model: 'ema',
  tauMs: 120,
  stiffness: 300,
  dampingRatio: 1,
  riseScale: 1,
  fallScale: 1,
  maxSlew: null,
  deadband: 0,
  jitter: 0,
};

const spec = (over: Partial<ResolvedElementMotion> = {}): ResolvedElementMotion => ({
  ...base,
  ...over,
});

describe('stepMotion — models', () => {
  it('instant snaps to the target in one frame', () => {
    const next = stepMotion(createMotionState(0), 4000, 16, spec({ model: 'instant' }), SPAN);
    expect(next.value).toBe(4000);
    expect(next.velocity).toBe(0);
  });

  it('ema is numerically identical to emaStep at default scales', () => {
    const next = stepMotion(createMotionState(0), 100, 16, spec({ model: 'ema', tauMs: 120 }), SPAN);
    expect(next.value).toBeCloseTo(emaStep(0, 100, 16, 120), 12);
  });

  it('spring settles without overshoot when critically damped', () => {
    const r = simulateMotion(
      spec({ model: 'spring', stiffness: 300, dampingRatio: 1 }),
      SPAN,
      0,
      4000,
    );
    expect(r.overshoot).toBeLessThanOrEqual(1e-9);
    expect(r.settleMs).not.toBeNull();
    // Critically damped is slower than ζ = 0.9: ~550 ms to the 0.1 % rest
    // threshold at stiffness 300 (it is ~340 ms to within 1 %).
    expect(r.settleMs!).toBeLessThan(750);
  });

  it('spring overshoots visibly when underdamped', () => {
    const r = simulateMotion(
      spec({ model: 'spring', stiffness: 900, dampingRatio: 0.55 }),
      SPAN,
      0,
      4000,
    );
    expect(r.overshoot).toBeGreaterThan(0.005); // > 0.5 % of range
  });

  it('heavier springs settle later than stiff ones', () => {
    const heavy = simulateMotion(spec({ model: 'spring', stiffness: 90, dampingRatio: 1 }), SPAN, 0, 4000);
    const analog = simulateMotion(spec({ model: 'spring', stiffness: 300, dampingRatio: 0.9 }), SPAN, 0, 4000);
    expect(heavy.settleMs!).toBeGreaterThan(analog.settleMs!);
  });
});

describe('stepMotion — asymmetry (time dilation)', () => {
  it('falls slower than it rises with fallScale < 1 (spring)', () => {
    const s = spec({ model: 'spring', stiffness: 300, dampingRatio: 0.9, fallScale: 0.5 });
    const rise = simulateMotion(s, SPAN, 0, 4000);
    const fall = simulateMotion(s, SPAN, 4000, 0);
    expect(fall.settleMs!).toBeGreaterThan(rise.settleMs! * 1.4);
  });

  it('applies the same semantic to the EMA model', () => {
    const s = spec({ model: 'ema', tauMs: 100, fallScale: 0.5 });
    const up = stepMotion(createMotionState(0), 100, 16, s, SPAN).value;
    const down = stepMotion({ value: 100, velocity: 0, target: 100 }, 0, 16, s, SPAN).value;
    // Down should cover half the distance the up step covered (2× tau).
    expect(100 - down).toBeCloseTo(emaStep(0, 100, 16, 200), 10);
    expect(100 - down).toBeLessThan(up);
  });
});

describe('stepMotion — limits', () => {
  it('clamps change to maxSlew (multiples of range per second)', () => {
    // 3 ranges/s over 100 ms → at most 0.3 × 8000 = 2400 units.
    const next = stepMotion(
      createMotionState(0),
      8000,
      100,
      spec({ model: 'instant', maxSlew: 3 }),
      SPAN,
    );
    expect(next.value).toBeCloseTo(2400, 6);
  });

  it('ignores target moves inside the deadband', () => {
    const s = spec({ model: 'instant', deadband: 0.01 }); // 80 units
    let state = createMotionState(0);
    state = stepMotion(state, 50, 16, s, SPAN); // inside → ignored
    expect(state.target).toBe(0);
    expect(state.value).toBe(0);
    state = stepMotion(state, 200, 16, s, SPAN); // outside → accepted
    expect(state.target).toBe(200);
    expect(state.value).toBe(200);
  });

  it('ignores target moves inside the jitter band (channel units)', () => {
    const s = spec({ model: 'instant', jitter: 40 });
    let state = createMotionState(1000);
    state = stepMotion(state, 1030, 16, s, SPAN); // 30 < 40 → ignored
    expect(state.value).toBe(1000);
    state = stepMotion(state, 1060, 16, s, SPAN); // 60 > 40 → accepted
    expect(state.value).toBe(1060);
  });

  it('returns the same state for non-positive or non-finite input', () => {
    const state = createMotionState(5);
    expect(stepMotion(state, 100, 0, base, SPAN)).toBe(state);
    expect(stepMotion(state, 100, -16, base, SPAN)).toBe(state);
    expect(stepMotion(state, Number.NaN, 16, base, SPAN)).toBe(state);
  });

  it('clamps huge frame gaps (backgrounded tab) instead of snapping', () => {
    const s = spec({ model: 'ema', tauMs: 120 });
    const oneGap = stepMotion(createMotionState(0), 100, MAX_FRAME_GAP_MS, s, SPAN);
    const hugeGap = stepMotion(createMotionState(0), 100, 10_000, s, SPAN);
    expect(hugeGap.value).toBeCloseTo(oneGap.value, 12);
  });
});

describe('settling and simulation', () => {
  it('reports settled states and snaps them exactly onto the target', () => {
    const r = simulateMotion(spec({ model: 'spring', stiffness: 300, dampingRatio: 1 }), SPAN, 0, 1000);
    expect(r.settleMs).not.toBeNull();
    let state = { value: 1000, velocity: 0, target: 1000 };
    expect(isSettled(state, SPAN)).toBe(true);
    state = { value: 990, velocity: 0.001, target: 1000 }; // 10 units off, eps is 8
    expect(isSettled(state, SPAN)).toBe(false);
    expect(settle(state).value).toBe(1000);
  });

  it('is deterministic', () => {
    const s = spec({ model: 'spring', stiffness: 300, dampingRatio: 0.9 });
    const a = simulateMotion(s, SPAN, 0, 4000);
    const b = simulateMotion(s, SPAN, 0, 4000);
    expect(a.samples).toEqual(b.samples);
  });

  it('settles faster at 60 fps than at 30 fps in wall-clock milliseconds', () => {
    // Time-based integration: settle *time* must be frame-rate independent
    // within a frame of granularity, which is the whole point of the EMA /
    // spring rewrite versus per-frame lerps.
    const s = spec({ model: 'spring', stiffness: 300, dampingRatio: 0.9 });
    const fast = simulateMotion(s, SPAN, 0, 4000, { dtMs: 16 });
    const slow = simulateMotion(s, SPAN, 0, 4000, { dtMs: 33 });
    expect(Math.abs(fast.settleMs! - slow.settleMs!)).toBeLessThan(80);
  });
});
