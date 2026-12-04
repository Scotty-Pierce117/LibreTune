import { describe, expect, it } from 'vitest';
import type { GaugeFile, OnWhen } from '@libretune/gauge-core';
import { createPreviewProviders } from '../previewValues';

/** Short period so the sweep maths is easy to read (t = period/2 is the max). */
const PERIOD = 1000;

interface GaugeSpec {
  id?: string;
  channel: string;
  fallbacks?: string[];
  renderer?: string;
  min?: number;
  max?: number;
  onWhen?: OnWhen | null;
}

let seq = 0;
function gauge(spec: GaugeSpec): GaugeFile {
  seq += 1;
  return {
    schema_version: 2,
    id: spec.id ?? `01PREVIEW${String(seq).padStart(16, '0')}`,
    name: `Gauge ${seq}`,
    data: {
      channel: spec.channel,
      fallbacks: spec.fallbacks ?? [],
      units: '',
      range: { min: spec.min ?? 0, max: spec.max ?? 100 },
      warn: null,
      crit: null,
      low_warn: null,
      low_crit: null,
      on_when: spec.onWhen ?? null,
      digits: 0,
      peak_hold: null,
      enabled_condition: null,
    },
    renderer: { id: spec.renderer ?? 'analog-dial' },
  };
}

/** Provider for one gauge driven by a controllable clock. */
function provider(
  specs: GaugeFile[],
  id: string,
  clock: { t: number },
  options: { sweepPeriodMs?: number; switchPeriodMs?: number } = {},
) {
  const providers = createPreviewProviders(specs, {
    now: () => clock.t,
    sweepPeriodMs: PERIOD,
    switchPeriodMs: PERIOD,
    ...options,
  });
  const fn = providers.get(id);
  if (!fn) throw new Error(`no provider for ${id}`);
  return fn;
}

/** Every distinct value a provider produces over one full demo period. */
function samples(read: () => number | undefined, clock: { t: number }, period = PERIOD): number[] {
  const out: number[] = [];
  for (let t = 0; t <= period; t += period / 40) {
    clock.t = t;
    out.push(read() as number);
  }
  return out;
}

