/**
 * `CanvasSink` — the immediate backend of `DrawSink`.
 *
 * Maps every sink call 1:1 onto a real `CanvasRenderingContext2D`. Built-in
 * renderers draw through this directly (in-process, no recording cost);
 * recorded op streams from the sandbox worker are replayed through it
 * (`replayDrawOps`).
 *
 * This is also the only place in the engine allowed to call `measureText`:
 * text layout declared with `maxWidth`/`fit` is resolved here, on the main
 * thread where fonts are loaded.
 */

import type { ColorStop, DrawSink, Gradient, PaintStyle, ShadowSpec, TextSpec } from './sink';
import type { ImageResolver } from '../host/assets';

/** Floor for shrink-to-fit so a long string can never vanish entirely. */
const MIN_SHRUNK_FONT_PX = 1;

const PX_RE = /(\d+(?:\.\d+)?)px/;

function parsePxFromFont(font: string): number | null {
  const m = PX_RE.exec(font);
  return m ? parseFloat(m[1]) : null;
}

function scaleFontPx(font: string, scaledPx: number): string {
  return font.replace(PX_RE, `${scaledPx}px`);
}

export class CanvasSink implements DrawSink {
  constructor(
    private readonly ctx: CanvasRenderingContext2D,
    private readonly assets: ImageResolver | null = null,
  ) {}

  // --- transform & clip state ---
  save(): void {
    this.ctx.save();
  }
  restore(): void {
    this.ctx.restore();
  }
  translate(x: number, y: number): void {
    this.ctx.translate(x, y);
  }
  rotate(radians: number): void {
    this.ctx.rotate(radians);
  }
  scale(x: number, y: number): void {
    this.ctx.scale(x, y);
  }
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void {
    this.ctx.setTransform(a, b, c, d, e, f);
  }
  clip(fillRule?: CanvasFillRule): void {
    // Pass the rule through only when given — an explicit `undefined`
    // argument would surface as a phantom arg in recorded op streams.
    if (fillRule !== undefined) {
      this.ctx.clip(fillRule);
    } else {
      this.ctx.clip();
    }
  }

