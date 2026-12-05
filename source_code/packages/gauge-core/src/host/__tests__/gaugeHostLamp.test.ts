/**
 * Lamp behaviour — the part of the LED element that makes it an element.
 *
 * A warning light has to be driven by data, not baked into artwork:
 *  - state comes from `data.on_when`, or the legacy midpoint rule when unset;
 *  - blinking is wall-clock driven, so a frame is reproducible;
 *  - an unbound lamp is *off* (fail-safe), never lit;
 *  - artwork is drawn from the gauge's own assets, on and off states
 *    swapped, and the host keeps drawing until the decode lands.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { GaugeHost, type GaugeCanvasLike } from '../gaugeHost';
import { createRecordingContext, type RecordingContext } from '../../golden/recordingContext';
import { RecordingSink } from '../../draw/record';
import { CanvasSink } from '../../draw/canvas';
import { ledRenderer } from '../../render/led';
import { resolveGauge } from '../../style/resolve';
import type { GaugeFile } from '../../generated/GaugeFile';
import type { OnWhen } from '../../generated/OnWhen';

function stubCanvas(): GaugeCanvasLike & { rec: RecordingContext } {
  const rec = createRecordingContext();
  return { width: 0, height: 0, getContext: () => rec.ctx, rec };
}

/** HTMLImageElement stand-in that remembers its data URL and completes late. */
class FakeImage {
  /** Every image the cache has asked the platform to decode, in order. */
  static instances: FakeImage[] = [];
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  complete = true;
  naturalWidth = 64;
  naturalHeight = 64;
  src = '';
  assigned = '';
  setSrc(value: string): void {
    this.src = value;
  }
  constructor() {
    FakeImage.instances.push(this);
    // `src` is assigned by the cache; resolve on the next microtask, which is
    // what makes "the first frame has no art" observable.
    Object.defineProperty(this, 'src', {
      get: () => this.assigned,
      set: (value: string) => {
        this.assigned = value;
        queueMicrotask(() => this.onload?.());
      },
    });
  }
}

function lampGauge(over: {
  onWhen?: OnWhen | null;
  onImage?: string | null;
  offImage?: string | null;
  value?: boolean;
  blink?: boolean;
}): GaugeFile {
  const images = [
    { id: 'lamp-on', kind: 'svg' as const, data: 'b24=' },
    { id: 'lamp-off', kind: 'svg' as const, data: 'b2Zm' },
  ];
  return {
    schema_version: 2,
    id: '01J8DASHLAMP00000000000000',
    name: 'OIL',
    data: {
      channel: 'oilPressure',
      fallbacks: [],
      units: null,
      range: { min: 0, max: 1 },
      warn: null,
      crit: null,
      low_warn: null,
      low_crit: null,
      on_when:
        over.onWhen === undefined ? { op: 'truthy', value: null, invert: null } : over.onWhen,
      digits: 0,
      peak_hold: null,
      enabled_condition: null,
    },
    renderer: { id: 'led' },
    style:
      over.onImage === null && over.offImage === null
        ? {}
        : {
            lamp: {
              on_image: over.onImage === undefined ? 'lamp-on' : over.onImage,
              off_image: over.offImage === undefined ? 'lamp-off' : over.offImage,
              value: over.value ?? false,
            },
          },
    motion: over.blink ? { blink: { enabled: true, period_ms: 500, duty: 0.5 } } : {},
    assets: { fonts: [], images },
  };
}

/** Frame a value and return the op log for that single frame. */
function frameOps(host: GaugeHost, canvas: { rec: RecordingContext }, now: number) {
  canvas.rec.ops.length = 0;
  host.render(now);
  return canvas.rec.ops;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  FakeImage.instances.length = 0;
});

