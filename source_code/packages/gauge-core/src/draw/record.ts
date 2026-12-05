/**
 * `RecordingSink` — the recording backend of `DrawSink`, plus the op stream
 * it produces and the replay function that feeds any other sink.
 *
 * Phase 0 uses the op stream for golden snapshots of the current painters
 * (deterministic, pure data — no rasterizer needed in CI). Later phases use
 * it as the wire format between the sandbox worker (where AI-authored
 * renderers run) and the main thread, where `replayDrawOps` feeds a
 * `CanvasSink`; an `SvgSink` will consume the same stream for vector
 * export.
 *
 * Gradients are recorded as complete ops with inline stops at creation
 * time; the token handed to the renderer (`{ __ltGradientId }`) is resolved
 * during replay. Text specs are recorded verbatim — including their
 * `maxWidth`/`fit` constraints, which the replaying sink resolves.
 */

import type { ColorStop, DrawSink, Gradient, PaintStyle, ShadowSpec, TextSpec } from './sink';

/** One recorded drawing call. JSON-safe and transferable. */
export type DrawOp =
  | { op: 'save' }
  | { op: 'restore' }
  | { op: 'translate'; x: number; y: number }
  | { op: 'rotate'; rad: number }
  | { op: 'scale'; x: number; y: number }
  | { op: 'setTransform'; a: number; b: number; c: number; d: number; e: number; f: number }
  | { op: 'clip'; rule?: CanvasFillRule }
  | { op: 'beginPath' }
  | { op: 'closePath' }
  | { op: 'moveTo'; x: number; y: number }
  | { op: 'lineTo'; x: number; y: number }
  | {
      op: 'arc';
      cx: number;
      cy: number;
      r: number;
      start: number;
      end: number;
      ccw?: boolean;
    }
  | {
      op: 'ellipse';
      cx: number;
      cy: number;
      rx: number;
      ry: number;
      rotation: number;
      start: number;
      end: number;
      ccw?: boolean;
    }
  | { op: 'quadraticCurveTo'; cpx: number; cpy: number; x: number; y: number }
  | {
      op: 'bezierCurveTo';
      cp1x: number;
      cp1y: number;
      cp2x: number;
      cp2y: number;
      x: number;
      y: number;
    }
  | { op: 'rect'; x: number; y: number; w: number; h: number }
  | { op: 'roundRect'; x: number; y: number; w: number; h: number; r: number }
  | { op: 'fill'; rule?: CanvasFillRule }
  | { op: 'stroke' }
  | { op: 'fillRect'; x: number; y: number; w: number; h: number }
  | { op: 'clearRect'; x: number; y: number; w: number; h: number }
  | { op: 'fillStyle'; style: PaintStyle }
  | { op: 'strokeStyle'; style: PaintStyle }
  | { op: 'lineWidth'; w: number }
  | { op: 'lineCap'; cap: CanvasLineCap }
  | { op: 'lineJoin'; join: CanvasLineJoin }
  | { op: 'lineDash'; dashes: number[]; offset?: number }
  | { op: 'alpha'; a: number }
  | { op: 'shadow'; spec: ShadowSpec | null }
  | { op: 'fillText'; spec: TextSpec }
  | { op: 'strokeText'; spec: TextSpec; width: number }
  | { op: 'drawImage'; dx: number; dy: number; dw?: number; dh?: number }
  | { op: 'drawImageAsset'; id: string; dx: number; dy: number; dw?: number; dh?: number }
  | {
      op: 'drawImageAssetRect';
      id: string;
      sx: number;
      sy: number;
      sw: number;
      sh: number;
      dx: number;
      dy: number;
      dw: number;
      dh: number;
    }
  | {
      op: 'linearGradient';
      id: number;
      x0: number;
      y0: number;
      x1: number;
      y1: number;
      stops: ColorStop[];
    }
  | {
      op: 'radialGradient';
      id: number;
      x0: number;
      y0: number;
      r0: number;
      x1: number;
      y1: number;
      r1: number;
      stops: ColorStop[];
    };

function isGradientToken(v: PaintStyle): v is { __ltGradientId: number } {
  return typeof v === 'object' && v !== null && '__ltGradientId' in v;
}

export class RecordingSink implements DrawSink {
  private readonly ops: DrawOp[] = [];
  private nextGradientId = 1;

  /** The recorded call stream, oldest first. */
  getOps(): DrawOp[] {
    return this.ops;
  }

