/**
 * Sandboxed painter worker.
 *
 * Runs user/AI-authored renderer source in a dedicated Worker. The source
 * has already passed `validatePainterSource` on the main thread; this
 * module is the runtime half of the defence:
 *
 *  - dangerous globals are stripped before any user code runs;
 *  - user code is compiled into two functions (`drawStatic`/`drawDynamic`)
 *    and only ever sees the frame + a recording sink;
 *  - the emitted op stream is capped before it crosses back;
 *  - the main thread races every render against a timeout and terminates
 *    the worker on overrun.
 *
 * Op budgets/timeouts that depend on wall-clock are enforced by the
 * executor; this worker enforces the op-count cap and reports errors.
 */

/// <reference lib="webworker" />

import { RecordingSink } from '../draw/record';
import { MAX_OPS_PER_FRAME } from './limits';
import type {
  SandboxError,
  SandboxInitResponse,
  SandboxRenderRequest,
  SandboxRenderResponse,
  SandboxRequest,
} from './protocol';

type PainterFn = (ctx: Record<string, unknown>) => void;

interface PainterFns {
  drawStatic?: PainterFn;
  drawDynamic?: PainterFn;
}

// Capture the real postMessage, then strip every dangerous global so user
// code cannot reach the network, storage, or the messaging channel.
const send = self.postMessage.bind(self);
const scope = self as unknown as Record<string, unknown>;
const STRIP = [
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
  'importScripts',
  'Worker',
  'SharedWorker',
  'indexedDB',
  'caches',
  'localStorage',
  'sessionStorage',
  'navigator',
  'postMessage',
  'close',
  'Image',
  'createImageBitmap',
  'OffscreenCanvas',
  'Blob',
  'URL',
];
for (const name of STRIP) {
  try {
    scope[name] = undefined;
  } catch {
    // Some properties are non-writable in certain engines; the validator
    // already rejects references to them, so this is belt-and-braces.
  }
}

let painters: PainterFns | null = null;

function errorFrom(e: unknown): SandboxError {
  if (e && typeof e === 'object' && 'message' in e) {
    const err = e as { message: string; stack?: string; lineNumber?: number; columnNumber?: number };
    return {
      message: err.message,
      line: typeof err.lineNumber === 'number' ? err.lineNumber : undefined,
      column: typeof err.columnNumber === 'number' ? err.columnNumber : undefined,
    };
  }
  return { message: String(e) };
}

/** Compile the source into the two painter entry points. */
function compile(source: string): PainterFns {
  // Trusted wrapper: `new Function` is used here (not by user code) so the
  // painter's top-level declarations return to the host as values.
  const factory = new Function(
    `${source}
;return {
  drawStatic: typeof drawStatic === 'function' ? drawStatic : undefined,
  drawDynamic: typeof drawDynamic === 'function' ? drawDynamic : undefined,
};`,
  ) as () => PainterFns;

  const fns = factory();
  if (!fns.drawStatic && !fns.drawDynamic) {
    throw new Error(
      'renderer defines neither drawStatic(ctx) nor drawDynamic(ctx) — at least one is required',
    );
  }
  return fns;
}

self.onmessage = (event: MessageEvent<SandboxRequest>) => {
  const msg = event.data;

  if (msg.kind === 'init') {
    const response: SandboxInitResponse = { kind: 'init', ok: false };
    try {
      painters = compile(msg.source);
      response.ok = true;
    } catch (e) {
      response.error = errorFrom(e);
    }
    send(response);
    return;
  }

  const started = performance.now();
  const request = msg as SandboxRenderRequest;
  const response: SandboxRenderResponse = {
    kind: 'rendered',
    frameId: request.frameId,
    ops: [],
    elapsedMs: 0,
  };

  if (!painters) {
    response.error = { message: 'renderer is not initialised' };
    send(response);
    return;
  }

  const fn = request.phase === 'static' ? painters.drawStatic : painters.drawDynamic;
  if (!fn) {
    // A renderer may legitimately implement only one phase.
    response.elapsedMs = performance.now() - started;
    send(response);
    return;
  }

  const sink = new RecordingSink();
  try {
    fn({
      width: request.width,
      height: request.height,
      style: request.style,
      data: request.data,
      name: request.name,
      values: request.values,
      peakValue: request.peakValue,
      history: request.history,
      zone: request.zone,
      spikeActive: request.spikeActive,
      lamp: request.lamp,
      assets: request.assets,
      sink,
    });
    const ops = sink.getOps();
    if (ops.length > MAX_OPS_PER_FRAME) {
      response.error = {
        message: `frame exceeded the ${MAX_OPS_PER_FRAME} op budget (${ops.length} ops)`,
      };
    } else {
      response.ops = ops;
    }
  } catch (e) {
    response.error = errorFrom(e);
  }
  response.elapsedMs = performance.now() - started;
  send(response);
};
