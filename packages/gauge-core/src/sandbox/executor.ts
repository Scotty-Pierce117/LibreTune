/**
 * `SandboxedRenderer` — main-thread owner of one custom renderer worker.
 *
 * Responsibilities:
 *  - lazily spawn the worker and complete the init handshake;
 *  - serialize frames (one in flight) and resolve them to op streams;
 *  - race every frame against a wall-clock timeout; on overrun terminate
 *    the worker and respawn on the next frame;
 *  - count consecutive overruns so the host can degrade to the built-in
 *    fallback instead of freezing the dashboard forever.
 *
 * Worker construction is injectable for tests (no Worker in Node).
 */

import type { DrawOp } from '../draw/record';
import { MAX_CONSECUTIVE_OVERRUNS, RENDER_TIMEOUT_MS } from './limits';
import type {
  SandboxFrame,
  SandboxInitResponse,
  SandboxRenderResponse,
  SandboxRequest,
} from './protocol';

/** Minimal Worker surface used by the executor (injectable in tests). */
export interface SandboxWorker {
  postMessage(message: unknown): void;
  terminate(): void;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror?: ((event: unknown) => void) | null;
}

export interface SandboxRunner {
  renderStatic(frame: SandboxFrame): Promise<DrawOp[]>;
  renderDynamic(frame: SandboxFrame): Promise<DrawOp[]>;
  dispose(): void;
}

export interface SandboxedRendererOptions {
  source: string;
  api: string;
  /** Per-frame wall-clock budget. Default `RENDER_TIMEOUT_MS`. */
  timeoutMs?: number;
  /** Worker factory; defaults to a bundled module worker. */
  createWorker?: () => SandboxWorker;
}

function defaultWorkerFactory(): SandboxWorker {
  if (typeof Worker === 'undefined') {
    throw new Error('Web Workers are unavailable in this environment');
  }
  // Vite bundles this worker (and its imports) as a same-origin asset.
  return new Worker(new URL('./painterWorker.ts', import.meta.url), {
    type: 'module',
  }) as unknown as SandboxWorker;
}

export class SandboxedRenderer implements SandboxRunner {
  private readonly source: string;
  private readonly api: string;
  private readonly timeoutMs: number;
  private readonly createWorker: () => SandboxWorker;

