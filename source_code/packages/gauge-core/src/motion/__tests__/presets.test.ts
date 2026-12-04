import { describe, it, expect } from 'vitest';
import { FEEL_PRESETS, FAMILY_MOTION_DEFAULTS, feelPreset } from '../presets';
import { simulateMotion } from '../step';
import { resolveMotion } from '../../style/resolve';
import type { ResolvedElementMotion } from '../types';
import type { GaugeFile } from '../../generated/GaugeFile';

const SPAN = 8000;

/** Minimal gauge whose motion is entirely decided by a preset. */
function presetGauge(preset: string): GaugeFile {
  return {
    schema_version: 2,
    id: '01J8DASHRPM000000000000000',
    name: 'RPM',
    data: { channel: 'rpm', range: { min: 0, max: SPAN } },
    renderer: { id: 'analog-dial' },
    motion: { preset },
  };
}

/** Resolve a preset through the real cascade, then simulate it. */
function simulatePreset(preset: string) {
  const { motion } = resolveMotion({ gauge: presetGauge(preset) });
  const element: ResolvedElementMotion = motion;
  return simulateMotion(element, SPAN, 0, 4000);
}

/** First time the trace is within `fraction` of the target, in ms. */
function timeToWithin(
  samples: number[],
  target: number,
  fraction: number,
  dtMs: number,
): number | null {
  const eps = Math.abs(target) * fraction;
  for (let i = 0; i < samples.length; i++) {
    if (Math.abs(samples[i] - target) <= eps) return (i + 1) * dtMs;
  }
  return null;
}

describe('feel presets', () => {
  it('exposes exactly the six documented feels', () => {
    expect(FEEL_PRESETS.map((p) => p.id)).toEqual([
      'instant',
      'responsive',
      'smooth',
      'analog',
      'heavy',
      'racing',
    ]);
    for (const p of FEEL_PRESETS) {
      expect(p.label.length).toBeGreaterThan(0);
      expect(p.description.length).toBeGreaterThan(10);
    }
    expect(feelPreset('analog')).toBeDefined();
    expect(feelPreset('nope')).toBeUndefined();
    expect(feelPreset(null)).toBeUndefined();
  });

  it('every family has motion defaults that name a valid model', () => {
    for (const defaults of Object.values(FAMILY_MOTION_DEFAULTS)) {
      expect(['instant', 'ema', 'spring']).toContain(defaults.model);
    }
  });

  it('instant settles on the first frame (0 ms of motion)', () => {
    expect(simulatePreset('instant').settleMs).toBe(0);
  });

  it('responsive tracks fast, smooth is visibly lazier', () => {
    // Compare coverage after 100 ms of a step.
    const resp = simulatePreset('responsive').samples[6]; // 7th 16 ms frame ≈ 112 ms
    const smooth = simulatePreset('smooth').samples[6];
    expect(resp).toBeGreaterThan(smooth);
    expect(resp / 4000).toBeGreaterThan(0.85);
  });

  it('analog settles in roughly a quarter second without visible overshoot', () => {
    const r = simulatePreset('analog');
    // Reaches 1 % of the step in ~300 ms, full rest (0.1 %) a bit later.
    const within1pct = timeToWithin(r.samples, 4000, 0.01, 16);
    expect(within1pct).not.toBeNull();
    expect(within1pct!).toBeLessThan(400);
    expect(r.settleMs!).toBeLessThan(650);
    expect(r.overshoot).toBeLessThan(0.005);
  });

  it('heavy is slower than analog', () => {
    expect(simulatePreset('heavy').settleMs!).toBeGreaterThan(
      simulatePreset('analog').settleMs!,
    );
  });

  it('racing overshoots and settles quickly', () => {
    const r = simulatePreset('racing');
    expect(r.overshoot).toBeGreaterThan(0.005);
    expect(r.settleMs!).toBeLessThan(800);
  });

  it('falls slower than it rises under the analog preset', () => {
    const gauge = presetGauge('analog');
    const { motion } = resolveMotion({ gauge });
    const rise = simulateMotion(motion, SPAN, 0, 4000);
    const fall = simulateMotion(motion, SPAN, 4000, 0);
    expect(fall.settleMs!).toBeGreaterThan(rise.settleMs!);
  });
});
