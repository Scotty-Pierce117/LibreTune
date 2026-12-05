import { describe, it, expect } from 'vitest';
import { TEST_SIGNAL_LABELS, createTestSignal, type TestSignalKind } from '../testSignals';

const MIN = -40;
const MAX = 120;

describe('test signals', () => {
  it('covers the five bench signals', () => {
    expect(TEST_SIGNAL_LABELS.map((s) => s.kind)).toEqual([
      'step',
      'ramp',
      'sine',
      'sweep',
      'random',
    ]);
  });

  it('stays inside the gauge range', () => {
    for (const { kind } of TEST_SIGNAL_LABELS) {
      const signal = createTestSignal(kind, MIN, MAX);
      for (let t = 0; t <= 10_000; t += 137) {
        const v = signal(t);
        expect(v).toBeGreaterThanOrEqual(MIN - 1e-9);
        expect(v).toBeLessThanOrEqual(MAX + 1e-9);
      }
    }
  });

  it('is deterministic (same kind/seed → same samples)', () => {
    for (const { kind } of TEST_SIGNAL_LABELS) {
      const a = createTestSignal(kind, MIN, MAX, { seed: 7 });
      const b = createTestSignal(kind, MIN, MAX, { seed: 7 });
      for (let t = 0; t <= 5000; t += 100) {
        expect(a(t)).toBe(b(t));
      }
    }
  });

  it('step produces exactly two levels', () => {
    const signal = createTestSignal('step', 0, 100, { periodMs: 1000 });
    const values = new Set<number>();
    for (let t = 0; t < 4000; t += 50) values.add(signal(t));
    expect(values.size).toBe(2);
  });

  it('sweep visits both ends and reverses', () => {
    const signal = createTestSignal('sweep', 0, 100, { periodMs: 1000 });
    expect(signal(0)).toBeCloseTo(0, 6);
    expect(signal(500)).toBeCloseTo(100, 6);
    expect(signal(1000)).toBeCloseTo(0, 6);
  });

  it('random varies between slots but is repeatable', () => {
    const signal = createTestSignal('random', 0, 100, { seed: 3 });
    const samples = new Set<number>();
    for (let t = 0; t < 4000; t += 400) samples.add(signal(t));
    expect(samples.size).toBeGreaterThan(5);
  });

  it('clamps non-finite time input', () => {
    for (const { kind } of TEST_SIGNAL_LABELS) {
      const signal = createTestSignal(kind as TestSignalKind, MIN, MAX);
      expect(Number.isFinite(signal(Number.NaN))).toBe(true);
      expect(Number.isFinite(signal(-100))).toBe(true);
    }
  });
});
