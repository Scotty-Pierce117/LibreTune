/**
 * Shared circular-dial renderer — powers `analog-dial`, `tach`, and
 * `fuel-meter`.
 *
 * Static layer: face, bezel, zone arcs, ticks + labels, title, readout
 * plate. Dynamic layer: needle, value text, peak marker.
 */

import type { DrawSink } from '../draw/sink';
import { darkenColor } from '../draw/drawUtils';
import type { GaugeRenderer } from './types';
import type { ArcSpec } from './geometry';
import { angleAtPct, faceOppositeDirection, pointOnArc, resolveArc, traceArc, traceFace } from './geometry';
import { drawPeakMarker, drawNeedle } from './needle';
import {
  drawText,
  facePaint,
  formatValue,
  metallicGradient,
  rangePct,
  zoneColor,
} from './paint';
import { drawDialTicks, drawZoneArcs } from './ticks';
import type { RenderFrame } from './types';

export interface DialRendererOptions {
  id: string;
  arc: ArcSpec;
  /** Thick crit band just inside the face edge (tach redline). */
  redlineBand?: boolean;
  /** Static end labels at min/max (e.g. fuel "E"/"F"). */
  endLabels?: readonly [string, string];
}

interface DialLayout {
  cx: number;
  cy: number;
  radius: number;
  faceRadius: number;
  plateY: number;
  valueSize: number;
  titleX: number;
  titleY: number;
  titleSize: number;
}

/**
 * The gauge's arc with its `style.dial` tokens applied.
 *
 * Token angles are degrees clockwise from 12 o'clock (225 = lower-left);
 * `ArcSpec` uses canvas degrees (0 = 3 o'clock), hence the -90 shift. An
 * unset token leaves the renderer's own geometry untouched, so gauges
 * authored before the token existed do not move.
 */
function dialArc(style: RenderFrame['style'], base: ArcSpec): ArcSpec {
  const { startDeg, sweepDeg } = style.dial;
  if (startDeg == null && sweepDeg == null) return base;
  const shifted = startDeg == null ? base.startDeg : (((startDeg - 90) % 360) + 360) % 360;
  return {
    ...base,
    startDeg: shifted,
    sweepDeg: sweepDeg ?? base.sweepDeg,
  };
}

function layout(frame: RenderFrame, arc: ArcSpec): DialLayout {
  const size = Math.min(frame.width, frame.height);
  const cx = frame.width / 2;
  const cy = frame.height / 2;
  const radius = size / 2 - Math.max(2, size * 0.01);
  const bezelWidth =
    frame.style.bezel.style === 'none' ? 0 : Math.max(2, radius * frame.style.bezel.width);
  const faceRadius = radius - bezelWidth;

  const geo = resolveArc(arc);
  const dir = geo.isFullCircle ? null : faceOppositeDirection(geo);
  const titleY = dir
    ? cy + dir.y * faceRadius * 0.1
    : cy + faceRadius * 0.25;
  const plateY = dir ? cy + dir.y * faceRadius * 0.32 : cy + faceRadius * 0.55;

  return {
    cx,
    cy,
    radius,
    faceRadius,
    plateY,
    valueSize: Math.max(9, frame.style.readout.size * faceRadius),
    titleX: dir ? cx + dir.x * faceRadius * 0.1 : cx,
    titleY,
    titleSize: Math.max(8, frame.style.title.size * faceRadius),
  };
}

