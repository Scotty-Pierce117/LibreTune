/**
 * `createRecordingContext` — a Proxy-based stand-in for
 * `CanvasRenderingContext2D` that records every method call and property
 * assignment into a JSON-safe op list.
 *
 * Phase 0 bridge tool. The current painters draw straight onto the canvas
 * 2D API (the Phase-3 rewrite moves them onto `DrawSink`), so to capture
 * golden snapshots of what they draw *today* we wrap a recording proxy in
 * front of them. The op stream is pure data:
 *
 *   - deterministic across platforms (no rasterization, no fonts, no
 *     device pixel ratios — just the arithmetic the painters emit), which
 *     makes it a better CI regression signal than PNG goldens;
 *   - diffable in code review when a painter's drawing changes.
 *
 * `measureText` returns a deterministic synthetic width (`chars × 7px`)
 * so downstream layout decisions stay reproducible. Gradients are
 * recorded at creation with implicit sequence ids; `addColorStop` ops
 * reference them by id, and a gradient assigned to a style is serialized
 * as `{ $grad: id }`.
 */

/** One recorded canvas call or property set. JSON-safe. */
export interface RecordedCtxOp {
  op: string;
  args: unknown[];
}

export interface RecordingContext {
  /** The recording proxy — pass this to a painter as its `ctx`. */
  ctx: CanvasRenderingContext2D;
  /** Every recorded call, in order. */
  ops: RecordedCtxOp[];
}

/** Deterministic per-character width returned by the measureText stub. */
const MEASURE_CHAR_PX = 7;

function serializeValue(v: unknown): unknown {
  if (v === null || v === undefined) return null;
  const t = typeof v;
  if (t === 'number' || t === 'boolean' || t === 'string') return v;
  if (t === 'function') return '«fn»';
  if (Array.isArray(v)) return v.map(serializeValue);
  if (t === 'object') {
    const gradRef = (v as { __ltGradRef?: number }).__ltGradRef;
    if (gradRef !== undefined) return { $grad: gradRef };
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      out[k] = serializeValue(val);
    }
    return out;
  }
  return `«${t}»`;
}

export function createRecordingContext(): RecordingContext {
  const ops: RecordedCtxOp[] = [];
  let gradientSeq = 0;

  const record = (op: string, args: unknown[]): void => {
    ops.push({ op, args: args.map(serializeValue) });
  };

  const makeGradientStub = (kind: 'Linear' | 'Radial', coords: number[]) => {
    const id = ++gradientSeq;
    record(`create${kind}Gradient`, coords);
    return {
      __ltGradRef: id,
      addColorStop: (offset: number, color: string) => {
        record('addColorStop', [id, offset, color]);
      },
    };
  };

  const target: Record<string, unknown> = {};

  const proxy = new Proxy(target, {
    get(_t, prop: string | symbol, _recv) {
      if (typeof prop !== 'string') return undefined;
      switch (prop) {
        case 'createLinearGradient':
          return (x0: number, y0: number, x1: number, y1: number) =>
            makeGradientStub('Linear', [x0, y0, x1, y1]);
        case 'createRadialGradient':
          return (x0: number, y0: number, r0: number, x1: number, y1: number, r1: number) =>
            makeGradientStub('Radial', [x0, y0, r0, x1, y1, r1]);
        case 'measureText':
          return (text: string) => {
            record('measureText', [text]);
            return { width: text.length * MEASURE_CHAR_PX };
          };
        default:
          // Every other method is recorded generically and returns nothing.
          return (...args: unknown[]) => {
            record(prop, args);
            return undefined;
          };
      }
    },
    set(_t, prop: string | symbol, value: unknown) {
      if (typeof prop === 'string') {
        record('set', [prop, value]);
      }
      return true;
    },
  });

  return { ctx: proxy as unknown as CanvasRenderingContext2D, ops };
}
