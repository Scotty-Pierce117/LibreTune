/**
 * Test signals for the designer preview and Motion-tab bench.
 *
 * Pure, deterministic functions of elapsed time — the same signal fed two
 * gauges produces the same motion, and the bench can replay it without
 * storing samples. Values are returned in channel units (range min..max),
 * so the preview exercises the real thresholds and zones.
 */

export type TestSignalKind = 'step' | 'ramp' | 'sine' | 'random' | 'sweep';

export interface TestSignalOptions {
  /** Cycle length in ms. Default 3000. */
  periodMs?: number;
  /** Seed for the deterministic random signal. Default 1. */
  seed?: number;
}

/** A function of elapsed milliseconds returning a channel value. */
export type TestSignal = (tMs: number) => number;

const DEFAULT_PERIOD_MS = 3000;

/** mulberry32 — tiny deterministic PRNG. */
function mulberry32(seed: number): number {
  let a = seed >>> 0;
  a = (a + 0x6d2b79f5) >>> 0;
  let t = a;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** Build a test signal that sweeps the gauge's range. */
export function createTestSignal(
  kind: TestSignalKind,
  min: number,
  max: number,
  opts: TestSignalOptions = {},
): TestSignal {
  const period = Math.max(200, opts.periodMs ?? DEFAULT_PERIOD_MS);
  const seed = (opts.seed ?? 1) >>> 0;
  const span = max - min;

  return (tMs: number): number => {
    const t = Number.isFinite(tMs) && tMs > 0 ? tMs : 0;
    let pct: number;
    switch (kind) {
      case 'step':
        // Two levels, alternating — the classic needle-settle test.
        pct = Math.floor(t / period) % 2 === 0 ? 0.25 : 0.8;
        break;
      case 'ramp':
        pct = (t % period) / period;
        break;
      case 'sine':
        pct = 0.5 + 0.5 * Math.sin((2 * Math.PI * t) / period);
        break;
      case 'sweep': {
        const p = (t % period) / period;
        pct = p < 0.5 ? p * 2 : 2 - p * 2; // triangle, full range
        break;
      }
      case 'random': {
        // One new deterministic value per 400 ms slot.
        const slot = Math.floor(t / 400);
        pct = mulberry32((seed + slot * 2654435761) >>> 0);
        break;
      }
    }
    return min + pct * span;
  };
}

/** Human labels for the bench buttons. */
export const TEST_SIGNAL_LABELS: ReadonlyArray<{ kind: TestSignalKind; label: string }> = [
  { kind: 'step', label: 'Step' },
  { kind: 'ramp', label: 'Ramp' },
  { kind: 'sine', label: 'Sine' },
  { kind: 'sweep', label: 'Sweep' },
  { kind: 'random', label: 'Random' },
];
