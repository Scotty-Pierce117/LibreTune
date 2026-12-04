/**
 * Arc/ring meter renderers — `arc-sweep` (open 270° arc) and `round`
 * (full-circle ring). No needle: the arc itself fills to the value.
 */

import type { DrawSink } from '../draw/sink';
import { darkenColor } from '../draw/drawUtils';
import type { GaugeRenderer } from './types';
import type { ArcSpec } from './geometry';
import { angleAtPct, pointOnArc, resolveArc, traceArc, traceFace } from './geometry';
import { drawText, facePaint, formatValue, rangePct, tickLabel } from './paint';
import type { RenderFrame } from './types';

export interface ArcMeterOptions {
  id: string;
  arc: ArcSpec;
  /** Ring width as a fraction of the radius. */
  ringWidth: number;
  /** Draw min/max labels near the arc ends. */
  endLabels?: boolean;
}

function layout(frame: RenderFrame, opts: ArcMeterOptions) {
  const size = Math.min(frame.width, frame.height);
  const cx = frame.width / 2;
  const cy = frame.height / 2;
  const radius = size / 2 - Math.max(2, size * 0.02);
  const ringWidth = Math.max(3, radius * opts.ringWidth);
  const geo = resolveArc(opts.arc);
  return { cx, cy, radius, ringWidth, geo, faceRadius: radius - ringWidth / 2 };
}

function drawStatic(frame: RenderFrame, sink: DrawSink, opts: ArcMeterOptions): void {
  const { style, data } = frame;
  const l = layout(frame, opts);

  // Face disc (soft background behind the ring).
  traceFace(sink, l.cx, l.cy, l.radius, l.geo);
  sink.setFillStyle(
    facePaint(sink, style, l.cx - l.radius, l.cy - l.radius, l.radius * 2, l.radius * 2),
  );
  sink.fill();

  // Unfilled track.
  sink.setStrokeStyle(darkenColor(style.palette.face, 22));
  sink.setLineWidth(l.ringWidth);
  sink.setLineCap('round');
  traceArc(
    sink,
    l.cx,
    l.cy,
    l.faceRadius,
    l.geo.startRad,
    l.geo.endRad,
    l.geo.counterClockwise,
  );
  sink.stroke();

  // Title above the value.
  drawText(sink, {
    text: style.title.transform === 'upper' ? frame.name.toUpperCase() : frame.name,
    x: l.cx,
    y: l.cy - l.radius * 0.42,
    font: style.title.font,
    sizePx: Math.max(8, style.title.size * l.radius),
    color: style.palette.label,
    align: 'center',
    baseline: 'middle',
    maxWidth: l.radius * 1.4,
    fit: 'shrink',
  });

  // End labels (min/max) just inside the arc ends.
  if (opts.endLabels !== false) {
    const fontSize = Math.max(7, l.radius * 0.09);
    const span = data.range.max - data.range.min;
    const ends: Array<[number, number]> = [
      [0, data.range.min],
      [1, data.range.max],
    ];
    for (const [pct, value] of ends) {
      const angle = angleAtPct(l.geo, pct);
      const p = pointOnArc(l.cx, l.cy, l.faceRadius - l.ringWidth, angle);
      drawText(sink, {
        text: tickLabel(value, span),
        x: p.x,
        y: p.y,
        font: style.labels.font,
        sizePx: fontSize,
        color: style.palette.trim,
        align: 'center',
        baseline: 'middle',
      });
    }
  }
}

function drawDynamic(frame: RenderFrame, sink: DrawSink, opts: ArcMeterOptions): void {
  const { style, data } = frame;
  const l = layout(frame, opts);
  const pct = rangePct(frame.values.bar, data);
  const color =
    frame.zone === 'crit'
      ? style.palette.crit
      : frame.zone === 'warn'
        ? style.palette.warn
        : style.palette.needle;

  if (pct > 0.001) {
    sink.save();
    if (style.needle.glow > 0) {
      sink.setShadow({
        color: style.palette.glow,
        blur: 6 + style.needle.glow * 12,
        offsetX: 0,
        offsetY: 0,
      });
    }
    sink.setStrokeStyle(color);
    sink.setLineWidth(l.ringWidth);
    sink.setLineCap('round');
    traceArc(
      sink,
      l.cx,
      l.cy,
      l.faceRadius,
      l.geo.startRad,
      angleAtPct(l.geo, pct),
      l.geo.counterClockwise,
    );
    sink.stroke();
    sink.restore();
  }

  // Peak marker dot on the ring.
  if (frame.peakValue != null && data.peak_hold) {
    const angle = angleAtPct(l.geo, rangePct(frame.peakValue, data));
    const p = pointOnArc(l.cx, l.cy, l.faceRadius, angle);
    sink.beginPath();
    sink.arc(p.x, p.y, l.ringWidth * 0.18, 0, Math.PI * 2);
    sink.setFillStyle(style.palette.trim);
    sink.fill();
  }

  // Centre readout.
  const valueSize = Math.max(0.24, style.readout.size) * l.radius;
  const units = data.units ? ` ${data.units}` : '';
  drawText(sink, {
    text: `${formatValue(frame.values.value, data.digits)}${units}`,
    x: l.cx,
    y: l.cy + l.radius * 0.04,
    font: style.readout.font,
    sizePx: valueSize,
    color: frame.spikeActive ? style.palette.crit : style.palette.value,
    align: 'center',
    baseline: 'middle',
    maxWidth: l.radius * 1.5,
    fit: 'shrink',
    shadow: style.effects.textShadow ? { color: 'rgba(0,0,0,0.5)', blur: 2 } : null,
  });
}

/** Create an arc/ring meter renderer. */
export function createArcMeterRenderer(opts: ArcMeterOptions): GaugeRenderer {
  return {
    id: opts.id,
    family: 'circular',
    drawStatic: (frame, sink) => drawStatic(frame, sink, opts),
    drawDynamic: (frame, sink) => drawDynamic(frame, sink, opts),
  };
}
