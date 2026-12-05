/**
 * Needle and peak-marker drawing, shared by the circular renderers.
 * Shapes come from `ResolvedStyle.needle`; colors from the palette.
 */

import type { DrawSink } from '../draw/sink';
import { darkenColor, lightenColor } from '../draw/drawUtils';
import type { ResolvedStyle } from '../style/types';

const MIN_NEEDLE_LENGTH = 0.05;
const MAX_NEEDLE_LENGTH = 1.4;

export interface NeedleOptions {
  style: ResolvedStyle;
  cx: number;
  cy: number;
  faceRadius: number;
  angleRad: number;
}

function clamp(v: number, min: number, max: number): number {
  return Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : min;
}

/** Draw the needle (and its hub) at the given angle. */
export function drawNeedle(sink: DrawSink, opts: NeedleOptions): void {
  const { style, cx, cy, faceRadius, angleRad } = opts;
  const n = style.needle;
  const length = clamp(n.length, MIN_NEEDLE_LENGTH, MAX_NEEDLE_LENGTH) * faceRadius;
  const baseWidth = Math.max(0.5, clamp(n.width, 0.002, 0.3) * faceRadius);
  const tipWidth = Math.max(0.5, baseWidth * (1 - clamp(n.taper, 0, 1)));

  sink.save();
  sink.translate(cx, cy);
  sink.rotate(angleRad);

  if (n.glow > 0) {
    sink.setShadow({
      color: style.palette.glow,
      blur: 4 + clamp(n.glow, 0, 1) * 12,
      offsetX: 0,
      offsetY: 0,
    });
  } else if (n.shadow) {
    sink.setShadow({ color: 'rgba(0, 0, 0, 0.45)', blur: 4, offsetX: 2, offsetY: 2 });
  }

  const needleHex = style.palette.needle;
  const gradient = sink.createLinearGradient(0, -baseWidth, 0, baseWidth, [
    { offset: 0, color: lightenColor(needleHex, 30) },
    { offset: 0.5, color: needleHex },
    { offset: 1, color: darkenColor(needleHex, 25) },
  ]);

  switch (n.shape) {
    case 'dot': {
      sink.beginPath();
      sink.arc(length, 0, Math.max(2, baseWidth), 0, Math.PI * 2);
      sink.setFillStyle(needleHex);
      sink.fill();
      break;
    }
    case 'sword': {
      sink.beginPath();
      sink.moveTo(-length * 0.18, 0);
      sink.lineTo(0, -baseWidth);
      sink.lineTo(length, 0);
      sink.lineTo(0, baseWidth);
      sink.closePath();
      sink.setFillStyle(gradient);
      sink.fill();
      break;
    }
    case 'tapered':
    case 'blade':
    case 'image':
    default: {
      // A tapered blade: wide at the pivot, thinning toward the tip.
      sink.beginPath();
      sink.moveTo(-baseWidth * 0.8, -baseWidth);
      sink.lineTo(length, -tipWidth);
      sink.lineTo(length + Math.max(1, baseWidth * 0.35), 0);
      sink.lineTo(length, tipWidth);
      sink.lineTo(-baseWidth * 0.8, baseWidth);
      sink.closePath();
      sink.setFillStyle(gradient);
      sink.fill();
      break;
    }
  }

  sink.setShadow(null);

  // Hub / centre cap.
  if (n.hubRadius > 0) {
    const hubRadius = Math.max(2, clamp(n.hubRadius, 0.01, 0.3) * faceRadius);
    const hubHex = style.palette.hub;
    const hubGradient = sink.createRadialGradient(
      -hubRadius * 0.3,
      -hubRadius * 0.3,
      0,
      0,
      0,
      hubRadius,
      [
        { offset: 0, color: lightenColor(hubHex, 40) },
        { offset: 0.6, color: hubHex },
        { offset: 1, color: darkenColor(hubHex, 30) },
      ],
    );
    sink.beginPath();
    sink.arc(0, 0, hubRadius, 0, Math.PI * 2);
    sink.setFillStyle(hubGradient);
    sink.fill();
    sink.setStrokeStyle(darkenColor(hubHex, 45));
    sink.setLineWidth(1);
    sink.stroke();
  }

  sink.restore();
}

/** Peak-hold marker: a small wedge on the face at the highest value seen. */
export function drawPeakMarker(
  sink: DrawSink,
  opts: NeedleOptions & { zone: 'normal' | 'warn' | 'crit' },
): void {
  const { style, cx, cy, faceRadius, angleRad, zone } = opts;
  const color =
    zone === 'crit' ? style.palette.crit : zone === 'warn' ? style.palette.warn : style.palette.trim;
  const inner = faceRadius * 0.78;
  const outer = faceRadius * 0.94;

  sink.save();
  sink.translate(cx, cy);
  sink.rotate(angleRad);
  sink.beginPath();
  sink.moveTo(inner, 0);
  sink.lineTo(outer, -outer * 0.04);
  sink.lineTo(outer, outer * 0.04);
  sink.closePath();
  sink.setFillStyle(color);
  sink.fill();
  sink.restore();
}
