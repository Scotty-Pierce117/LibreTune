/**
 * `DrawSink` — the one-way drawing interface of the gauge engine.
 *
 * This is the target API every renderer draws through once the Phase-3
 * rewrite lands: built-in renderers call it in-process, AI-authored
 * renderers call it from inside the sandbox worker, and the same call
 * stream replays onto a canvas (CanvasSink), records to a transferable
 * op buffer (RecordingSink), or exports to vector output (SvgSink, later).
 *
 * Two rules define the design:
 *
 *  1. **No queries.** A sink never returns information the renderer could
 *     branch on (beyond opaque gradient tokens). There is no `measureText`
 *     — text carries its own layout constraints (`maxWidth` + `fit`) and
 *     the replay layer measures on the main thread, where fonts actually
 *     live. This is what keeps the drawing API worker-sandboxable.
 *
 *  2. **Canvas-shaped.** Method names mirror the 2D context (moveTo,
 *     lineTo, arc, fill, stroke…) so models and humans who know canvas
 *     already know this API, and `CanvasSink` maps 1:1 with no emulation
 *     layer.
 *
 * Paths are built imperatively (that is drawing, not querying); paint
 * styles are set explicitly; gradients are created with stops inline so
 * recording needs no mutation tracking.
 */

/** One stop of a gradient — inline at creation, never mutated after. */
export interface ColorStop {
  offset: number;
  color: string;
}

/**
 * Opaque gradient token. `CanvasSink` hands back a real `CanvasGradient`;
 * `RecordingSink` hands back `{ __ltGradientId }`. Renderers only pass it
 * back into `setFillStyle` / `setStrokeStyle` / `TextSpec.color`.
 */
export type Gradient = CanvasGradient | { readonly __ltGradientId: number };

/** Anything a fill/stroke style accepts: a CSS color or a gradient token. */
export type PaintStyle = string | Gradient;

export interface ShadowSpec {
  color: string;
  blur: number;
  offsetX?: number;
  offsetY?: number;
}

// TextAlign lives in the generated v2 model (`generated/TextAlign`,
// "left" | "center" | "right") — the sink and the file format share one
// vocabulary instead of drifting.
import type { TextAlign } from '../generated/TextAlign';
export type { TextAlign };

export type TextBaseline = 'top' | 'middle' | 'bottom' | 'alphabetic';

export interface TextSpec {
  text: string;
  x: number;
  y: number;
  /**
   * Full CSS font shorthand, e.g. `'bold 12px Consolas, monospace'`.
   * The size MUST be expressed in px — the shrink-to-fit logic parses
   * and scales it.
   */
  font: string;
  color: PaintStyle;
  align?: TextAlign;
  baseline?: TextBaseline;
  /**
   * Layout constraint instead of a query: when the text would exceed
   * `maxWidth`, `fit` decides what the replay layer does — `'shrink'`
   * scales the font size down, `'truncate'` clips with an ellipsis.
   * Measurement happens at replay time; the sink itself never measures.
   */
  maxWidth?: number;
  fit?: 'none' | 'shrink' | 'truncate';
  shadow?: ShadowSpec | null;
}

/** A one-way drawing surface. See the module comment for the rules. */
export interface DrawSink {
  // --- transform & clip state ---
  save(): void;
  restore(): void;
  translate(x: number, y: number): void;
  rotate(radians: number): void;
  scale(x: number, y: number): void;
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  clip(fillRule?: CanvasFillRule): void;

  // --- path construction (imperative, never queried) ---
  beginPath(): void;
  closePath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  arc(cx: number, cy: number, r: number, startRad: number, endRad: number, ccw?: boolean): void;
  ellipse(
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    rotation: number,
    startRad: number,
    endRad: number,
    ccw?: boolean,
  ): void;
  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void;
  bezierCurveTo(cp1x: number, cp1y: number, cp2x: number, cp2y: number, x: number, y: number): void;
  rect(x: number, y: number, w: number, h: number): void;
  roundRect(x: number, y: number, w: number, h: number, r: number): void;

  // --- paint ---
  fill(fillRule?: CanvasFillRule): void;
  stroke(): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  clearRect(x: number, y: number, w: number, h: number): void;

  // --- paint styles ---
  setFillStyle(style: PaintStyle): void;
  setStrokeStyle(style: PaintStyle): void;
  setLineWidth(w: number): void;
  setLineCap(cap: CanvasLineCap): void;
  setLineJoin(join: CanvasLineJoin): void;
  setLineDash(dashes: number[], offset?: number): void;
  setGlobalAlpha(alpha: number): void;
  setShadow(shadow: ShadowSpec | null): void;

  // --- text (declarative; measurement happens at replay) ---
  fillText(spec: TextSpec): void;
  strokeText(spec: TextSpec, strokeWidth: number): void;

  // --- images ---
  /**
   * Draw an embedded asset by id. This is the only image call a renderer
   * should make: an id travels through the sandbox op stream and is
   * resolved on the main thread, where the decoded artwork lives.
   * Unknown or not-yet-decoded ids draw nothing (and the host redraws when
   * the decode lands).
   */
  drawImageAsset(id: string, dx: number, dy: number, dw?: number, dh?: number): void;
  /** Source-rect variant — on/off states in one atlas. */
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
  ): void;
  /**
   * Draw an already-decoded image. In-process renderers only: a
   * `CanvasImageSource` cannot cross the worker boundary, so painters must
   * use `drawImageAsset`.
   */
  drawImage(img: CanvasImageSource, dx: number, dy: number, dw?: number, dh?: number): void;

  // --- gradients (stops inline; tokens opaque) ---
  createLinearGradient(x0: number, y0: number, x1: number, y1: number, stops: ColorStop[]): Gradient;
  createRadialGradient(
    x0: number,
    y0: number,
    r0: number,
    x1: number,
    y1: number,
    r1: number,
    stops: ColorStop[],
  ): Gradient;
}