  // --- transform & clip state ---
  save(): void {
    this.ops.push({ op: 'save' });
  }
  restore(): void {
    this.ops.push({ op: 'restore' });
  }
  translate(x: number, y: number): void {
    this.ops.push({ op: 'translate', x, y });
  }
  rotate(rad: number): void {
    this.ops.push({ op: 'rotate', rad });
  }
  scale(x: number, y: number): void {
    this.ops.push({ op: 'scale', x, y });
  }
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void {
    this.ops.push({ op: 'setTransform', a, b, c, d, e, f });
  }
  clip(rule?: CanvasFillRule): void {
    this.ops.push({ op: 'clip', rule });
  }

  // --- path construction ---
  beginPath(): void {
    this.ops.push({ op: 'beginPath' });
  }
  closePath(): void {
    this.ops.push({ op: 'closePath' });
  }
  moveTo(x: number, y: number): void {
    this.ops.push({ op: 'moveTo', x, y });
  }
  lineTo(x: number, y: number): void {
    this.ops.push({ op: 'lineTo', x, y });
  }
  arc(cx: number, cy: number, r: number, start: number, end: number, ccw?: boolean): void {
    this.ops.push({ op: 'arc', cx, cy, r, start, end, ccw });
  }
  ellipse(
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    rotation: number,
    start: number,
    end: number,
    ccw?: boolean,
  ): void {
    this.ops.push({ op: 'ellipse', cx, cy, rx, ry, rotation, start, end, ccw });
  }
  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void {
    this.ops.push({ op: 'quadraticCurveTo', cpx, cpy, x, y });
  }
  bezierCurveTo(cp1x: number, cp1y: number, cp2x: number, cp2y: number, x: number, y: number): void {
    this.ops.push({ op: 'bezierCurveTo', cp1x, cp1y, cp2x, cp2y, x, y });
  }
  rect(x: number, y: number, w: number, h: number): void {
    this.ops.push({ op: 'rect', x, y, w, h });
  }
  roundRect(x: number, y: number, w: number, h: number, r: number): void {
    this.ops.push({ op: 'roundRect', x, y, w, h, r });
  }

  // --- paint ---
  fill(rule?: CanvasFillRule): void {
    this.ops.push({ op: 'fill', rule });
  }
  stroke(): void {
    this.ops.push({ op: 'stroke' });
  }
  fillRect(x: number, y: number, w: number, h: number): void {
    this.ops.push({ op: 'fillRect', x, y, w, h });
  }
  clearRect(x: number, y: number, w: number, h: number): void {
    this.ops.push({ op: 'clearRect', x, y, w, h });
  }

  // --- paint styles ---
  setFillStyle(style: PaintStyle): void {
    this.ops.push({ op: 'fillStyle', style });
  }
  setStrokeStyle(style: PaintStyle): void {
    this.ops.push({ op: 'strokeStyle', style });
  }
  setLineWidth(w: number): void {
    this.ops.push({ op: 'lineWidth', w });
  }
  setLineCap(cap: CanvasLineCap): void {
    this.ops.push({ op: 'lineCap', cap });
  }
  setLineJoin(join: CanvasLineJoin): void {
    this.ops.push({ op: 'lineJoin', join });
  }
  setLineDash(dashes: number[], offset?: number): void {
    this.ops.push({ op: 'lineDash', dashes, offset });
  }
  setGlobalAlpha(a: number): void {
    this.ops.push({ op: 'alpha', a });
  }
  setShadow(spec: ShadowSpec | null): void {
    this.ops.push({ op: 'shadow', spec });
  }

  // --- text ---
  fillText(spec: TextSpec): void {
    this.ops.push({ op: 'fillText', spec });
  }
  strokeText(spec: TextSpec, width: number): void {
    this.ops.push({ op: 'strokeText', spec, width });
  }

  // --- images ---
  drawImageAsset(id: string, dx: number, dy: number, dw?: number, dh?: number): void {
    this.ops.push({ op: 'drawImageAsset', id, dx, dy, dw, dh });
  }
  drawImageAssetRect(
    id: string,
    sx: number,
    sy: number,
    sw: number,
    sh: number,
    dx: number,
    dy: number,
    dw: number,
    dh: number,
  ): void {
    this.ops.push({ op: 'drawImageAssetRect', id, sx, sy, sw, sh, dx, dy, dw, dh });
  }
  drawImage(_img: CanvasImageSource, dx: number, dy: number, dw?: number, dh?: number): void {
    // In-process convenience only: the image itself is host-side state, so
    // the op records placement and carries no reference. Painters use
    // `drawImageAsset`, which survives the worker boundary.
    this.ops.push({ op: 'drawImage', dx, dy, dw, dh });
  }