describe('GaugeHost — lamp state', () => {
  it('lights when the channel satisfies `on_when`', () => {
    const main = stubCanvas();
    let value = 1;
    const host = new GaugeHost({
      canvas: main,
      gauge: lampGauge({ onImage: null, offImage: null }),
      valueProvider: () => value,
    });
    host.resize(100, 100, 1);

    // Procedural lamp: a lit lamp fills with the palette's needle colour.
    value = 1;
    let ops = frameOps(host, main, 1000);
    expect(ops.some((o) => o.op === 'fill')).toBe(true);

    value = 0;
    ops = frameOps(host, main, 1016);
    // Off draws a stroke around the dark lens; the lit lens has no stroke.
    expect(ops.some((o) => o.op === 'stroke')).toBe(true);
    host.dispose();
  });

  it('honours `invert`', () => {
    const main = stubCanvas();
    let value = 1;
    const host = new GaugeHost({
      canvas: main,
      gauge: lampGauge({
        onImage: null,
        offImage: null,
        onWhen: { op: 'truthy', value: null, invert: true },
      }),
      valueProvider: () => value,
    });
    host.resize(100, 100, 1);

    value = 1;
    // `stroke` marks the dark lens, so these are the *off* states: inverted,
    // "truthy" means the lamp is out.
    const strokeAtOne = frameOps(host, main, 1000).some((o) => o.op === 'stroke');
    value = 0;
    const strokeAtZero = frameOps(host, main, 1016).some((o) => o.op === 'stroke');
    // Inverted: lit means "not truthy", so 0 is the lit state.
    expect(strokeAtOne).toBe(true);
    expect(strokeAtZero).toBe(false);
    host.dispose();
  });

  it('falls back to the legacy midpoint rule when `on_when` is absent', () => {
    const main = stubCanvas();
    let value = 0.8;
    const gauge = lampGauge({ onImage: null, offImage: null, onWhen: null });
    gauge.data.range = { min: 0, max: 1 };
    const host = new GaugeHost({
      canvas: main,
      gauge,
      valueProvider: () => value,
    });
    host.resize(100, 100, 1);

    expect(frameOps(host, main, 1000).some((o) => o.op === 'stroke')).toBe(false);
    value = 0.2;
    expect(frameOps(host, main, 1016).some((o) => o.op === 'stroke')).toBe(true);
    host.dispose();
  });

  it('leaves an unbound lamp off', () => {
    const main = stubCanvas();
    const host = new GaugeHost({
      canvas: main,
      gauge: lampGauge({ onImage: null, offImage: null }),
      // No channel source and no value provider: nothing is bound.
    });
    host.resize(100, 100, 1);
    expect(frameOps(host, main, 1000).some((o) => o.op === 'stroke')).toBe(true);
    host.dispose();
  });

  it('uses `jitter` as hysteresis on the flip', () => {
    const main = stubCanvas();
    let value = 0.9;
    const gauge = lampGauge({
      onImage: null,
      offImage: null,
      onWhen: { op: 'gte', value: 0.5, invert: null },
    });
    gauge.data.range = { min: 0, max: 1 };
    gauge.motion = { jitter: 0.2 };
    const host = new GaugeHost({ canvas: main, gauge, valueProvider: () => value });
    host.resize(100, 100, 1);

    // 0.9 → above the threshold: lit.
    expect(frameOps(host, main, 1000).some((o) => o.op === 'stroke')).toBe(false);
    // 0.45 is inside the ±0.2 band: the previous state is held (still lit).
    value = 0.45;
    expect(frameOps(host, main, 1016).some((o) => o.op === 'stroke')).toBe(false);
    // 0.1 is clear of the band: it flips.
    value = 0.1;
    expect(frameOps(host, main, 1032).some((o) => o.op === 'stroke')).toBe(true);
    host.dispose();
  });
});

