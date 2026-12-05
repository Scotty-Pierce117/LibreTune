/**
 * Gauge families and their built-in defaults — the base layer of the style
 * cascade.
 *
 * A "family" is the rendering archetype a gauge belongs to (circular dial,
 * bar, digital readout, time-series chart, indicator). The renderer id
 * decides the family; the family decides every value a gauge file doesn't
 * specify. This is also what makes the six feel presets meaningful: a
 * circular gauge and a bar share a preset vocabulary but get different
 * baseline dynamics.
 *
 * Renderer ids come from `BUILTIN_RENDERERS` (generated from Rust). Custom
 * renderers (inline source) may use any id; unknown ids fall back to
 * `circular`, the most common archetype.
 */

import type { ResolvedStyle } from './types';

export type GaugeFamily = 'circular' | 'bars' | 'readout' | 'timeseries' | 'indicator';

/** Renderer id → family. Mirrors the curated built-in renderer set. */
export const RENDERER_FAMILY: Readonly<Record<string, GaugeFamily>> = {
  'analog-dial': 'circular',
  tach: 'circular',
  'arc-sweep': 'circular',
  round: 'circular',
  'fuel-meter': 'circular',
  'h-bar': 'bars',
  'v-bar': 'bars',
  'segmented-bar': 'bars',
  'digital-readout': 'readout',
  trend: 'timeseries',
  histogram: 'timeseries',
  led: 'indicator',
};

/** Family for a renderer id; unknown ids (custom renderers) → circular. */
export function familyOfRenderer(rendererId: string): GaugeFamily {
  return RENDERER_FAMILY[rendererId] ?? 'circular';
}

const SANS = 'IBM Plex Sans';
const MONO = 'IBM Plex Mono';

const basePalette: ResolvedStyle['palette'] = {
  face: '#14181f',
  faceAccent: '#1d232e',
  needle: '#e2e8f0',
  hub: '#3a4150',
  trim: '#94a3b8',
  label: '#cbd5e1',
  value: '#e2e8f0',
  warn: '#eab308',
  crit: '#ef4444',
  plate: '#0b0e13',
  glow: '#ff2d55',
};

const sansFont: ResolvedStyle['labels']['font'] = {
  family: SANS,
  weight: 500,
  italic: false,
  tracking: 0,
};

const monoFont: ResolvedStyle['readout']['font'] = {
  family: MONO,
  weight: 600,
  italic: false,
  tracking: 0,
};

/**
 * Built-in default style per family. These are deliberately conservative —
 * dark, high-contrast at a glance, no flourish that a designer would have
 * to undo — because every unspecified gauge field lands here.
 */