describe('createPreviewProviders', () => {
  it('sweeps a gauge from its minimum to its maximum and back', () => {
    const rpm = gauge({ channel: 'rpm', min: 0, max: 8000 });
    const clock = { t: 0 };
    const read = provider([rpm], rpm.id, clock);

    expect(read()).toBeCloseTo(0, 6);
    clock.t = PERIOD * 0.2;
    const rising = read() as number;
    clock.t = PERIOD * 0.4;
    expect(read()).toBeGreaterThan(rising);
    clock.t = PERIOD / 2;
    expect(read()).toBeCloseTo(8000, 6);
    clock.t = PERIOD;
    expect(read()).toBeCloseTo(0, 6);
  });

  it('dwells at each end so the stops and end warning zones are readable', () => {
    const rpm = gauge({ channel: 'rpm', min: 0, max: 8000 });
    const clock = { t: 0 };
    const read = provider([rpm], rpm.id, clock);

    clock.t = PERIOD * 0.05;
    expect(read()).toBe(0);
    clock.t = PERIOD * 0.55;
    expect(read()).toBe(8000);
  });

  it('starts from the gauge minimum, not a nominal cruise value', () => {
    const coolant = gauge({ channel: 'coolant', min: -40, max: 140 });
    const clock = { t: 0 };
    expect(provider([coolant], coolant.id, clock)()).toBe(-40);
  });

  it('never leaves the swept range', () => {
    const map = gauge({ channel: 'map', min: 0, max: 250 });
    const clock = { t: 0 };
    const read = provider([map], map.id, clock);
    for (const value of samples(read, clock)) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(250);
    }
  });

  it('gives two gauges on one channel the same value', () => {
    const dial = gauge({ channel: 'rpm', max: 8000 });
    const card = gauge({ channel: 'rpm', renderer: 'digital-readout', max: 8000 });
    const clock = { t: 0 };
    const providers = createPreviewProviders([dial, card], {
      now: () => clock.t,
      sweepPeriodMs: PERIOD,
    });

    for (const t of [0, 137, 500, 999]) {
      clock.t = t;
      expect(providers.get(dial.id)?.()).toBe(providers.get(card.id)?.());
    }
  });

  it('groups channels case-insensitively', () => {
    const upper = gauge({ channel: 'RPM', max: 8000 });
    const lower = gauge({ channel: ' rpm ', renderer: 'digital-readout', max: 8000 });
    const clock = { t: 250 };
    const providers = createPreviewProviders([upper, lower], {
      now: () => clock.t,
      sweepPeriodMs: PERIOD,
    });
    expect(providers.get(upper.id)?.()).toBe(providers.get(lower.id)?.());
  });

  it('sweeps the union of every displayed range on a channel', () => {
    const narrow = gauge({ channel: 'rpm', max: 8000 });
    const wide = gauge({ channel: 'rpm', renderer: 'digital-readout', max: 10000 });
    const clock = { t: PERIOD / 2 };
    const providers = createPreviewProviders([narrow, wide], {
      now: () => clock.t,
      sweepPeriodMs: PERIOD,
    });
    expect(providers.get(narrow.id)?.()).toBe(10000);
    expect(providers.get(wide.id)?.()).toBe(10000);
  });

  it('holds a degenerate range instead of dividing by zero', () => {
    const point = gauge({ channel: 'fixed', min: 5, max: 5 });
    const clock = { t: 321 };
    expect(provider([point], point.id, clock)()).toBe(5);
  });

  it('alternates a switch channel between its two rule states', () => {
    const brake = gauge({
      channel: 'brakeSwitch',
      renderer: 'led',
      min: 0,
      max: 1,
      onWhen: { op: 'truthy' },
    });
    const clock = { t: 0 };
    const read = provider([brake], brake.id, clock);
    const values = samples(read, clock);
    expect(new Set(values)).toEqual(new Set([0, 1]));
  });

  it('keeps every lamp on a shared switch channel in step', () => {
    const word = gauge({ channel: 'brakeSwitch', renderer: 'led', min: 0, max: 1, onWhen: { op: 'truthy' } });
    const lens = gauge({ channel: 'brakeSwitch', renderer: 'led', min: 0, max: 1, onWhen: { op: 'truthy' } });
    const clock = { t: 0 };
    const providers = createPreviewProviders([word, lens], {
      now: () => clock.t,
      switchPeriodMs: PERIOD,
    });
    for (const t of [0, 100, 400, 700, 999]) {
      clock.t = t;
      expect(providers.get(word.id)?.()).toBe(providers.get(lens.id)?.());
    }
  });

  it('toggles a threshold lamp between the range ends', () => {
    const oil = gauge({
      channel: 'oilPressure',
      renderer: 'led',
      min: 0,
      max: 100,
      onWhen: { op: 'lt', value: 10 },
    });
    const clock = { t: 0 };
    const values = samples(provider([oil], oil.id, clock), clock);
    expect(Math.min(...values)).toBe(0);
    expect(Math.max(...values)).toBe(100);
  });

  it('steps an equality lamp off the exact threshold so it can be seen', () => {
    const gear = gauge({
      channel: 'gear',
      renderer: 'led',
      min: 0,
      max: 10,
      onWhen: { op: 'eq', value: 5 },
    });
    const clock = { t: 0 };
    const values = new Set(samples(provider([gear], gear.id, clock), clock));
    expect(values).toEqual(new Set([5, 6]));
  });

  it('sweeps a channel that a dial displays, so its lamp crosses the threshold', () => {
    const dial = gauge({ channel: 'batteryVolt', min: 9, max: 15 });
    const lamp = gauge({
      channel: 'batteryVolt',
      renderer: 'led',
      min: 0,
      max: 20,
      onWhen: { op: 'lt', value: 12.5 },
    });
    const clock = { t: 0 };
    const providers = createPreviewProviders([dial, lamp], {
      now: () => clock.t,
      sweepPeriodMs: PERIOD,
    });

    // Bottom of the sweep: the low-voltage lamp is lit and the dial agrees.
    expect(providers.get(dial.id)?.()).toBe(9);
    expect(providers.get(lamp.id)?.()).toBe(9);
    // Top of the sweep: above the threshold, so the lamp is out.
    clock.t = PERIOD / 2;
    expect(providers.get(dial.id)?.()).toBe(15);
    expect(providers.get(lamp.id)?.()).toBe(15);
  });

  it('follows a displayed channel through a fallback name', () => {
    const row = gauge({ channel: 'batteryVoltage', min: 8, max: 16 });
    const lamp = gauge({
      channel: 'batteryVolt',
      fallbacks: ['batteryVoltage', 'batt'],
      renderer: 'led',
      min: 0,
      max: 20,
      onWhen: { op: 'lt', value: 12.5 },
    });
    const clock = { t: 0 };
    const providers = createPreviewProviders([row, lamp], {
      now: () => clock.t,
      sweepPeriodMs: PERIOD,
    });

    // The lamp is not a switch here: it rides the row's sweep and crosses
    // its own threshold, so the two elements cannot contradict each other.
    clock.t = 0;
    expect(providers.get(lamp.id)?.()).toBe(8);
    clock.t = PERIOD / 2;
    expect(providers.get(lamp.id)?.()).toBe(16);
  });

  it('spreads switch phases so both lamp states are on screen at once', () => {    const lamps = ['brakeSwitch', 'parkBrake', 'doorsOpen', 'bootOpen'].map((channel) =>
      gauge({ channel, renderer: 'led', min: 0, max: 1, onWhen: { op: 'truthy' } }),
    );
    const clock = { t: 0 };
    const providers = createPreviewProviders(lamps, {
      now: () => clock.t,
      switchPeriodMs: 3600,
    });
    const patterns = new Set<string>();
    for (let t = 0; t < 3600; t += 60) {
      clock.t = t;
      patterns.add(lamps.map((l) => providers.get(l.id)?.()).join(','));
    }
    expect(patterns.size).toBeGreaterThan(1);
  });

  it('is a deterministic function of time', () => {
    const gauges = [
      gauge({ channel: 'rpm', max: 8000 }),
      gauge({ channel: 'brakeSwitch', renderer: 'led', min: 0, max: 1, onWhen: { op: 'truthy' } }),
    ];
    const a = createPreviewProviders(gauges, { now: () => 1234 });
    const b = createPreviewProviders(gauges, { now: () => 1234 });
    for (const g of gauges) expect(a.get(g.id)?.()).toBe(b.get(g.id)?.());
  });

  it('falls back to live data when a gauge has no channel', () => {
    const blank = gauge({ channel: '   ' });
    const clock = { t: 0 };
    expect(provider([blank], blank.id, clock)()).toBeUndefined();
  });

  it('treats prototype-named channels as ordinary channels', () => {
    for (const channel of ['constructor', 'toString', '__proto__']) {
      const g = gauge({ channel, max: 10 });
      const clock = { t: PERIOD / 2 };
      expect(provider([g], g.id, clock)()).toBe(10);
    }
  });

  it('ignores non-finite time', () => {
    const g = gauge({ channel: 'rpm', max: 8000 });
    const providers = createPreviewProviders([g], { now: () => Number.NaN });
    expect(providers.get(g.id)?.()).toBe(0);
  });
});
