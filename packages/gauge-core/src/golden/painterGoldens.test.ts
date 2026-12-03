/**
 * Painter golden op-streams — Phase-0 reference snapshots.
 *
 * Each current painter renders once against the deterministic fixtures in
 * `fixtures.ts` through a recording context, and the recorded call stream
 * is snapshotted to disk. These are *reference* records of what the
 * pre-overhaul painters draw, not compat obligations: the Phase-3 rewrite
 * replaces the renderers and regenerates this file deliberately.
 *
 * Because the op stream is pure data, the snapshots are deterministic on
 * every platform (no rasterizer, no fonts, no DPR), which PNG goldens
 * never are. A double-render equality assertion guards that determinism
 * explicitly — a painter that goes nondeterministic fails loudly instead
 * of freezing luck into a snapshot.
 *
 * Update intentionally with: `npx vitest run -u` after a renderer change.
 */

import { describe, it, expect } from 'vitest';
import { createRecordingContext } from './recordingContext';
import { makeGaugeConfig, makeGoldenPainterContext } from './fixtures';
import type { Painter } from '../painters/types';
import type { TsGaugeConfig } from '../model/gauge';
import { basicReadoutPainter } from '../painters/basicReadout';
import { horizontalBarPainter } from '../painters/horizontalBar';
import { horizontalDashedBarPainter } from '../painters/horizontalDashedBar';
import { horizontalLinePainter } from '../painters/horizontalLine';
import { verticalBarPainter } from '../painters/verticalBar';
import { verticalDashedBarPainter } from '../painters/verticalDashedBar';
import { analogBarGaugePainter } from '../painters/analogBarGauge';
import { analogMovingBarGaugePainter } from '../painters/analogMovingBarGauge';
import { histogramPainter } from '../painters/histogram';
import { lineGraphPainter } from '../painters/lineGraph';
import { telemetryStatPainter } from '../painters/telemetryStat';
import { multiChannelTrendPainter } from '../painters/multiChannelTrend';
import { analogGaugePainter } from '../painters/analogGauge';
import { roundGaugePainter } from '../painters/roundGauge';
import { roundDashedGaugePainter } from '../painters/roundDashedGauge';
import { sweepGaugePainter } from '../painters/sweepGauge';
import { tachometerPainter } from '../painters/tachometer';
import { fuelMeterPainter } from '../painters/fuelMeter';

interface GoldenCase {
  name: string;
  painter: Painter;
  width: number;
  height: number;
  config?: Partial<TsGaugeConfig>;
}

const cases: GoldenCase[] = [
  // Digital readouts
  { name: 'basicReadout', painter: basicReadoutPainter, width: 240, height: 100 },
  { name: 'telemetryStat', painter: telemetryStatPainter, width: 240, height: 120 },

  // Bars
  { name: 'horizontalBar', painter: horizontalBarPainter, width: 240, height: 100 },
  { name: 'horizontalDashedBar', painter: horizontalDashedBarPainter, width: 240, height: 100 },
  { name: 'horizontalLine', painter: horizontalLinePainter, width: 240, height: 100 },
  { name: 'verticalBar', painter: verticalBarPainter, width: 120, height: 240 },
  { name: 'verticalDashedBar', painter: verticalDashedBarPainter, width: 120, height: 240 },
  { name: 'analogBar', painter: analogBarGaugePainter, width: 240, height: 120 },
  { name: 'analogMovingBar', painter: analogMovingBarGaugePainter, width: 240, height: 120 },

  // Circular dials
  { name: 'analogGauge', painter: analogGaugePainter, width: 220, height: 220 },
  {
    name: 'analogGaugeSectorFace',
    painter: analogGaugePainter,
    width: 220,
    height: 220,
    config: { face_angle: 180, sweep_angle: 180, sweep_begin_degree: 180, start_angle: 180 },
  },
  { name: 'roundGauge', painter: roundGaugePainter, width: 220, height: 220 },
  { name: 'roundDashedGauge', painter: roundDashedGaugePainter, width: 220, height: 220 },
  { name: 'sweepGauge', painter: sweepGaugePainter, width: 220, height: 220 },
  { name: 'tachometer', painter: tachometerPainter, width: 220, height: 220 },
  { name: 'fuelMeter', painter: fuelMeterPainter, width: 180, height: 140 },

  // Time series (draw from the golden realtime stub's history)
  { name: 'histogram', painter: histogramPainter, width: 240, height: 140 },
  { name: 'lineGraph', painter: lineGraphPainter, width: 240, height: 140 },
  {
    name: 'multiChannelTrend',
    painter: multiChannelTrendPainter,
    width: 280,
    height: 160,
    config: {
      gauge_painter: 'MultiChannelTrend',
      title: 'LIVE TREND',
      extra_attrs: {
        lt_series2_channel: 'map',
        lt_series2_label: 'MAP',
        lt_series2_color: '#5eead4',
        lt_series2_min: '0',
        lt_series2_max: '250',
        lt_series3_channel: 'clt',
        lt_series3_label: 'CLT',
        lt_series3_color: '#fbbf24',
        lt_series3_min: '0',
        lt_series3_max: '120',
      },
    },
  },
];

describe('painter golden op-streams (Phase-0 reference)', () => {
  for (const c of cases) {
    it(`snapshot: ${c.name}`, async () => {
      const render = (): string => {
        const rec = createRecordingContext();
        const config = makeGaugeConfig({
          gauge_painter: c.name === 'multiChannelTrend' ? 'MultiChannelTrend' : 'AnalogGauge',
          ...c.config,
        });
        const pctx = makeGoldenPainterContext({
          ctx: rec.ctx,
          width: c.width,
          height: c.height,
          config,
        });
        c.painter(pctx);
        return JSON.stringify(rec.ops);
      };

      // Determinism guard: two identical renders must be byte-identical.
      expect(render()).toBe(render());

      await expect(render()).toMatchFileSnapshot(`__snapshots__/${c.name}.json`);
    });
  }
});
