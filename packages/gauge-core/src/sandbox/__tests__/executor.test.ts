import { describe, it, expect } from 'vitest';
import { SandboxedRenderer, type SandboxWorker } from '../executor';
import type { SandboxRenderRequest } from '../protocol';

type Handler = (message: SandboxRenderRequest | { kind: 'init' }, worker: FakeWorker) => void;

class FakeWorker implements SandboxWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  sent: unknown[] = [];
  terminated = false;
  private readonly handler: Handler;

  constructor(handler: Handler) {
    this.handler = handler;
  }

  postMessage(message: unknown): void {
    this.sent.push(message);
    queueMicrotask(() => {
      if (this.terminated) return;
      this.handler(message as SandboxRenderRequest | { kind: 'init' }, this);
    });
  }

  terminate(): void {
    this.terminated = true;
  }

  reply(data: unknown): void {
    this.onmessage?.({ data });
  }
}

const FRAME = {
  width: 100,
  height: 100,
  style: {} as never,
  data: {} as never,
  name: 'Test',
  values: { needle: 0, value: 0, bar: 0, zone: 0 },
  peakValue: null,
  history: [],
};

/** A worker that completes init and answers renders with one op. */
function healthyWorker(): FakeWorker {
  return new FakeWorker((message, worker) => {
    if (message.kind === 'init') {
      worker.reply({ kind: 'init', ok: true });
      return;
    }
    const request = message as SandboxRenderRequest;
    worker.reply({
      kind: 'rendered',
      frameId: request.frameId,
      ops: [{ op: 'fillRect', x: 0, y: 0, w: 1, h: 1 }],
      elapsedMs: 0,
    });
  });
}

describe('SandboxedRenderer', () => {
  it('completes the init handshake and resolves render ops', async () => {
    const runner = new SandboxedRenderer({
      source: 'function drawDynamic() {}',
      api: 'ltgauge-draw/1',
      createWorker: healthyWorker,
      timeoutMs: 50,
    });
    const ops = await runner.renderDynamic(FRAME);
    expect(ops).toHaveLength(1);
    expect(ops[0]).toEqual({ op: 'fillRect', x: 0, y: 0, w: 1, h: 1 });
    runner.dispose();
  });

  it('rejects when initialisation fails', async () => {
    const runner = new SandboxedRenderer({
      source: 'bad',
      api: 'ltgauge-draw/1',
      timeoutMs: 50,
      createWorker: () =>
        new FakeWorker((message, worker) => {
          if (message.kind === 'init') {
            worker.reply({ kind: 'init', ok: false, error: { message: 'boom' } });
          }
        }),
    });
    await expect(runner.renderDynamic(FRAME)).rejects.toThrow(/boom/);
    runner.dispose();
  });

  it('surfaces render errors', async () => {
    const runner = new SandboxedRenderer({
      source: 'x',
      api: 'ltgauge-draw/1',
      timeoutMs: 50,
      createWorker: () =>
        new FakeWorker((message, worker) => {
          if (message.kind === 'init') {
            worker.reply({ kind: 'init', ok: true });
            return;
          }
          const request = message as SandboxRenderRequest;
          worker.reply({
            kind: 'rendered',
            frameId: request.frameId,
            ops: [],
            elapsedMs: 0,
            error: { message: 'threw at draw' },
          });
        }),
    });
    await expect(runner.renderDynamic(FRAME)).rejects.toThrow(/threw at draw/);
    runner.dispose();
  });

  it('times out, terminates the worker, and respawns on the next frame', async () => {
    let created = 0;
    const runner = new SandboxedRenderer({
      source: 'x',
      api: 'ltgauge-draw/1',
      timeoutMs: 10,
      createWorker: () => {
        created += 1;
        const worker: FakeWorker = new FakeWorker((message, w) => {
          if (message.kind === 'init') {
            (w as FakeWorker).reply({ kind: 'init', ok: true });
            return;
          }
          // Never answer renders → timeout.
        });
        return worker;
      },
    });

    await expect(runner.renderDynamic(FRAME)).rejects.toThrow(/budget/);
    expect(runner.degraded).toBe(false); // one overrun only
    // Next frame respawns a fresh worker and can still fail/try again.
    await expect(runner.renderDynamic(FRAME)).rejects.toThrow(/budget/);
    expect(created).toBeGreaterThanOrEqual(2);
    runner.dispose();
  });

  it('reports degraded after repeated overruns', async () => {
    const runner = new SandboxedRenderer({
      source: 'x',
      api: 'ltgauge-draw/1',
      timeoutMs: 5,
      createWorker: () =>
        new FakeWorker((message, worker) => {
          if (message.kind === 'init') (worker as FakeWorker).reply({ kind: 'init', ok: true });
        }),
    });
    for (let i = 0; i < 3; i++) {
      await expect(runner.renderDynamic(FRAME)).rejects.toThrow(/budget/);
    }
    expect(runner.degraded).toBe(true);
    runner.dispose();
  });

  it('rejects a second frame while one is in flight', async () => {
    const runner = new SandboxedRenderer({
      source: 'x',
      api: 'ltgauge-draw/1',
      timeoutMs: 50,
      createWorker: () =>
        new FakeWorker((message, worker) => {
          if (message.kind === 'init') (worker as FakeWorker).reply({ kind: 'init', ok: true });
          // Renders hang (no response) so the first stays pending.
        }),
    });
    const first = runner.renderDynamic(FRAME);
    await expect(runner.renderDynamic(FRAME)).rejects.toThrow(/in flight/);
    runner.dispose();
    await expect(first).rejects.toThrow(/disposed/);
  });

  it('rejects after dispose', async () => {
    const runner = new SandboxedRenderer({
      source: 'x',
      api: 'ltgauge-draw/1',
      timeoutMs: 50,
      createWorker: healthyWorker,
    });
    await runner.renderDynamic(FRAME);
    runner.dispose();
    await expect(runner.renderDynamic(FRAME)).rejects.toThrow(/disposed/);
  });
});
