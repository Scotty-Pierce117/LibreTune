/**
 * Sink-based painting helpers shared by the built-in renderers.
 *
 * These replace the ctx-based `drawUtils` helpers for renderer code: they
 * take a `DrawSink`, so the exact same call sequence works in-process
 * (CanvasSink), in a golden snapshot (RecordingSink), and later inside the
 * sandbox worker and the SVG exporter.
 *
 * Note the absence of measurement: text carries `maxWidth`/`fit` and the
 * replay layer resolves it. Plate sizes therefore use fixed geometry
 * rather than measured text widths.
 */

import type { ColorStop, DrawSink, PaintStyle, ShadowSpec } from '../draw/sink';
import { darkenColor, lightenColor } from '../draw/drawUtils';
import type { GaugeData } from '../generated/GaugeData';
import type { ResolvedFont, ResolvedStyle } from '../style/types';
import type { ZoneLevel } from './types';

/** CSS font shorthand from a resolved font + pixel size. */
export function fontSpec(font: ResolvedFont, sizePx: number): string {
  const italic = font.italic ? 'italic ' : '';
  const weight = Math.round(font.weight);
  return `${italic}${weight} ${Math.max(1, sizePx)}px "${font.family}", "IBM Plex Sans", sans-serif`;
}

/** Filled rounded rectangle (path built via the sink's roundRect). */
export function fillRoundRect(
  sink: DrawSink,
  style: PaintStyle,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  sink.setFillStyle(style);
  sink.roundRect(x, y, w, h, Math.max(0, Math.min(r, Math.min(w, h) / 2)));
  sink.fill();
}

/** Stroked rounded rectangle. */
export function strokeRoundRect(
  sink: DrawSink,
  style: PaintStyle,
  width: number,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  sink.setStrokeStyle(style);
  sink.setLineWidth(width);
  sink.roundRect(x, y, w, h, Math.max(0, Math.min(r, Math.min(w, h) / 2)));
  sink.stroke();
}

/** Vertical linear gradient convenience. */
export function verticalGradient(
  sink: DrawSink,
  y0: number,
  y1: number,
  stops: ColorStop[],
): PaintStyle {
  return sink.createLinearGradient(0, y0, 0, y1, stops);
}

/** Metallic bezel gradient around a circular face. */
export function metallicGradient(
  sink: DrawSink,
  cx: number,
  cy: number,
  r1: number,
  r2: number,
  baseHex: string,
): PaintStyle {
  return sink.createRadialGradient(
    cx - r2 * 0.3,
    cy - r2 * 0.3,
    Math.max(r1, 0),
    cx,
    cy,
    Math.max(r2, r1 + 0.001),
    [
      { offset: 0, color: lightenColor(baseHex, 60) },
      { offset: 0.3, color: lightenColor(baseHex, 30) },
      { offset: 0.5, color: baseHex },
      { offset: 0.7, color: darkenColor(baseHex, 20) },
      { offset: 1, color: darkenColor(baseHex, 40) },
    ],
  );
}

/** Draw one line of text with declarative layout. */
export function drawText(
  sink: DrawSink,
  opts: {
    text: string;
    x: number;
    y: number;
    font: ResolvedFont;
    sizePx: number;
    color: PaintStyle;
    align?: 'left' | 'center' | 'right';
    baseline?: 'top' | 'middle' | 'bottom' | 'alphabetic';
    maxWidth?: number;
    fit?: 'none' | 'shrink' | 'truncate';
    shadow?: ShadowSpec | null;
  },
): void {
  sink.fillText({
    text: opts.text,
    x: opts.x,
    y: opts.y,
    font: fontSpec(opts.font, opts.sizePx),
    color: opts.color,
    align: opts.align,
    baseline: opts.baseline,
    maxWidth: opts.maxWidth,
    fit: opts.fit,
    shadow: opts.shadow,
  });
}

/** Format a value for the readout with the gauge's digit count. */
export function formatValue(value: number, digits: number | null | undefined): string {
  const d = Math.max(0, Math.min(6, digits ?? 0));
  return value.toFixed(d);
}

/** Threshold level for a value against the gauge's data thresholds. */
export function zoneFor(value: number, data: GaugeData): ZoneLevel {
  const crit =
    (data.crit != null && value >= data.crit) ||
    (data.low_crit != null && value <= data.low_crit);
  if (crit) return 'crit';
  const warn =
    (data.warn != null && value >= data.warn) ||
    (data.low_warn != null && value <= data.low_warn);
  return warn ? 'warn' : 'normal';
}

/** Colour for a zone level: crit → crit colour, warn → warn, else value. */
export function zoneColor(zone: ZoneLevel, style: ResolvedStyle): string {
  if (zone === 'crit') return style.palette.crit;
  if (zone === 'warn') return style.palette.warn;
  return style.palette.value;
}

/** Normalized 0..1 position of a value inside the gauge range. */
export function rangePct(value: number, data: GaugeData): number {
  const min = data.range.min;
  const max = data.range.max;
  if (!(max > min)) return 0;
  return Math.max(0, Math.min(1, (value - min) / (max - min)));
}

/** Compact tick-label text (integer when the step is integral). */
export function tickLabel(value: number, step: number): string {
  const digits = Number.isInteger(step) ? 0 : step < 0.1 ? 2 : 1;
  return value.toFixed(digits);
}

/** Face fill for a resolved style: material-driven gradient or solid. */
export function facePaint(
  sink: DrawSink,
  style: ResolvedStyle,
  x: number,
  y: number,
  w: number,
  h: number,
): PaintStyle {
  const { face, palette } = style;
  // Face artwork is drawn by the host beneath whatever the renderer emits;
  // the renderer must not paint over it.
  if (face.image) return 'transparent';
  switch (face.material) {
    case 'gradient':
      return sink.createLinearGradient(x, y, x, y + h, [
        { offset: 0, color: palette.faceAccent },
        { offset: 0.55, color: palette.face },
        { offset: 1, color: darkenColor(palette.face, 12) },
      ]);
    case 'brushed':
      return sink.createLinearGradient(x, y, x + w, y, [
        { offset: 0, color: darkenColor(palette.face, 6) },
        { offset: 0.35, color: palette.faceAccent },
        { offset: 0.65, color: palette.face },
        { offset: 1, color: darkenColor(palette.face, 8) },
      ]);
    case 'carbon':
      return sink.createRadialGradient(
        x + w / 2,
        y + h / 2,
        0,
        x + w / 2,
        y + h / 2,
        Math.max(w, h) / 2,
        [
          { offset: 0, color: palette.faceAccent },
          { offset: 1, color: darkenColor(palette.face, 18) },
        ],
      );
    case 'matte':
    case 'flat':
    case 'image':
    default:
      return palette.face;
  }
}