  // --- path construction ---
  beginPath(): void {
    this.ctx.beginPath();
  }
  closePath(): void {
    this.ctx.closePath();
  }
  moveTo(x: number, y: number): void {
    this.ctx.moveTo(x, y);
  }
  lineTo(x: number, y: number): void {
    this.ctx.lineTo(x, y);
  }
  arc(cx: number, cy: number, r: number, startRad: number, endRad: number, ccw?: boolean): void {
    this.ctx.arc(cx, cy, r, startRad, endRad, ccw);
  }
  ellipse(
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    rotation: number,
    startRad: number,
    endRad: number,
    ccw?: boolean,
  ): void {
    this.ctx.ellipse(cx, cy, rx, ry, rotation, startRad, endRad, ccw);
  }
  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void {
    this.ctx.quadraticCurveTo(cpx, cpy, x, y);
  }
  bezierCurveTo(
    cp1x: number,
    cp1y: number,
    cp2x: number,
    cp2y: number,
    x: number,
    y: number,
  ): void {
    this.ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, x, y);
  }
  rect(x: number, y: number, w: number, h: number): void {
    this.ctx.rect(x, y, w, h);
  }
  roundRect(x: number, y: number, w: number, h: number, r: number): void {
    this.ctx.beginPath();
    this.ctx.moveTo(x + r, y);
    this.ctx.lineTo(x + w - r, y);
    this.ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    this.ctx.lineTo(x + w, y + h - r);
    this.ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    this.ctx.lineTo(x + r, y + h);
    this.ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    this.ctx.lineTo(x, y + r);
    this.ctx.quadraticCurveTo(x, y, x + r, y);
    this.ctx.closePath();
  }

  // --- paint ---
  fill(fillRule?: CanvasFillRule): void {
    if (fillRule !== undefined) {
      this.ctx.fill(fillRule);
    } else {
      this.ctx.fill();
    }
  }
  stroke(): void {
    this.ctx.stroke();
  }
  fillRect(x: number, y: number, w: number, h: number): void {
    this.ctx.fillRect(x, y, w, h);
  }
  clearRect(x: number, y: number, w: number, h: number): void {
    this.ctx.clearRect(x, y, w, h);
  }

  // --- paint styles ---
  setFillStyle(style: PaintStyle): void {
    this.ctx.fillStyle = style as string | CanvasGradient;
  }
  setStrokeStyle(style: PaintStyle): void {
    this.ctx.strokeStyle = style as string | CanvasGradient;
  }
  setLineWidth(w: number): void {
    this.ctx.lineWidth = w;
  }
  setLineCap(cap: CanvasLineCap): void {
    this.ctx.lineCap = cap;
  }
  setLineJoin(join: CanvasLineJoin): void {
    this.ctx.lineJoin = join;
  }
  setLineDash(dashes: number[], offset?: number): void {
    this.ctx.setLineDash(dashes);
    if (offset !== undefined) this.ctx.lineDashOffset = offset;
  }
  setGlobalAlpha(alpha: number): void {
    this.ctx.globalAlpha = alpha;
  }
  setShadow(shadow: ShadowSpec | null): void {
    if (shadow) {
      this.ctx.shadowColor = shadow.color;
      this.ctx.shadowBlur = shadow.blur;
      this.ctx.shadowOffsetX = shadow.offsetX ?? 0;
      this.ctx.shadowOffsetY = shadow.offsetY ?? 0;
    } else {
      this.ctx.shadowColor = 'transparent';
      this.ctx.shadowBlur = 0;
      this.ctx.shadowOffsetX = 0;
      this.ctx.shadowOffsetY = 0;
    }
  }

  // --- text ---
  fillText(spec: TextSpec): void {
    // Isolate style state so a shadowed/gradient text draw — and the font
    // assignment done while measuring for fit — never leaks into the
    // caller's styles (path state is unaffected by save/restore).
    this.ctx.save();
    const { text, font } = this.fitText(spec);
    this.ctx.font = font;
    this.ctx.fillStyle = spec.color as string | CanvasGradient;
    this.ctx.textAlign = spec.align ?? 'left';
    this.ctx.textBaseline = spec.baseline ?? 'alphabetic';
    if (spec.shadow) this.setShadow(spec.shadow);
    this.ctx.fillText(text, spec.x, spec.y);
    this.ctx.restore();
  }
  strokeText(spec: TextSpec, strokeWidth: number): void {
    this.ctx.save();
    const { text, font } = this.fitText(spec);
    this.ctx.font = font;
    this.ctx.strokeStyle = spec.color as string | CanvasGradient;
    this.ctx.lineWidth = strokeWidth;
    this.ctx.textAlign = spec.align ?? 'left';
    this.ctx.textBaseline = spec.baseline ?? 'alphabetic';
    if (spec.shadow) this.setShadow(spec.shadow);
    this.ctx.strokeText(text, spec.x, spec.y);
    this.ctx.restore();
  }

  // --- images ---
  drawImageAsset(id: string, dx: number, dy: number, dw?: number, dh?: number): void {
    const img = this.assets?.get(id);
    if (!img) return;
    if (dw !== undefined && dh !== undefined) {
      this.ctx.drawImage(img, dx, dy, dw, dh);
    } else {
      this.ctx.drawImage(img, dx, dy);
    }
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
    const img = this.assets?.get(id);
    if (!img) return;
    this.ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
  }
  drawImage(img: CanvasImageSource, dx: number, dy: number, dw?: number, dh?: number): void {
    if (dw !== undefined && dh !== undefined) {
      this.ctx.drawImage(img, dx, dy, dw, dh);
    } else {
      this.ctx.drawImage(img, dx, dy);
    }
  }

  // --- gradients ---
  createLinearGradient(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    stops: ColorStop[],
  ): Gradient {
    const g = this.ctx.createLinearGradient(x0, y0, x1, y1);
    for (const s of stops) g.addColorStop(s.offset, s.color);
    return g;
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
    const g = this.ctx.createRadialGradient(x0, y0, r0, x1, y1, r1);
    for (const s of stops) g.addColorStop(s.offset, s.color);
    return g;
  }

  /**
   * Resolve the declared layout constraints of a TextSpec. `fit: 'shrink'`
   * scales the (px-annotated) font size down to `maxWidth`; `'truncate'`
   * clips with an ellipsis. No-op without `maxWidth`.
   */
  private fitText(spec: TextSpec): { text: string; font: string } {
    if (spec.maxWidth == null || spec.fit == null || spec.fit === 'none') {
      return { text: spec.text, font: spec.font };
    }
    this.ctx.font = spec.font;
    const width = this.ctx.measureText(spec.text).width;
    if (spec.fit === 'shrink') {
      if (width <= spec.maxWidth || width === 0) return { text: spec.text, font: spec.font };
      const px = parsePxFromFont(spec.font);
      if (px == null) return { text: spec.text, font: spec.font };
      const scaled = Math.max(MIN_SHRUNK_FONT_PX, px * (spec.maxWidth / width));
      return { text: spec.text, font: scaleFontPx(spec.font, scaled) };
    }
    // fit === 'truncate'
    let text = spec.text;
    if (width <= spec.maxWidth) return { text, font: spec.font };
    const ellipsis = '…';
    while (text.length > 1) {
      text = text.slice(0, -1);
      if (this.ctx.measureText(text + ellipsis).width <= spec.maxWidth) break;
    }
    return { text: text + ellipsis, font: spec.font };
  }
}