export const FAMILY_STYLE_DEFAULTS: Readonly<Record<GaugeFamily, ResolvedStyle>> = {
  circular: {
    palette: basePalette,
    face: { material: 'gradient', radius: 0.5, inset: 0.02, image: null },
    bezel: { style: 'metallic', width: 0.08, highlight: true },
    ticks: { major: 10, minorPerMajor: 4, length: 0.1, width: 0.02, placement: 'inside', skipSmall: true },
    labels: { font: sansFont, size: 0.1, rotation: 0 },
    needle: { shape: 'blade', length: 0.85, width: 0.04, taper: 0.6, hubRadius: 0.1, glow: 0.35, shadow: true, image: null },
    readout: { font: monoFont, size: 0.16, tabular: true, plate: true, plateRadius: 0.2, unitInline: true, align: 'center' },
    title: { font: sansFont, size: 0.13, transform: 'upper', position: 'auto' },
    zones: { width: 0.06, inset: 0.04, opacity: 1, roundedCaps: false },
    lamp: { onImage: null, offImage: null, fit: 'contain', glow: 0, offDim: 0.35, label: true, value: true, textOnly: false },
    dial: { startDeg: null, sweepDeg: null },
    effects: { outerShadow: 0.5, reflection: false, vignette: false, textShadow: true, textOutline: false },
  },
  bars: {
    palette: basePalette,
    face: { material: 'gradient', radius: 0.18, inset: 0.02, image: null },
    bezel: { style: 'flat', width: 0.02, highlight: false },
    ticks: { major: 10, minorPerMajor: 0, length: 0.08, width: 0.02, placement: 'outside', skipSmall: true },
    labels: { font: sansFont, size: 0.1, rotation: 0 },
    needle: { shape: 'blade', length: 1, width: 0.06, taper: 0, hubRadius: 0, glow: 0.2, shadow: false, image: null },
    readout: { font: monoFont, size: 0.24, tabular: true, plate: false, plateRadius: 0.15, unitInline: true, align: 'center' },
    title: { font: sansFont, size: 0.14, transform: 'upper', position: 'auto' },
    zones: { width: 0.15, inset: 0.02, opacity: 1, roundedCaps: true },
    lamp: { onImage: null, offImage: null, fit: 'contain', glow: 0, offDim: 0.35, label: true, value: true, textOnly: false },
    dial: { startDeg: null, sweepDeg: null },
    effects: { outerShadow: 0.35, reflection: false, vignette: false, textShadow: false, textOutline: false },
  },
  readout: {
    palette: basePalette,
    face: { material: 'flat', radius: 0.12, inset: 0.02, image: null },
    bezel: { style: 'none', width: 0, highlight: false },
    ticks: { major: 0, minorPerMajor: 0, length: 0, width: 0, placement: 'inside', skipSmall: true },
    labels: { font: sansFont, size: 0.1, rotation: 0 },
    needle: { shape: 'dot', length: 0, width: 0, taper: 0, hubRadius: 0, glow: 0, shadow: false, image: null },
    readout: { font: monoFont, size: 0.42, tabular: true, plate: true, plateRadius: 0.15, unitInline: true, align: 'center' },
    title: { font: sansFont, size: 0.12, transform: 'upper', position: 'top' },
    zones: { width: 0, inset: 0, opacity: 1, roundedCaps: false },
    lamp: { onImage: null, offImage: null, fit: 'contain', glow: 0, offDim: 0.35, label: true, value: true, textOnly: false },
    dial: { startDeg: null, sweepDeg: null },
    effects: { outerShadow: 0.4, reflection: false, vignette: false, textShadow: true, textOutline: false },
  },
  timeseries: {
    palette: basePalette,
    face: { material: 'flat', radius: 0.1, inset: 0.02, image: null },
    bezel: { style: 'none', width: 0, highlight: false },
    ticks: { major: 4, minorPerMajor: 0, length: 0.06, width: 0.02, placement: 'inside', skipSmall: true },
    labels: { font: sansFont, size: 0.09, rotation: 0 },
    needle: { shape: 'dot', length: 0, width: 0, taper: 0, hubRadius: 0, glow: 0.5, shadow: false, image: null },
    readout: { font: monoFont, size: 0.14, tabular: true, plate: false, plateRadius: 0.1, unitInline: true, align: 'right' },
    title: { font: sansFont, size: 0.12, transform: 'upper', position: 'top' },
    zones: { width: 0, inset: 0, opacity: 0.25, roundedCaps: true },
    lamp: { onImage: null, offImage: null, fit: 'contain', glow: 0, offDim: 0.35, label: true, value: true, textOnly: false },
    dial: { startDeg: null, sweepDeg: null },
    effects: { outerShadow: 0.3, reflection: false, vignette: false, textShadow: false, textOutline: false },
  },
  indicator: {
    palette: basePalette,
    face: { material: 'flat', radius: 0.5, inset: 0.02, image: null },
    bezel: { style: 'none', width: 0, highlight: false },
    ticks: { major: 0, minorPerMajor: 0, length: 0, width: 0, placement: 'inside', skipSmall: true },
    labels: { font: sansFont, size: 0.12, rotation: 0 },
    needle: { shape: 'dot', length: 0, width: 0, taper: 0, hubRadius: 0, glow: 0.6, shadow: false, image: null },
    readout: { font: sansFont, size: 0.3, tabular: false, plate: false, plateRadius: 0, unitInline: true, align: 'center' },
    title: { font: sansFont, size: 0.12, transform: 'upper', position: 'auto' },
    zones: { width: 0, inset: 0, opacity: 1, roundedCaps: false },
    lamp: { onImage: null, offImage: null, fit: 'contain', glow: 0, offDim: 0.35, label: true, value: true, textOnly: false },
    dial: { startDeg: null, sweepDeg: null },
    effects: { outerShadow: 0.4, reflection: false, vignette: false, textShadow: false, textOutline: false },
  },
};
