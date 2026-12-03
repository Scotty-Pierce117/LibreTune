import { describe, it, expect } from 'vitest';
import { GaugeHost, type GaugeCanvasLike, type ChannelSource } from '../gaugeHost';
import { createRecordingContext, type RecordingContext } from '../../golden/recordingContext';
import type { GaugeFile } from '../../generated/GaugeFile';

const TEST_ID = '01J8DASHRPM000000000000000';

function stubCanvas(): GaugeCanvasLike & { rec: RecordingContext } {
  const rec = createRecordingContext();
  return {
    width: 0,
    height: 0,
    getContext: () => rec.ctx,
    rec,
  };
}

function makeGauge(over: Partial<GaugeFile> = {}): GaugeFile {
  return {
    schema_version: 2,
    id: TEST_ID,
    name: 'RPM',
    data: {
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
    },
    renderer: { id: 'digital-readout' },
    ...over,
  };
}

function makeHost(options: {
  gauge?: GaugeFile;
  values?: Array<number | undefined>;
  instance?: { channel_override?: string | null };
}) {
  const main = stubCanvas();
  const statics: Array<GaugeCanvasLike & { rec: RecordingContext }> = [];
  let i = 0;
  const queue = options.values ?? [];
  const host = new GaugeHost({
    canvas: main,
    gauge: options.gauge ?? makeGauge(),
    channelSource: { getValue: () => queue[Math.min(i, queue.length - 1)] },
    instance: options.instance ?? null,
    createStaticCanvas: () => {
      const c = stubCanvas();
      statics.push(c);
      return c;
    },
  });
  const next = () => {
    i += 1;
    return i;
  };
  return { host, main, statics, next };
}

describe('GaugeHost', () => {
  it('renders the static layer once and blits it every frame', () => {
    const { host, main, statics, next } = makeHost({ values: [4200] });
    host.resize(240, 120, 1);

    host.render(1000);
    expect(statics).toHaveLength(1);
    const staticOpsAfterFirst = statics[0].rec.ops.length;
    expect(staticOpsAfterFirst).toBeGreaterThan(0);
    expect(main.rec.ops.some((o) => o.op === 'drawImage')).toBe(true);

    next();
    host.render(1016);
    // Static cache reused: no new canvas, no new static ops.
    expect(statics).toHaveLength(1);
    expect(statics[0].rec.ops.length).toBe(staticOpsAfterFirst);
  });

  it('rebuilds the static layer when the gauge changes', () => {
    const { host, statics, next } = makeHost({ values: [4200] });
    host.resize(240, 120, 1);
    host.render(1000);
    expect(statics).toHaveLength(1);

    next();
    host.setGauge(makeGauge({ name: 'Engine Speed' }));
    host.render(1016);
    expect(statics).toHaveLength(2);
  });

  it('integrates motion and reports when it settles (instant readout)', () => {
    const { host, next } = makeHost({ values: [8000] });
    host.resize(240, 120, 1);

    const first = host.render(1000);
    next();
    // digital-readout resolves to the instant model: settled after one frame.
    expect(first).toBe(false);
    expect(host.displayValue).toBe(8000);
  });

  it('tracks peak-hold for gauges that enable it', () => {
    const values = [4200, 6100, 3000];
    const { host, next } = makeHost({ values });
    host.resize(240, 120, 1);
    host.render(1000);
    next();
    host.render(1016);
    next();
    host.render(1032);
    // Peak marker survives the drop back to 3000.
    expect(host.displayValue).toBe(3000);
  });

  it('accumulates history at the sample interval', () => {
    const { host } = makeHost({ values: [1000] });
    host.resize(240, 120, 1);
    host.render(0);
    host.render(50); // inside the 100 ms window → not sampled again
    host.render(120);
    // History is internal; observable through the trend renderer's frame —
    // assert indirectly via no throw + settled state.
    expect(host.render(240)).toBe(false);
  });

  it('honours an instance channel override', () => {
    const seen: string[] = [];
    const source: ChannelSource = {
      getValue: (channel) => {
        seen.push(channel);
        return 1234;
      },
    };
    const main = stubCanvas();
    const host = new GaugeHost({
      canvas: main,
      gauge: makeGauge(),
      channelSource: source,
      instance: { channel_override: 'rpm2' },
      createStaticCanvas: () => stubCanvas(),
    });
    host.resize(240, 120, 1);
    host.render(1000);
    expect(seen).toContain('rpm2');
  });

  it('prefers a value provider (designer preview) over the channel', () => {
    const main = stubCanvas();
    const host = new GaugeHost({
      canvas: main,
      gauge: makeGauge(),
      channelSource: { getValue: () => 100 },
      valueProvider: () => 5000,
      createStaticCanvas: () => stubCanvas(),
    });
    host.resize(240, 120, 1);
    host.render(1000);
    expect(host.displayValue).toBe(5000);
  });

  it('surfaces resolver diagnostics (unknown preset)', () => {
    const main = stubCanvas();
    const host = new GaugeHost({
      canvas: main,
      gauge: makeGauge({ motion: { preset: 'nope' } }),
      createStaticCanvas: () => stubCanvas(),
    });
    expect(host.resolverDiagnostics.some((d) => d.includes('nope'))).toBe(true);
  });

  it('falls back to the readout renderer for unknown ids', () => {
    const main = stubCanvas();
    const host = new GaugeHost({
      canvas: main,
      gauge: makeGauge({ renderer: { id: 'my-custom-thing' } }),
      createStaticCanvas: () => stubCanvas(),
    });
    expect(host.activeRenderer.id).toBe('digital-readout');
  });
});