  // --- gradients ---
  createLinearGradient(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    stops: ColorStop[],
  ): Gradient {
    const id = this.nextGradientId++;
    this.ops.push({ op: 'linearGradient', id, x0, y0, x1, y1, stops });
    return { __ltGradientId: id };
  }
  createRadialGradient(
    x0: number,
    y0: number,
    r0: number,
    x1: number,
    y1: number,
    r1: number,
    stops: ColorStop[],
  ): Gradient {
    const id = this.nextGradientId++;
    this.ops.push({ op: 'radialGradient', id, x0, y0, r0, x1, y1, r1, stops });
    return { __ltGradientId: id };
  }
}

/**
 * Replay a recorded op stream onto any sink — the bridge between the
 * sandbox worker (producer) and the main thread (consumer), and between
 * a golden snapshot and whatever renders it.
 */
export function replayDrawOps(sink: DrawSink, ops: readonly DrawOp[]): void {
  const gradients = new Map<number, Gradient>();
  const resolve = (style: PaintStyle): PaintStyle => {
    if (isGradientToken(style)) {
      const g = gradients.get(style.__ltGradientId);
      if (g !== undefined) return g;
    }
    return style;
  };

  for (const op of ops) {
    switch (op.op) {
      case 'save':
        sink.save();
        break;
      case 'restore':
        sink.restore();
        break;
      case 'translate':
        sink.translate(op.x, op.y);
        break;
      case 'rotate':
        sink.rotate(op.rad);
        break;
      case 'scale':
        sink.scale(op.x, op.y);
        break;
      case 'setTransform':
        sink.setTransform(op.a, op.b, op.c, op.d, op.e, op.f);
        break;
      case 'clip':
        sink.clip(op.rule);
        break;
      case 'beginPath':
        sink.beginPath();
        break;
      case 'closePath':
        sink.closePath();
        break;
      case 'moveTo':
        sink.moveTo(op.x, op.y);
        break;
      case 'lineTo':
        sink.lineTo(op.x, op.y);
        break;
      case 'arc':
        sink.arc(op.cx, op.cy, op.r, op.start, op.end, op.ccw);
        break;
      case 'ellipse':
        sink.ellipse(op.cx, op.cy, op.rx, op.ry, op.rotation, op.start, op.end, op.ccw);
        break;
      case 'quadraticCurveTo':
        sink.quadraticCurveTo(op.cpx, op.cpy, op.x, op.y);
        break;
      case 'bezierCurveTo':
        sink.bezierCurveTo(op.cp1x, op.cp1y, op.cp2x, op.cp2y, op.x, op.y);
        break;
      case 'rect':
        sink.rect(op.x, op.y, op.w, op.h);
        break;
      case 'roundRect':
        sink.roundRect(op.x, op.y, op.w, op.h, op.r);
        break;
      case 'fill':
        sink.fill(op.rule);
        break;
      case 'stroke':
        sink.stroke();
        break;
      case 'fillRect':
        sink.fillRect(op.x, op.y, op.w, op.h);
        break;
      case 'clearRect':
        sink.clearRect(op.x, op.y, op.w, op.h);
        break;
      case 'fillStyle':
        sink.setFillStyle(resolve(op.style));
        break;
      case 'strokeStyle':
        sink.setStrokeStyle(resolve(op.style));
        break;
      case 'lineWidth':
        sink.setLineWidth(op.w);
        break;
      case 'lineCap':
        sink.setLineCap(op.cap);
        break;
      case 'lineJoin':
        sink.setLineJoin(op.join);
        break;
      case 'lineDash':
        sink.setLineDash(op.dashes, op.offset);
        break;
      case 'alpha':
        sink.setGlobalAlpha(op.a);
        break;
      case 'shadow':
        sink.setShadow(op.spec);
        break;
      case 'fillText':
        sink.fillText({ ...op.spec, color: resolve(op.spec.color) });
        break;
      case 'strokeText':
        sink.strokeText({ ...op.spec, color: resolve(op.spec.color) }, op.width);
        break;
      case 'drawImage':
        // In-process placements carry no image reference, so a replay can
        // only skip them. Painters emit `drawImageAsset` instead.
        break;
      case 'drawImageAsset':
        sink.drawImageAsset(op.id, op.dx, op.dy, op.dw, op.dh);
        break;
      case 'drawImageAssetRect':
        sink.drawImageAssetRect(
          op.id,
          op.sx,
          op.sy,
          op.sw,
          op.sh,
          op.dx,
          op.dy,
          op.dw,
          op.dh,
        );
        break;
      case 'linearGradient':
        gradients.set(
          op.id,
          sink.createLinearGradient(op.x0, op.y0, op.x1, op.y1, op.stops),
        );
        break;
      case 'radialGradient':
        gradients.set(
          op.id,
          sink.createRadialGradient(op.x0, op.y0, op.r0, op.x1, op.y1, op.r1, op.stops),
        );
        break;
    }
  }
}
