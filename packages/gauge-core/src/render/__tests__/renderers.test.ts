/**
 * Renderer golden snapshots — one static + one dynamic op stream per
 * built-in renderer. Deterministic pure-data snapshots (RecordingSink), so
 * CI catches geometry/colour regressions on any platform.
 *
 * Update intentionally after a renderer change:
 *   npx vitest run -u
 */

import { describe, it, expect } from 'vitest';
import { RecordingSink } from '../../draw/record';
import { resolveGauge } from '../../style/resolve';
import { RENDERERS } from '../index';
import type { RenderFrame } from '../types';
import type { GaugeFile } from '../../generated/GaugeFile';
import type { GaugeData } from '../../generated/GaugeData';

const TEST_ID = '01J8DASHRPM000000000000000';

function makeData(over: Partial<GaugeData> = {}): GaugeData {
  return {
    channel: 'rpm',
    fallbacks: [],
    units: 'rpm',
    range: { min: 0, max: 8000 },
    warn: 6500,
    crit: 7400,
    low_warn: null,
    low_crit: null,
    digits: 0,
    peak_hold: true,
    enabled_condition: null,
    ...over,
  };
}

function makeFrame(rendererId: string, size: [number, number]): RenderFrame {
  const gauge: GaugeFile = {
    schema_version: 2,
    id: TEST_ID,
    name: 'RPM',
    data: makeData(),
    renderer: { id: rendererId },
  };
  const { style } = resolveGauge({ gauge });
  const history = [1200, 1800, 2400, 2600, 3100, 3500, 4200, 4400, 4600, 4800, 5000, 4200];
  return {
    width: size[0],
    height: size[1],
    style,
    data: gauge.data,
    name: gauge.name,
    values: { needle: 4200, value: 4200, bar: 4200, zone: 4200 },
    peakValue: 6100,
    history,
    zone: 'normal',
    spikeActive: false,
  };
}

const SIZES: Record<string, [number, number]> = {
  'analog-dial': [220, 220],
  tach: [220, 220],
  'fuel-meter': [200, 160],
  'arc-sweep': [220, 220],
  round: [220, 220],
  'h-bar': [260, 110],
  'v-bar': [120, 240],
  'segmented-bar': [260, 110],
  'digital-readout': [240, 120],
  trend: [280, 160],
  histogram: [280, 160],
  led: [140, 140],
};

describe('dial clocking tokens', () => {
  /** Needle tip angle (canvas degrees) for the analog dial at `value`. */
  function needleAngles(startDeg: number | null, sweepDeg: number | null): number[] {
    const gauge: GaugeFile = {
      schema_version: 2,
      id: TEST_ID,
      name: 'RPM',
      data: makeData({ warn: null, crit: null, peak_hold: false }),
      renderer: { id: 'analog-dial' },
      ...(startDeg == null && sweepDeg == null
        ? {}
        : { style: { dial: { start_deg: startDeg, sweep_deg: sweepDeg } } }),
    };
    const { style } = resolveGauge({ gauge });
    const angles: number[] = [];
    for (const value of [0, 4000]) {
      const frame: RenderFrame = {
        width: 220,
        height: 220,
        style,
        data: gauge.data,
        name: gauge.name,
        values: { needle: value, value, bar: value, zone: value },
        peakValue: null,
        history: [],
        zone: 'normal',
        spikeActive: false,
      };
      const sink = new RecordingSink();
      RENDERERS['analog-dial'].drawDynamic(frame, sink);
      // The needle is drawn after a rotate transform; its `rad` is the
      // needle angle (the first rotate in the dynamic stream).
      const rotate = sink.getOps().find((o) => o.op === 'rotate') as
        | { rad: number }
        | undefined;
      if (!rotate) throw new Error('no needle rotation');
      const deg = (rotate.rad * 180) / Math.PI;
      angles.push(Math.round(((deg % 360) + 360) % 360));
    }
    return angles;
  }

  it('keeps the renderer geometry when the token is unset', () => {
    // The classic dial starts at 225° canvas and sweeps 270°.
    expect(needleAngles(null, null)).toEqual([225, 0]);
  });

  it('applies clock-degrees tokens on top of the renderer geometry', () => {
    // 225 clock = lower-left = 135° canvas; 4000 rpm sits at the top (270°).
    expect(needleAngles(225, 270)).toEqual([135, 270]);
  });

  it('honours a sweep-only override', () => {
    // 180° sweep from the classic 225° canvas start: 4000 rpm lands at 315°.
    expect(needleAngles(null, 180)).toEqual([225, 315]);
  });
});

describe('built-in renderers', () => {
  it('registers exactly the twelve curated ids', () => {
    expect(Object.keys(RENDERERS).sort()).toEqual(
      [
        'analog-dial',
        'arc-sweep',
        'digital-readout',
        'fuel-meter',
        'h-bar',
        'histogram',
        'led',
        'round',
        'segmented-bar',
        'tach',
        'trend',
        'v-bar',
      ].sort(),
    );
  });

  for (const [id, renderer] of Object.entries(RENDERERS)) {
    const size = SIZES[id] ?? [220, 220];

    it(`static snapshot: ${id}`, async () => {
      const frame = makeFrame(id, size);
      const sink = new RecordingSink();
      renderer.drawStatic?.(frame, sink);
      await expect(JSON.stringify(sink.getOps())).toMatchFileSnapshot(
        `__snapshots__/${id}.static.json`,
      );
    });

    it(`dynamic snapshot: ${id}`, async () => {
      const frame = makeFrame(id, size);
      const sink = new RecordingSink();
      renderer.drawDynamic(frame, sink);
      await expect(JSON.stringify(sink.getOps())).toMatchFileSnapshot(
        `__snapshots__/${id}.dynamic.json`,
      );
    });

    it(`dynamic draws deterministically: ${id}`, () => {
      const render = (): string => {
        const sink = new RecordingSink();
        renderer.drawDynamic(makeFrame(id, size), sink);
        return JSON.stringify(sink.getOps());
      };
      expect(render()).toBe(render());
    });
  }
});
