/**
 * Tick marks, tick labels, and threshold zone arcs for circular renderers.
 */

import type { DrawSink } from '../draw/sink';
import type { ResolvedStyle } from '../style/types';
import type { ArcGeometry } from './geometry';
import { angleAtPct, pointOnArc } from './geometry';
import { drawText, rangePct, tickLabel } from './paint';
import type { RenderFrame } from './types';

export interface TickOptions {
  cx: number;
  cy: number;
  faceRadius: number;
  geo: ArcGeometry;
  /** Outer radius of the tick band; defaults to 94 % of the face. */
  outerRadius?: number;
  showLabels?: boolean;
}

/** Draw major/minor ticks (and labels) along the dial arc. */
export function drawDialTicks(
  sink: DrawSink,
  frame: RenderFrame,
  opts: TickOptions,
): void {
  const { style, data } = frame;
  const major = Math.max(0, Math.round(style.ticks.major));
  if (major <= 0) return;

  const outer = opts.outerRadius ?? opts.faceRadius * 0.94;
  const length = Math.max(1, style.ticks.length * opts.faceRadius);
  const inner = outer - length;
  const lineWidth = Math.max(0.5, style.ticks.width * opts.faceRadius);
  const minorPerMajor = Math.max(0, Math.round(style.ticks.minorPerMajor));

  sink.setStrokeStyle(style.palette.trim);
  sink.setLineWidth(lineWidth);
  sink.setLineCap('butt');

  const segments = Math.max(1, major - 1);
  for (let i = 0; i < major; i++) {
    const pct = i / segments;
    const angle = angleAtPct(opts.geo, pct);
    const p1 = pointOnArc(opts.cx, opts.cy, inner, angle);
    const p2 = pointOnArc(opts.cx, opts.cy, outer, angle);
    sink.beginPath();
    sink.moveTo(p1.x, p1.y);
    sink.lineTo(p2.x, p2.y);
    sink.stroke();

    if (minorPerMajor > 0 && i < major - 1) {
      sink.setLineWidth(Math.max(0.5, lineWidth * 0.6));
      for (let m = 1; m < minorPerMajor; m++) {
        const mpct = (i + m / minorPerMajor) / segments;
        const mangle = angleAtPct(opts.geo, mpct);
        const m1 = pointOnArc(opts.cx, opts.cy, inner + length * 0.45, mangle);
        const m2 = pointOnArc(opts.cx, opts.cy, outer, mangle);
        sink.beginPath();
        sink.moveTo(m1.x, m1.y);
        sink.lineTo(m2.x, m2.y);
        sink.stroke();
      }
      sink.setLineWidth(lineWidth);
    }
  }

  if (opts.showLabels === false) return;

  const fontSize = Math.max(7, style.labels.size * opts.faceRadius);
  const labelRadius = inner - fontSize * 0.9;
  const span = data.range.max - data.range.min;
  const step = span / segments;
  const cull = style.ticks.skipSmall && opts.faceRadius < 55;

  for (let i = 0; i < major; i++) {
    if (cull && i !== 0 && i !== major - 1) continue;
    const pct = i / segments;
    const angle = angleAtPct(opts.geo, pct);
    const p = pointOnArc(opts.cx, opts.cy, labelRadius, angle);
    const value = data.range.min + pct * span;
    drawText(sink, {
      text: tickLabel(value, step),
      x: p.x,
      y: p.y,
      font: style.labels.font,
      sizePx: fontSize,
      color: style.palette.label,
      align: 'center',
      baseline: 'middle',
    });
  }
}

/** Warning/critical zone arcs just inside the face edge. */
export function drawZoneArcs(
  sink: DrawSink,
  frame: RenderFrame,
  opts: { cx: number; cy: number; faceRadius: number; geo: ArcGeometry },
): void {
  const { style, data } = frame;
  const width = Math.max(2, style.zones.width * opts.faceRadius);
  if (width <= 0) return;
  const radius = Math.max(1, opts.faceRadius * (1 - style.zones.inset) - width / 2);
  const opacity = Math.max(0, Math.min(1, style.zones.opacity));

  const arc = (fromPct: number, color: string) => {
    const start = angleAtPct(opts.geo, Math.max(0, Math.min(1, fromPct)));
    sink.save();
    sink.setGlobalAlpha(opacity);
    sink.setStrokeStyle(color);
    sink.setLineWidth(width);
    sink.setLineCap(style.zones.roundedCaps ? 'round' : 'butt');
    sink.beginPath();
    sink.arc(opts.cx, opts.cy, radius, start, opts.geo.endRad, opts.geo.counterClockwise);
    sink.stroke();
    sink.restore();
  };

  if (data.warn != null) arc(rangePct(data.warn, data), style.palette.warn);
  if (data.crit != null) arc(rangePct(data.crit, data), style.palette.crit);
}

/** Resolved style helper used by tests and the host. */
export function hasTicks(style: ResolvedStyle): boolean {
  return Math.round(style.ticks.major) > 0;
}
