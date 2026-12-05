/**
 * Built-in renderer registry — the curated twelve.
 *
 * Renderer ids are the stable vocabulary gauge files reference
 * (`renderer.id`); each maps to a family for the style/motion cascade.
 * Unknown ids (custom renderers carry inline source in a later phase)
 * resolve to `undefined` and the host falls back to `digital-readout` with
 * a diagnostic.
 */

import { createArcMeterRenderer } from './arcMeter';
import { createBarRenderer } from './bars';
import { CLASSIC_DIAL_ARC, createDialRenderer } from './dial';
import { ledRenderer } from './led';
import { readoutRenderer } from './readout';
import { histogramRenderer, trendRenderer } from './trend';
import type { GaugeRenderer } from './types';

/** Full-circle ring geometry: starts at 12 o'clock, sweeps clockwise. */
const RING_ARC = {
  startDeg: -90,
  sweepDeg: 360,
  faceDeg: 360,
  counterClockwise: false,
} as const;

/** Open 270° arc geometry with a 300° face. */
const SWEEP_ARC = {
  startDeg: 135,
  sweepDeg: 270,
  faceDeg: 300,
  counterClockwise: false,
} as const;

/** Fuel gauge: a wide 220° arc. */
const FUEL_ARC = {
  startDeg: 160,
  sweepDeg: 220,
  faceDeg: 220,
  counterClockwise: false,
} as const;

const BUILT_IN_RENDERERS: ReadonlyArray<GaugeRenderer> = [
  createDialRenderer({ id: 'analog-dial', arc: CLASSIC_DIAL_ARC }),
  createDialRenderer({ id: 'tach', arc: CLASSIC_DIAL_ARC, redlineBand: true }),
  createDialRenderer({ id: 'fuel-meter', arc: FUEL_ARC, endLabels: ['E', 'F'] }),
  createArcMeterRenderer({ id: 'arc-sweep', arc: SWEEP_ARC, ringWidth: 0.12, endLabels: true }),
  createArcMeterRenderer({ id: 'round', arc: RING_ARC, ringWidth: 0.1, endLabels: false }),
  createBarRenderer({ id: 'h-bar', orientation: 'horizontal', segmented: false }),
  createBarRenderer({ id: 'v-bar', orientation: 'vertical', segmented: false }),
  createBarRenderer({ id: 'segmented-bar', orientation: 'horizontal', segmented: true }),
  readoutRenderer,
  trendRenderer,
  histogramRenderer,
  ledRenderer,
];

export const RENDERERS: Readonly<Record<string, GaugeRenderer>> = Object.fromEntries(
  BUILT_IN_RENDERERS.map((r) => [r.id, r]),
);

/** Look up a renderer by id (undefined for unknown ids). */
export function getRenderer(id: string): GaugeRenderer | undefined {
  return RENDERERS[id];
}

/** Renderer used when a gauge references an unknown id. */
export const FALLBACK_RENDERER: GaugeRenderer = readoutRenderer;

export type {
  GaugeRenderer,
  GaugeValues,
  RenderFrame,
  ZoneLevel,
} from './types';