function drawStatic(frame: RenderFrame, sink: DrawSink, opts: DialRendererOptions): void {
  const { style, data } = frame;
  const arc = dialArc(style, opts.arc);
  const geo = resolveArc(arc);
  const l = layout(frame, arc);

  // Face.
  traceFace(sink, l.cx, l.cy, l.radius, geo);
  sink.setFillStyle(facePaint(sink, style, l.cx - l.radius, l.cy - l.radius, l.radius * 2, l.radius * 2));
  sink.fill();

  // Bezel.
  const bezelWidth = l.radius - l.faceRadius;
  if (bezelWidth > 0) {
    const bezelPaint =
      style.bezel.style === 'metallic'
        ? metallicGradient(sink, l.cx, l.cy, l.radius - bezelWidth, l.radius, style.palette.trim)
        : style.palette.trim;
    if (geo.isFullCircle) {
      sink.beginPath();
      sink.arc(l.cx, l.cy, l.radius, 0, Math.PI * 2);
      sink.arc(l.cx, l.cy, l.faceRadius, 0, Math.PI * 2, true);
      sink.setFillStyle(bezelPaint);
      sink.fill();
      if (style.bezel.highlight) {
        sink.beginPath();
        sink.arc(l.cx, l.cy, Math.max(1, l.faceRadius + 1), 0, Math.PI * 2);
        sink.setStrokeStyle('rgba(255, 255, 255, 0.15)');
        sink.setLineWidth(1);
        sink.stroke();
      }
    } else {
      sink.setStrokeStyle(bezelPaint);
      sink.setLineWidth(bezelWidth);
      traceArc(
        sink,
        l.cx,
        l.cy,
        l.radius - bezelWidth / 2,
        geo.faceStartRad,
        geo.faceEndRad,
        false,
      );
      sink.stroke();
    }
  }

  // Tach-style redline band: a wide crit arc at the outer face edge.
  if (opts.redlineBand && data.crit != null) {
    const bandWidth = Math.max(3, l.faceRadius * 0.06);
    sink.setStrokeStyle(style.palette.crit);
    sink.setLineWidth(bandWidth);
    sink.setLineCap('butt');
    sink.beginPath();
    sink.arc(
      l.cx,
      l.cy,
      l.faceRadius - bandWidth / 2,
      angleAtPct(geo, rangePct(data.crit, data)),
      geo.endRad,
      geo.counterClockwise,
    );
    sink.stroke();
  }

  drawZoneArcs(sink, frame, { cx: l.cx, cy: l.cy, faceRadius: l.faceRadius, geo });
  drawDialTicks(sink, frame, { cx: l.cx, cy: l.cy, faceRadius: l.faceRadius, geo });

  // Fuel-style end labels.
  if (opts.endLabels) {
    const [minLabel, maxLabel] = opts.endLabels;
    const fontSize = Math.max(8, l.faceRadius * 0.12);
    const inset = l.faceRadius * 0.72;
    const minAngle = angleAtPct(geo, 0);
    const maxAngle = angleAtPct(geo, 1);
    for (const [label, angle] of [
      [minLabel, minAngle],
      [maxLabel, maxAngle],
    ] as const) {
      const p = pointOnArc(l.cx, l.cy, inset, angle);
      drawText(sink, {
        text: label,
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

  // Title.
  drawText(sink, {
    text: style.title.transform === 'upper' ? frame.name.toUpperCase() : frame.name,
    x: l.titleX,
    y: l.titleY,
    font: style.title.font,
    sizePx: l.titleSize,
    color: style.palette.label,
    align: 'center',
    baseline: 'top',
    maxWidth: l.faceRadius * 1.6,
    fit: 'shrink',
    shadow: style.effects.textShadow ? { color: 'rgba(0,0,0,0.45)', blur: 2 } : null,
  });

  // Readout plate (static; the digits themselves are dynamic).
  if (style.readout.plate) {
    const plateWidth = Math.min(frame.width * 0.9, l.faceRadius * 1.3);
    const plateHeight = l.valueSize * 1.55;
    sink.setFillStyle(style.palette.plate);
    sink.roundRect(
      l.cx - plateWidth / 2,
      l.plateY - plateHeight / 2,
      plateWidth,
      plateHeight,
      style.readout.plateRadius * plateHeight,
    );
    sink.fill();
  }
}

function drawDynamic(frame: RenderFrame, sink: DrawSink, opts: DialRendererOptions): void {
  const { style, data } = frame;
  const arc = dialArc(style, opts.arc);
  const geo = resolveArc(arc);
  const l = layout(frame, arc);

  const pct = rangePct(frame.values.needle, data);
  const needleAngle = angleAtPct(geo, pct);
  drawNeedle(sink, {
    style,
    cx: l.cx,
    cy: l.cy,
    faceRadius: l.faceRadius,
    angleRad: needleAngle,
  });

  if (frame.peakValue != null && data.peak_hold) {
    drawPeakMarker(sink, {
      style,
      cx: l.cx,
      cy: l.cy,
      faceRadius: l.faceRadius,
      angleRad: angleAtPct(geo, rangePct(frame.peakValue, data)),
      zone: frame.zone,
    });
  }

  // Value readout.
  const units = data.units ? ` ${data.units}` : '';
  drawText(sink, {
    text: `${formatValue(frame.values.value, data.digits)}${units}`,
    x: l.cx,
    y: l.plateY,
    font: style.readout.font,
    sizePx: l.valueSize,
    color: frame.spikeActive ? style.palette.crit : zoneColor(frame.zone, style),
    align: style.readout.align === 'left' ? 'left' : style.readout.align === 'right' ? 'right' : 'center',
    baseline: 'middle',
    maxWidth: l.faceRadius * 1.2,
    fit: 'shrink',
    shadow: style.effects.textShadow ? { color: 'rgba(0,0,0,0.5)', blur: 2 } : null,
  });

  // Subtle vignette over the face (dynamic so it sits above the needle).
  if (style.effects.vignette) {
    sink.save();
    sink.setGlobalAlpha(0.35);
    sink.setFillStyle(darkenColor(style.palette.face, 40));
    sink.beginPath();
    sink.arc(l.cx, l.cy, l.faceRadius, 0, Math.PI * 2);
    sink.fill();
    sink.restore();
  }
}

/** Create a dial renderer from its geometry/variant options. */
export function createDialRenderer(opts: DialRendererOptions): GaugeRenderer {
  return {
    id: opts.id,
    family: 'circular',
    drawStatic: (frame, sink) => drawStatic(frame, sink, opts),
    drawDynamic: (frame, sink) => drawDynamic(frame, sink, opts),
  };
}

/** Classic 270° dial geometry (225° start, sweeping through the bottom). */
export const CLASSIC_DIAL_ARC: ArcSpec = {
  startDeg: 225,
  sweepDeg: 270,
  faceDeg: 360,
  counterClockwise: false,
};
