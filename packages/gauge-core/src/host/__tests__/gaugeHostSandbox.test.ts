import { describe, it, expect, vi } from 'vitest';
import { GaugeHost, type GaugeCanvasLike } from '../gaugeHost';
import { createRecordingContext, type RecordingContext } from '../../golden/recordingContext';
import type { SandboxRunner } from '../../sandbox/executor';
import type { GaugeFile } from '../../generated/GaugeFile';

function stubCanvas(): GaugeCanvasLike & { rec: RecordingContext } {
  const rec = createRecordingContext();
  return { width: 0, height: 0, getContext: () => rec.ctx, rec };
}

function customGauge(source: string): GaugeFile {
  return {
    schema_version: 2,
    id: '01J8DASHCUSTOM00000000000',
    name: 'Custom',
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
    renderer: { id: 'my-custom', source, api: 'ltgauge-draw/1' },
  };
}

const STATIC_OPS = [
  { op: 'fillStyle', style: '#123456' },
  { op: 'fillRect', x: 0, y: 0, w: 10, h: 10 },
] as never[];
const DYNAMIC_OPS = [
  { op: 'fillStyle', style: '#abcdef' },
  { op: 'fillRect', x: 1, y: 1, w: 4, h: 4 },
] as never[];

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function makeRunner(overrides: Partial<SandboxRunner> = {}) {
  const runner: SandboxRunner = {
    renderStatic: vi.fn(async () => STATIC_OPS),
    renderDynamic: vi.fn(async () => DYNAMIC_OPS),
    dispose: vi.fn(),
    ...overrides,
  };
  return runner;
}

describe('GaugeHost — custom renderers', () => {
  it('runs the sandbox runner, caches static ops, and replays dynamic ops', async () => {
    const main = stubCanvas();
    let staticCanvas: ReturnType<typeof stubCanvas> | null = null;
    const runner = makeRunner();
    const host = new GaugeHost({
      canvas: main,
      gauge: customGauge('function drawStatic(){}function drawDynamic(){}'),
      createSandboxRunner: () => runner,
      createStaticCanvas: () => {
        staticCanvas = stubCanvas();
        return staticCanvas;
      },
      valueProvider: () => 4000,
    });

    host.resize(100, 100, 1);
    expect(host.usesSandbox).toBe(true);

    // First frames: static request goes out.
    host.render(1000);
    await flush();
    host.render(1016);
    await flush();
    host.render(1032);
    await flush();
    host.render(1048);

    expect(runner.renderStatic).toHaveBeenCalled();
    expect(runner.renderDynamic).toHaveBeenCalled();
    // Static ops were replayed into the offscreen bitmap exactly once.
    expect(staticCanvas).not.toBeNull();
    expect(staticCanvas!.rec.ops.some((o) => o.op === 'fillRect')).toBe(true);
    // Dynamic ops replay onto the main canvas (recorded as set fillStyle + fillRect).
    expect(main.rec.ops.some((o) => o.op === 'fillRect')).toBe(true);
    expect(main.rec.ops.some((o) => o.op === 'drawImage')).toBe(true);

    // Further frames reuse the cached static ops (no re-request).
    const staticCalls = (runner.renderStatic as unknown as { mock: { calls: unknown[] } }).mock.calls
      .length;
    host.render(2000);
    await flush();
    host.render(2016);
    expect(
      (runner.renderStatic as unknown as { mock: { calls: unknown[] } }).mock.calls.length,
    ).toBe(staticCalls);
    host.dispose();
  });

  it('falls back to the built-in readout when the sandbox fails', async () => {
    const main = stubCanvas();
    const runner = makeRunner({
      renderStatic: vi.fn(async () => {
        throw new Error('sandbox exploded');
      }),
    });
    const host = new GaugeHost({
      canvas: main,
      gauge: customGauge('function drawDynamic(){}'),
      createSandboxRunner: () => runner,
      createStaticCanvas: () => stubCanvas(),
      valueProvider: () => 1234,
    });
    host.resize(100, 100, 1);

    host.render(1000);
    await flush();
    host.render(1016);
    await flush();
    // After the failure the built-in fallback (digital readout) draws.
    expect(host.sandboxError).toContain('sandbox exploded');
    const opsAfterFailure = main.rec.ops.length;
    host.render(1032);
    expect(main.rec.ops.length).toBeGreaterThan(opsAfterFailure);
    host.dispose();
  });

  it('retries a transient sandbox failure instead of latching forever', async () => {
    const main = stubCanvas();
    let staticCalls = 0;
    const runner = makeRunner({
      renderStatic: vi.fn(async () => {
        staticCalls += 1;
        if (staticCalls === 1) throw new Error('transient race');
        return STATIC_OPS;
      }),
    });
    const host = new GaugeHost({
      canvas: main,
      gauge: customGauge('function drawStatic(){}function drawDynamic(){}'),
      createSandboxRunner: () => runner,
      createStaticCanvas: () => stubCanvas(),
      valueProvider: () => 4000,
    });
    host.resize(100, 100, 1);

    host.render(1000);
    await flush();
    host.render(1016);
    await flush();
    expect(host.sandboxError).toContain('transient race');

    // Past the first backoff the host respawns the runner and redraws.
    host.render(2400);
    await flush();
    host.render(2416);
    await flush();
    host.render(2432);

    expect(host.sandboxError).toBeNull();
    expect(staticCalls).toBeGreaterThanOrEqual(2);
    host.dispose();
  });

  it('reports sandbox state and disposes the runner', async () => {
    const main = stubCanvas();
    const runner = makeRunner();
    const host = new GaugeHost({
      canvas: main,
      gauge: customGauge('function drawDynamic(){}'),
      createSandboxRunner: () => runner,
      createStaticCanvas: () => stubCanvas(),
      valueProvider: () => 0,
    });
    host.resize(100, 100, 1);
    host.render(1000);
    await flush();
    host.dispose();
    expect(runner.dispose).toHaveBeenCalled();
  });

  it('keeps built-in gauges in-process (no sandbox runner)', () => {
    const main = stubCanvas();
    const factory = vi.fn();
    const host = new GaugeHost({
      canvas: main,
      gauge: {
        schema_version: 2,
        id: '01J8DASHRPM000000000000000',
        name: 'RPM',
        data: {
          channel: 'rpm',
          range: { min: 0, max: 8000 },
        },
        renderer: { id: 'analog-dial' },
      },
      createSandboxRunner: factory,
      createStaticCanvas: () => stubCanvas(),
    });
    host.resize(100, 100, 1);
    host.render(1000);
    expect(factory).not.toHaveBeenCalled();
    expect(host.usesSandbox).toBe(false);
  });
});