  private worker: SandboxWorker | null = null;
  private initPromise: Promise<void> | null = null;
  private initSettle: ((ok: boolean, reason?: unknown) => void) | null = null;
  private frameSeq = 0;
  private pending: {
    frameId: number;
    resolve: (ops: DrawOp[]) => void;
    reject: (reason: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  } | null = null;
  /**
   * Serialization chain. The protocol allows one frame in flight, and the
   * host can legitimately ask for a static and a dynamic frame in the same
   * tick (e.g. right after a resize invalidates the static layer). Queueing
   * those is correct; rejecting the second one used to fail the renderer
   * outright and fall back to the built-in readout for the rest of the
   * session.
   */
  private tail: Promise<void> = Promise.resolve();
  private disposed = false;
  private consecutiveOverruns = 0;

  constructor(opts: SandboxedRendererOptions) {
    this.source = opts.source;
    this.api = opts.api;
    this.timeoutMs = opts.timeoutMs ?? RENDER_TIMEOUT_MS;
    this.createWorker = opts.createWorker ?? defaultWorkerFactory;
  }

  /** True once the runner has overrun the budget repeatedly. */
  get degraded(): boolean {
    return this.consecutiveOverruns >= MAX_CONSECUTIVE_OVERRUNS;
  }

  renderStatic(frame: SandboxFrame): Promise<DrawOp[]> {
    return this.request(frame, 'static');
  }

  renderDynamic(frame: SandboxFrame): Promise<DrawOp[]> {
    return this.request(frame, 'dynamic');
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.failPending(new Error('renderer disposed'));
    this.killWorker();
  }

  // --- internals ----------------------------------------------------------

  private request(frame: SandboxFrame, phase: 'static' | 'dynamic'): Promise<DrawOp[]> {
    if (this.disposed) return Promise.reject(new Error('renderer disposed'));
    const run = this.tail.then(() => this.execute(frame, phase));
    // Keep the chain alive after a rejection: a failed frame must not poison
    // every later frame.
    this.tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async execute(frame: SandboxFrame, phase: 'static' | 'dynamic'): Promise<DrawOp[]> {
    if (this.disposed) throw new Error('renderer disposed');
    await this.ensureReady();
    if (this.disposed) throw new Error('renderer disposed');

    return new Promise<DrawOp[]>((resolve, reject) => {
      if (this.pending) {
        // Unreachable while the chain holds; kept as a loud invariant rather
        // than a silent lost frame.
        reject(new Error('a frame is already in flight'));
        return;
      }
      // Static layers are drawn once and may be much heavier than a frame
      // (a full dial face); dynamic frames keep the strict budget.
      const budget = phase === 'static' ? this.timeoutMs * 4 : this.timeoutMs;
      const frameId = ++this.frameSeq;
      const timer = setTimeout(() => {
        this.pending = null;
        this.consecutiveOverruns += 1;
        this.killWorker();
        reject(new Error(`renderer exceeded its ${budget} ms frame budget`));
      }, budget);

      this.pending = {
        frameId,
        resolve: (ops) => {
          clearTimeout(timer);
          this.consecutiveOverruns = 0;
          resolve(ops);
        },
        reject: (reason) => {
          clearTimeout(timer);
          reject(reason);
        },
        timer,
      };

      const message: SandboxRequest = { kind: 'render', frameId, phase, ...frame };
      this.worker?.postMessage(message);
    });
  }

  private ensureReady(): Promise<void> {
    if (this.initPromise) return this.initPromise;

    this.worker = this.createWorker();
    this.worker.onmessage = (event) => this.handleMessage(event.data);
    this.worker.onerror = (event) => {
      this.failPending(new Error(describeWorkerError(event)));
      this.killWorker();
    };

    this.initPromise = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error('renderer initialisation timed out'));
        this.killWorker();
      }, this.timeoutMs * 4);
      this.initSettle = (ok, reason) => {
        clearTimeout(timer);
        this.initSettle = null;
        if (ok) resolve();
        else reject(reason);
      };
    });

    this.worker.postMessage({
      kind: 'init',
      source: this.source,
      api: this.api,
    } satisfies SandboxRequest);

    return this.initPromise;
  }

  private handleMessage(data: unknown): void {
    if (!data || typeof data !== 'object') return;
    const kind = (data as { kind?: string }).kind;

    if (kind === 'init') {
      const response = data as SandboxInitResponse;
      if (response.ok) {
        this.initSettle?.(true);
      } else {
        this.initSettle?.(
          false,
          new Error(response.error?.message ?? 'renderer failed to initialise'),
        );
        this.killWorker();
      }
      return;
    }

    if (kind === 'rendered') {
      const response = data as SandboxRenderResponse;
      const pending = this.pending;
      if (!pending || pending.frameId !== response.frameId) return;
      this.pending = null;
      if (response.error) {
        pending.reject(new Error(response.error.message));
      } else {
        pending.resolve(response.ops);
      }
    }
  }

  private failPending(reason: Error): void {
    const pending = this.pending;
    this.pending = null;
    pending?.reject(reason);
    this.initSettle?.(false, reason);
  }

  private killWorker(): void {
    if (this.worker) {
      try {
        this.worker.terminate();
      } catch {
        // Already terminated.
      }
    }
    this.worker = null;
    this.initPromise = null;
    this.initSettle = null;
  }
}

function describeWorkerError(event: unknown): string {
  if (event && typeof event === 'object') {
    const e = event as { message?: string };
    if (e.message) return e.message;
  }
  return 'worker error';
}