describe('GaugeHost — lamp blink', () => {
  it('blinks on the wall clock with the configured period and duty', () => {
    const main = stubCanvas();
    const host = new GaugeHost({
      canvas: main,
      gauge: lampGauge({ onImage: null, offImage: null, blink: true }),
      valueProvider: () => 1,
    });
    host.resize(100, 100, 1);

    // 500 ms period, 50 % duty: lit for [0,250), dark for [250,500).
    const lit = (now: number) => !frameOps(host, main, now).some((o) => o.op === 'stroke');
    expect(lit(1000)).toBe(true);
    expect(lit(1350)).toBe(false);
    expect(lit(1600)).toBe(true);

    // A blinking lamp must keep the frame loop alive.
    expect(host.render(1616)).toBe(true);
    host.dispose();
  });

  it('does not blink when the lamp is out', () => {
    const main = stubCanvas();
    const host = new GaugeHost({
      canvas: main,
      gauge: lampGauge({ onImage: null, offImage: null, blink: true }),
      valueProvider: () => 0,
    });
    host.resize(100, 100, 1);
    const ops = frameOps(host, main, 1000);
    expect(ops.some((o) => o.op === 'stroke')).toBe(true);
    // Settled and not blinking: the loop may idle.
    expect(host.render(1016)).toBe(false);
    host.dispose();
  });

  it('does not pin the frame loop for a renderer that cannot blink', () => {
    const main = stubCanvas();
    const gauge = lampGauge({ onImage: null, offImage: null, blink: true });
    gauge.renderer = { id: 'analog-dial' };
    const host = new GaugeHost({ canvas: main, gauge, valueProvider: () => 1 });
    host.resize(100, 100, 1);

    // `blink` is lamp behaviour. A dial never reads `frame.lamp`, so an
    // enabled blink must not keep the app rendering at full rate forever.
    expect(host.render(1000)).toBe(false);
    host.dispose();
  });
});

describe('`led` renderer — artwork swap', () => {
  const image = { width: 64, height: 64 } as unknown as CanvasImageSource;

  function artFrame(visible: boolean, over: Record<string, unknown> = {}) {
    const gauge: GaugeFile = lampGauge({});
    gauge.style = {
      lamp: { on_image: 'lamp-on', off_image: 'lamp-off', value: false, ...over },
    };
    const { style } = resolveGauge({ gauge });
    return {
      width: 100,
      height: 100,
      style,
      data: gauge.data,
      name: gauge.name,
      values: { needle: 1, value: 1, bar: 1, zone: 1 },
      peakValue: null,
      history: [],
      zone: 'normal' as const,
      spikeActive: false,
      images: { get: () => image },
      lamp: { on: visible, blinking: false, visible, phase: 0 },
    };
  }

  it('draws the on asset when visible and the off asset when not', () => {
    const on = new RecordingSink();
    ledRenderer.drawDynamic(artFrame(true), on);
    expect(on.getOps().filter((o) => o.op === 'drawImageAsset')).toEqual([
      { op: 'drawImageAsset', id: 'lamp-on', dx: 0, dy: 0, dw: 100, dh: 100 },
    ]);

    const off = new RecordingSink();
    ledRenderer.drawDynamic(artFrame(false), off);
    expect(off.getOps().filter((o) => o.op === 'drawImageAsset')).toEqual([
      { op: 'drawImageAsset', id: 'lamp-off', dx: 0, dy: 0, dw: 100, dh: 100 },
    ]);
  });

  it('preserves aspect ratio with `contain` and fills with `fill`', () => {
    const contain = new RecordingSink();
    ledRenderer.drawDynamic(artFrame(true), contain);
    // 64×64 into a 100×100 box is square: no letterboxing.
    expect(contain.getOps().find((o) => o.op === 'drawImageAsset')).toMatchObject({
      dw: 100,
      dh: 100,
    });

    const fill = new RecordingSink();
    ledRenderer.drawDynamic(artFrame(true, { fit: 'fill' }), fill);
    expect(fill.getOps().find((o) => o.op === 'drawImageAsset')).toMatchObject({
      dw: 100,
      dh: 100,
    });
  });

  it('falls back to the procedural lamp while art is unresolved', () => {
    const sink = new RecordingSink();
    ledRenderer.drawDynamic({ ...artFrame(true), images: { get: () => null } }, sink);
    // Procedural lens: arcs, no asset op.
    expect(sink.getOps().some((o) => o.op === 'drawImageAsset')).toBe(false);
    expect(sink.getOps().some((o) => o.op === 'arc')).toBe(true);
  });
});

