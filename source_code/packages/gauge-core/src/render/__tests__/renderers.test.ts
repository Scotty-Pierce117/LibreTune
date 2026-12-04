/**
 * Renderer golden snapshots — one static + one dynamic op stream per
 * built-in renderer. Deterministic pure-data snapshots (RecordingSink), so
 * CI catches geometry/colour regressions on any platform.
 *
 * Update intentionally after a renderer change:
 *   npx vitest run -u
 */

import { describe, it, expect } from 'vitest';
import { RecordingSink, type DrawOp } from '../../draw/record';
import { resolveGauge } from '../../style/resolve';
import { RENDERERS } from '../index';
import type { RenderFrame } from '../types';
import type { GaugeFile } from '../../generated/GaugeFile';
import type { GaugeData } from '../../generated/GaugeData';
import type { LampStyle } from '../../generated/LampStyle';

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
    images: { get: () => null },
    // 4200 rpm on a 0..8000 range is above the legacy midpoint: lit.
    lamp: { on: true, blinking: false, visible: true, phase: 0 },
  };
}

/** A minimal `led` frame with `lamp` style overrides and a chosen state. */
function makeLampFrame(
  name: string,
  lamp: LampStyle,
  visible: boolean,
  images: ReadonlyMap<string, CanvasImageSource> = new Map(),
): RenderFrame {
  const gauge: GaugeFile = {
    schema_version: 2,
    id: TEST_ID,
    name,
    data: makeData({
      channel: 'brakeSwitch',
      units: '',
      range: { min: 0, max: 1 },
      warn: null,
      crit: null,
      on_when: { op: 'truthy' },
    }),
    renderer: { id: 'led' },
    style: { lamp },
  };
  const { style } = resolveGauge({ gauge });
  return {
    width: 140,
    height: 140,
    style,
    data: gauge.data,
    name,
    values: { needle: 1, value: 1, bar: 1, zone: 1 },
    peakValue: null,
    history: [],
    zone: 'normal',
    spikeActive: false,
    images: { get: (id: string) => images.get(id) ?? null },
    lamp: { on: visible, blinking: false, visible, phase: 0 },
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
        images: { get: () => null },
        lamp: { on: false, blinking: false, visible: false, phase: 0 },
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

describe('led indicator lamp', () => {
  const texts = (ops: readonly DrawOp[]) =>
    ops.flatMap((op) => (op.op === 'fillText' ? [op.spec] : []));

  it('draws a text tell-tale as named text, never a lens or artwork', () => {
    const draw = (visible: boolean) => {
      const sink = new RecordingSink();
      // `value: false` keeps the numeric readout out of the stream, so every
      // fillText here is one line of the tell-tale name.
      RENDERERS['led'].drawDynamic(
        makeLampFrame("MAINT REQ'D", { text_only: true, value: false }, visible),
        sink,
      );
      return sink.getOps();
    };
    const lit = draw(true);
    const off = draw(false);

    for (const ops of [lit, off]) {
      expect(ops.some((op) => op.op === 'drawImageAsset')).toBe(false);
      expect(ops.some((op) => op.op === 'fill'), 'a text tell-tale has no lens').toBe(false);
    }

    const litLines = texts(lit);
    const offLines = texts(off);
    expect(litLines.map((line) => line.text)).toEqual(['MAINT', "REQ'D"]);
    expect(offLines.map((line) => line.text)).toEqual(['MAINT', "REQ'D"]);
    // Two lines, one size — shrink-per-line would make them differ. The size
    // lives in the CSS `font` shorthand (TextSpec has no separate size field).
    expect(litLines[1].font).toBe(litLines[0].font);
    expect(litLines[1].y).not.toBe(litLines[0].y);
    expect(litLines[0].color).not.toBe(offLines[0].color);
  });

  it('draws no lens plate in the static phase for a text tell-tale', () => {
    const sink = new RecordingSink();
    // The socket plate is drawn by `drawStatic`, not `drawDynamic`: a text
    // tell-tale must skip it in both phases, or a dim disc appears behind the
    // printed word (which is the "lens" bug this renderer removed).
    RENDERERS['led'].drawStatic?.(
      makeLampFrame("MAINT REQ'D", { text_only: true, value: false }, false),
      sink,
    );
    const ops = sink.getOps();
    expect(ops.some((op) => op.op === 'fill'), 'a text tell-tale has no lens plate').toBe(false);
    expect(ops.some((op) => op.op === 'drawImageAsset')).toBe(false);
  });

  it('swaps the artwork between the lit and unlit states', () => {
    const images = new Map<string, CanvasImageSource>([
      ['lamp-on', { width: 64, height: 64 } as unknown as CanvasImageSource],
      ['lamp-off', { width: 64, height: 64 } as unknown as CanvasImageSource],
    ]);
    const drawnIds = (visible: boolean) => {
      const sink = new RecordingSink();
      RENDERERS['led'].drawDynamic(
        makeLampFrame('BRAKE', { on_image: 'lamp-on', off_image: 'lamp-off' }, visible, images),
        sink,
      );
      return sink.getOps().flatMap((op) => (op.op === 'drawImageAsset' ? [op.id] : []));
    };

    expect(drawnIds(true)).toEqual(['lamp-on']);
    expect(drawnIds(false)).toEqual(['lamp-off']);
  });

  it('borrows the other state’s artwork, dimmed, when only one image is set', () => {
    const image = { width: 64, height: 64 } as unknown as CanvasImageSource;
    const images = new Map<string, CanvasImageSource>([
      ['lamp-on', image],
      ['lamp-off', image],
    ]);
    const frame = (lamp: LampStyle, visible: boolean) =>
      makeLampFrame('BRAKE', { value: false, ...lamp }, visible, images);
    const draw = (lamp: LampStyle, visible: boolean) => {
      const sink = new RecordingSink();
      RENDERERS['led'].drawDynamic(frame(lamp, visible), sink);
      const ops = sink.getOps();
      const ids = ops.flatMap((op) => (op.op === 'drawImageAsset' ? [op.id] : []));
      const alphas = ops.flatMap((op) => (op.op === 'alpha' ? [op.a] : []));
      return { ids, alpha: alphas[0] ?? 1 };
    };

    const offDim = frame({ off_image: 'lamp-off' }, true).style.lamp.offDim;
    expect(offDim, 'off_dim must actually dim').toBeGreaterThan(0);
    expect(offDim, 'off_dim must actually dim').toBeLessThan(1);

    // Visible with only an off image: the state that has no image of its own
    // borrows the other one at `off_dim`. Drawing it at full opacity would
    // make the lamp look identical on and off — a static picture.
    expect(draw({ off_image: 'lamp-off' }, true)).toEqual({ ids: ['lamp-off'], alpha: offDim });
    // The mirror case (off with only an on image) has always done this.
    expect(draw({ on_image: 'lamp-on' }, false)).toEqual({ ids: ['lamp-on'], alpha: offDim });
    // A complete pair is drawn at full opacity in both states.
    expect(draw({ on_image: 'lamp-on', off_image: 'lamp-off' }, true)).toEqual({
      ids: ['lamp-on'],
      alpha: 1,
    });
    expect(draw({ on_image: 'lamp-on', off_image: 'lamp-off' }, false)).toEqual({
      ids: ['lamp-off'],
      alpha: 1,
    });
  });
});
