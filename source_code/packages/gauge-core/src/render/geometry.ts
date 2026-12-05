/**
 * Arc geometry for circular renderers.
 *
 * Canvas angle conventions: radians, 0 = +x (right), positive = clockwise
 * (y grows downward). A dial is described by:
 *  - `startDeg`  where the sweep begins,
 *  - `sweepDeg`  total needle travel,
 *  - `faceDeg`   face extent (360 = full circle, < 360 = sector),
 *  - `counterClockwise`.
 *
 * The face is centred on the sweep, so a 270° dial starting at 225° has its
 * face spanning 180°..540° (i.e. wrapping the bottom). This mirrors the
 * Phase-0 `resolveGaugeArc` semantics with the TS heuristics removed —
 * invalid input clamps instead of silently reshaping the gauge.
 */

import type { DrawSink } from '../draw/sink';

export const DEG = Math.PI / 180;

/** Smallest sector face we will render. */
const MIN_FACE_DEG = 45;
const MIN_SWEEP_DEG = 1;

export interface ArcSpec {
  startDeg: number;
  sweepDeg: number;
  faceDeg: number;
  counterClockwise: boolean;
}

export interface ArcGeometry {
  startRad: number;
  sweepRad: number;
  endRad: number;
  faceStartRad: number;
  faceEndRad: number;
  /** True when the face covers the full circle. */
  isFullCircle: boolean;
  counterClockwise: boolean;
}

/** Clamp and resolve an arc spec into render geometry. */
export function resolveArc(spec: ArcSpec): ArcGeometry {
  const faceDeg = clamp(spec.faceDeg, MIN_FACE_DEG, 360);
  const sweepDeg = clamp(spec.sweepDeg, MIN_SWEEP_DEG, faceDeg);
  const ccw = spec.counterClockwise;
  const midDeg = ccw ? spec.startDeg - sweepDeg / 2 : spec.startDeg + sweepDeg / 2;
  const faceStartDeg = midDeg - faceDeg / 2;
  const startRad = spec.startDeg * DEG;
  const sweepRad = sweepDeg * DEG;
  return {
    startRad,
    sweepRad,
    endRad: ccw ? startRad - sweepRad : startRad + sweepRad,
    faceStartRad: faceStartDeg * DEG,
    faceEndRad: (faceStartDeg + faceDeg) * DEG,
    isFullCircle: faceDeg >= 360,
    counterClockwise: ccw,
  };
}

/** Angle (radians) at a 0..1 position along the sweep. */
export function angleAtPct(geo: ArcGeometry, pct: number): number {
  const p = clamp(pct, 0, 1);
  return geo.counterClockwise
    ? geo.startRad - p * geo.sweepRad
    : geo.startRad + p * geo.sweepRad;
}

/** Point on a circle at an angle. */
export function pointOnArc(
  cx: number,
  cy: number,
  r: number,
  angleRad: number,
): { x: number; y: number } {
  return { x: cx + Math.cos(angleRad) * r, y: cy + Math.sin(angleRad) * r };
}

/** Begin a path tracing an arc between two angles (canvas convention). */
export function traceArc(
  sink: DrawSink,
  cx: number,
  cy: number,
  r: number,
  startRad: number,
  endRad: number,
  counterClockwise: boolean,
): void {
  sink.beginPath();
  sink.arc(cx, cy, r, startRad, endRad, counterClockwise);
}

/**
 * Begin the face silhouette path: a full circle, or a pie sector for
 * partial faces. The sector always spans faceStart→faceEnd (increasing
 * angles) — the face region is direction-agnostic; only the needle honours
 * counter-clockwise.
 */
export function traceFace(sink: DrawSink, cx: number, cy: number, r: number, geo: ArcGeometry): void {
  sink.beginPath();
  if (geo.isFullCircle) {
    sink.arc(cx, cy, r, 0, Math.PI * 2);
    return;
  }
  sink.moveTo(cx, cy);
  sink.arc(cx, cy, r, geo.faceStartRad, geo.faceEndRad);
  sink.closePath();
}

/** Unit vector pointing away from the sweep, for title/readout placement. */
export function faceOppositeDirection(geo: ArcGeometry): { x: number; y: number } {
  // Midpoint of the sweep, rotated 180°.
  const mid = geo.counterClockwise
    ? geo.startRad - geo.sweepRad / 2
    : geo.startRad + geo.sweepRad / 2;
  return { x: -Math.cos(mid), y: -Math.sin(mid) };
}

function clamp(v: number, min: number, max: number): number {
  return Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : min;
}