describe('GaugeHost — lamp artwork', () => {
  it('draws the lit asset when on and the unlit asset when off', async () => {
    vi.stubGlobal('Image', FakeImage);
    // Spy on the asset op so the assertion names the *asset id*, not just
    // "something was drawn": a swapped/regressed id would otherwise pass.
    const drawnAssets = vi.spyOn(CanvasSink.prototype, 'drawImageAsset');
    const main = stubCanvas();
    let value = 1;
    const host = new GaugeHost({
      canvas: main,
      gauge: lampGauge({}),
      valueProvider: () => value,
    });
    host.resize(100, 100, 1);

    // First frame: the asset is still decoding, so the procedural lamp is
    // drawn instead — and the loop stays alive until the decode lands.
    host.render(1000);
    expect(host.render(1008)).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));

    value = 1;
    drawnAssets.mockClear();
    frameOps(host, main, 1016);
    expect(drawnAssets.mock.calls.map(([id]) => id)).toEqual(['lamp-on']);

    value = 0;
    drawnAssets.mockClear();
    frameOps(host, main, 1032);
    expect(drawnAssets.mock.calls.map(([id]) => id)).toEqual(['lamp-off']);
    host.dispose();
  });

  it('re-decodes artwork when the bytes behind an id change', async () => {
    vi.stubGlobal('Image', FakeImage);
    const main = stubCanvas();
    const host = new GaugeHost({
      canvas: main,
      gauge: lampGauge({}),
      valueProvider: () => 0,
    });
    host.resize(100, 100, 1);
    host.render(1000);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const decoded = FakeImage.instances.length;
    expect(decoded, 'the cache decodes its assets up front').toBeGreaterThan(0);

    // Same ids, new bytes: only comparing ids would keep the old bitmap.
    const reencoded = lampGauge({});
    reencoded.assets = {
      fonts: [],
      images: (reencoded.assets?.images ?? []).map((asset) =>
        asset.id === 'lamp-on' ? { ...asset, data: 'bmV3' } : asset,
      ),
    };
    host.setGauge(reencoded);
    expect(
      FakeImage.instances.length,
      're-encoded art must be decoded again'
    ).toBeGreaterThan(decoded);

    // A style-only edit carries the same artwork: no re-decode churn.
    const before = FakeImage.instances.length;
    const unchanged: GaugeFile = {
      ...reencoded,
      assets: {
        fonts: [],
        images: (reencoded.assets?.images ?? []).map((asset) => ({ ...asset })),
      },
    };
    host.setGauge(unchanged);
    expect(FakeImage.instances.length, 'unchanged art must not re-decode').toBe(before);

    // An in-place re-encode (same array, same id, new bytes) is still a
    // change: the cache compares a snapshot, not the caller's live object.
    const offImage = unchanged.assets?.images?.find((asset) => asset.id === 'lamp-off');
    expect(offImage, 'the fixture gauge has an off image').toBeTruthy();
    if (offImage) offImage.data = 'bmV3LWFnYWlu';
    host.setGauge(unchanged);
    expect(
      FakeImage.instances.length,
      'in-place re-encoded art must be decoded again'
    ).toBeGreaterThan(before);
    host.dispose();
  });

  it('keeps drawing while a decode is pending, then settles', async () => {
    vi.stubGlobal('Image', FakeImage);
    const main = stubCanvas();
    const host = new GaugeHost({
      canvas: main,
      gauge: lampGauge({}),
      valueProvider: () => 0,
    });
    host.resize(100, 100, 1);
    host.render(1000);
    expect(host.render(1008)).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    // Art decoded, lamp off, nothing animating → the loop may idle.
    expect(host.render(1016)).toBe(false);
    host.dispose();
  });

  it('draws the only asset it has, dimmed, for an asymmetric pair', async () => {
    vi.stubGlobal('Image', FakeImage);
    const drawnAssets = vi.spyOn(CanvasSink.prototype, 'drawImageAsset');
    const main = stubCanvas();
    const gauge = lampGauge({ offImage: null });
    const host = new GaugeHost({
      canvas: main,
      gauge,
      valueProvider: () => 0,
    });
    host.resize(100, 100, 1);
    host.render(1000);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const ops = frameOps(host, main, 1016);
    // off state with no off image → the on art at `off_dim`
    const alphas = ops.flatMap((o) =>
      o.op === 'set' && o.args[0] === 'globalAlpha' ? [Number(o.args[1])] : []
    );
    expect(alphas).toEqual([resolveGauge({ gauge }).style.lamp.offDim]);
    expect(drawnAssets.mock.calls.map(([id]) => id)).toEqual(['lamp-on']);
    host.dispose();
  });
});
