import { describe, it, expect, vi, afterEach } from 'vitest';
import { GaugeHost, type GaugeCanvasLike } from '../gaugeHost';
import { createRecordingContext, type RecordingContext } from '../../golden/recordingContext';
import type { GaugeFile } from '../../generated/GaugeFile';

function stubCanvas(): GaugeCanvasLike & { rec: RecordingContext } {
  const rec = createRecordingContext();
  return { width: 0, height: 0, getContext: () => rec.ctx, rec };
}

/** Minimal HTMLImageElement stand-in: completes on src assignment. */
class FakeImage {
  onload: (() => void) | null = null;
  complete = true;
  naturalWidth = 1024;
  naturalHeight = 1024;
  set src(_value: string) {
    queueMicrotask(() => this.onload?.());
  }
}

function gaugeWithFace(): GaugeFile {
  return {
    schema_version: 2,
    id: '01J8DASHFACE00000000000000',
    name: 'Face',
    data: {
      channel: 'rpm',
      fallbacks: [],
      units: 'rpm',
      range: { min: 0, max: 8000 },
      warn: null,
      crit: null,
      low_warn: null,
      low_crit: null,
      digits: 0,
      peak_hold: null,
      enabled_condition: null,
    },
    renderer: { id: 'analog-dial' },
    style: { face: { image: 'face' } },
    assets: {
      fonts: [],
      images: [{ id: 'face', kind: 'svg', data: 'PHN2Zy8+' }],
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GaugeHost — face artwork', () => {
  it('draws the face image into the centred square before the renderer', async () => {
    vi.stubGlobal('Image', FakeImage);
    const main = stubCanvas();
    const host = new GaugeHost({
      canvas: main,
      gauge: gaugeWithFace(),
      valueProvider: () => 4000,
    });
    host.resize(200, 100, 1);
    host.render(1000);
    await new Promise((resolve) => setTimeout(resolve, 0));

    main.rec.ops.length = 0;
    host.render(1016);

    const draw = main.rec.ops.find((o) => o.op === 'drawImage');
    expect(draw).toBeDefined();
    // square side = min(200, 100) = 100, centred horizontally.
    expect(draw!.args.slice(1)).toEqual([50, 0, 100, 100]);
    host.dispose();
  });

  it('draws nothing when the gauge has no face image', () => {
    const main = stubCanvas();
    const gauge = gaugeWithFace();
    delete gauge.assets;
    gauge.style = {};
    const host = new GaugeHost({ canvas: main, gauge, valueProvider: () => 4000 });
    host.resize(200, 100, 1);
    host.render(1000);
    expect(main.rec.ops.some((o) => o.op === 'drawImage')).toBe(false);
    host.dispose();
  });

  it('ignores a face image id that is not in the gauge assets', () => {
    const main = stubCanvas();
    const gauge = gaugeWithFace();
    gauge.assets = { fonts: [], images: [] };
    const host = new GaugeHost({ canvas: main, gauge, valueProvider: () => 4000 });
    host.resize(200, 100, 1);
    host.render(1000);
    expect(main.rec.ops.some((o) => o.op === 'drawImage')).toBe(false);
    host.dispose();
  });
});
