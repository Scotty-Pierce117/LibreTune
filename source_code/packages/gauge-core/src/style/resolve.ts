/**
 * Style/motion cascade resolver.
 *
 * Turns a gauge's *partials* into the concrete `ResolvedStyle` /
 * `ResolvedMotion` the renderers consume, by layering — least to most
 * specific:
 *
 *   family default → app default → dashboard default → motion preset →
 *   gauge file → instance override
 *
 * The preset sits directly beneath the gauge's explicit fields (not
 * beneath the app defaults): a gauge that says `preset: "racing"` still
 * races when the app-wide default is `analog` — the gauge's choice is
 * intent, the app layer is only a fallback.
 *
 * Alongside the resolved values, the merge records **provenance**: for
 * every field that some layer actually set, which layer set it
 * (`gauge`, `preset`, `dashboard`, …). Fields absent from provenance are
 * family defaults. That's what the designer's "overridden at: gauge file"
 * badges read, and what makes "why does this look like that?" answerable.
 */

import type { DashDefaults } from '../generated/DashDefaults';
import type { GaugeFile } from '../generated/GaugeFile';
import type { GaugeInstance } from '../generated/GaugeInstance';
import type { MotionModel } from '../generated/MotionModel';
import type { MotionSpec } from '../generated/MotionSpec';
import type { StyleTokens } from '../generated/StyleTokens';
import { FEEL_PRESETS, FAMILY_MOTION_DEFAULTS, feelPreset } from '../motion/presets';
import type { ResolvedElementMotion, ResolvedMotion } from '../motion/types';
import { FAMILY_STYLE_DEFAULTS, familyOfRenderer } from './families';
import type { ResolvedFont, ResolvedStyle } from './types';

/** Which layer a field value came from, most-specific last. */
export type CascadeLayer = 'family' | 'app' | 'dashboard' | 'preset' | 'gauge' | 'instance';

/** Per-field provenance: `"palette.needle" -> "gauge"`. */
export type Provenance = Record<string, CascadeLayer>;

/** A cascade layer carrying optional style/motion partials. */
export interface LayerDefaults {
  style?: StyleTokens | null;
  motion?: MotionSpec | null;
}

/** Everything the resolver needs to resolve one gauge instance. */
export interface CascadeInput {
  /** The gauge file being rendered (style + motion partials, renderer id). */
  gauge: GaugeFile;
  /** App-level defaults (Gauge Studio → Defaults). */
  appDefaults?: LayerDefaults | null;
  /** Dashboard-level defaults from the `.ltdash` file. */
  dashboardDefaults?: DashDefaults | null;
  /** This instance's overrides (per placement). */
  instance?: Pick<GaugeInstance, 'style_overrides' | 'motion_overrides'> | null;
  /** Resolve user-defined motion presets; built-ins are always available. */
  presetResolver?: (id: string) => MotionSpec | undefined;
}

export interface MotionDiagnostic {
  code: 'unknown_preset' | 'unknown_model';
  message: string;
}

// --- merge -----------------------------------------------------------------

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Deep-merge `overlay` into `target`, recording which layer set each leaf.
 * `null`/`undefined` mean "not specified" and never overwrite (the format
 * uses nulls for absent optional fields). Arrays are leaves (style has
 * none today; motion has none — this keeps the rule future-proof).
 */
function mergeInto(
  target: Record<string, unknown>,
  overlay: unknown,
  layer: CascadeLayer,
  provenance: Provenance,
  path = '',
): void {
  if (!isPlainObject(overlay)) return;
  for (const [key, value] of Object.entries(overlay)) {
    if (value === null || value === undefined) continue;
    const fieldPath = path ? `${path}.${key}` : key;
    if (isPlainObject(value)) {
      const existing = target[key];
      const child = isPlainObject(existing) ? existing : (target[key] = {} as Record<string, unknown>);
      mergeInto(child as Record<string, unknown>, value, layer, provenance, fieldPath);
    } else {
      target[key] = value;
      provenance[fieldPath] = layer;
    }
  }
}

/**
 * Run a layer stack through one merge pass. `base` (the family default) is
 * the starting point and is NOT recorded in provenance — fields absent from
 * provenance are family defaults by definition.
 */
function mergeLayers(
  layers: ReadonlyArray<readonly [CascadeLayer, unknown]>,
  base: Record<string, unknown> = {},
): { merged: Record<string, unknown>; provenance: Provenance } {
  const merged: Record<string, unknown> = deepClone(base);
  const provenance: Provenance = {};
  for (const [layer, partial] of layers) {
    mergeInto(merged, partial, layer, provenance);
  }
  return { merged, provenance };
}

/** Deep clone of JSON-safe data (all cascade inputs are JSON-shaped). */
function deepClone<T>(value: T): T {
  return value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);
}

// --- primitives ------------------------------------------------------------

function section(merged: Record<string, unknown>, key: string): Record<string, unknown> {
  const v = merged[key];
  return isPlainObject(v) ? v : {};
}

function str(v: unknown, fallback: string): string {
  return typeof v === 'string' ? v : fallback;
}

function num(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function optNum(v: unknown, fallback: number | null): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function bool(v: unknown, fallback: boolean): boolean {
  return typeof v === 'boolean' ? v : fallback;
}

function oneOf<T extends string>(v: unknown, allowed: readonly T[], fallback: T): T {
  return typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
}

function font(
  rec: Record<string, unknown> | undefined,
  fallback: ResolvedFont,
): ResolvedFont {
  const f = rec ?? {};
  return {
    family: str(f.family, fallback.family),
    weight: num(f.weight, fallback.weight),
    italic: bool(f.italic, fallback.italic),
    tracking: num(f.tracking, fallback.tracking),
  };
}

function imageId(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null;
}

// --- motion ----------------------------------------------------------------

const MOTION_MODELS = ['instant', 'ema', 'spring'] as const;

/** Conservative fallback for any field no layer provided (Phase-0 feel). */
const MOTION_FALLBACKS: ResolvedElementMotion = {
  model: 'ema',
  tauMs: 120,
  stiffness: 300,
  dampingRatio: 1,
  riseScale: 1,
  fallScale: 1,
  maxSlew: null,
  deadband: 0,
  jitter: 0,
};

const SPIKE_FALLBACKS = { enabled: false, fraction: 0.15, holdMs: 400 };

/** Blink fallback: a lamp that is not told to blink does not blink. */
const BLINK_FALLBACKS = { enabled: false, periodMs: 500, duty: 0.5, phaseMs: 0 };

function canonBlink(rec: Record<string, unknown>): ResolvedMotion['blink'] {
  return {
    enabled: bool(rec.enabled, BLINK_FALLBACKS.enabled),
    // A zero period would divide by zero in the phase calculation.
    periodMs: Math.max(1, num(rec.period_ms, BLINK_FALLBACKS.periodMs)),
    duty: Math.min(1, Math.max(0, num(rec.duty, BLINK_FALLBACKS.duty))),
    phaseMs: Math.max(0, num(rec.phase_ms, BLINK_FALLBACKS.phaseMs)),
  };
}

function canonElement(
  rec: Record<string, unknown>,
  base: ResolvedElementMotion,
  diagnostics: MotionDiagnostic[],
): ResolvedElementMotion {
  const modelRaw = rec.model;
  let model: MotionModel = base.model;
  if (modelRaw !== undefined && modelRaw !== null) {
    if (typeof modelRaw === 'string' && (MOTION_MODELS as readonly string[]).includes(modelRaw)) {
      model = modelRaw as MotionModel;
    } else {
      diagnostics.push({
        code: 'unknown_model',
        message: `Unknown motion model "${String(modelRaw)}" — falling back to "${base.model}".`,
      });
    }
  }
  return {
    model,
    tauMs: num(rec.tau_ms, base.tauMs),
    stiffness: num(rec.stiffness, base.stiffness),
    dampingRatio: num(rec.damping_ratio, base.dampingRatio),
    riseScale: num(rec.rise_scale, base.riseScale),
    fallScale: num(rec.fall_scale, base.fallScale),
    maxSlew: optNum(rec.max_slew, base.maxSlew),
    deadband: num(rec.deadband, base.deadband),
    jitter: num(rec.jitter, base.jitter),
  };
}

function canonSpike(rec: Record<string, unknown>): ResolvedMotion['spike'] {
  return {
    enabled: bool(rec.enabled, SPIKE_FALLBACKS.enabled),
    fraction: num(rec.fraction, SPIKE_FALLBACKS.fraction),
    holdMs: num(rec.hold_ms, SPIKE_FALLBACKS.holdMs),
  };
}

export interface ResolvedMotionResult {
  motion: ResolvedMotion;
  provenance: Provenance;
  diagnostics: MotionDiagnostic[];
}

/**
 * Resolve a gauge's motion. Presets are resolved from the gauge layer's
 * `preset` id (built-ins first, then `presetResolver`).
 */
export function resolveMotion(input: CascadeInput): ResolvedMotionResult {
  const diagnostics: MotionDiagnostic[] = [];
  const family = familyOfRenderer(input.gauge.renderer.id);
  const gaugeMotion = (input.gauge.motion ?? {}) as MotionSpec;

  let presetSpec: MotionSpec | undefined;
  const presetId = gaugeMotion.preset ?? undefined;
  if (presetId) {
    presetSpec = input.presetResolver?.(presetId) ?? feelPreset(presetId)?.spec;
    if (!presetSpec) {
      diagnostics.push({
        code: 'unknown_preset',
        message: `Unknown motion preset "${presetId}" — ignoring it (known: ${FEEL_PRESETS.map((p) => p.id).join(', ')}).`,
      });
    }
  }

  const { merged, provenance } = mergeLayers(
    [
      ['app', input.appDefaults?.motion],
      ['dashboard', input.dashboardDefaults?.motion],
      ['preset', presetSpec],
      ['gauge', gaugeMotion],
      ['instance', input.instance?.motion_overrides],
    ],
    FAMILY_MOTION_DEFAULTS[family] as unknown as Record<string, unknown>,
  );

  const base = canonElement(
    merged,
    // The fallback model is the family's own model — an invalid string in
    // a gauge file must not silently downgrade a dial to EMA.
    { ...MOTION_FALLBACKS, model: oneOf(FAMILY_MOTION_DEFAULTS[family].model, MOTION_MODELS, 'ema') },
    diagnostics,
  );
  const elementsRec = section(merged, 'elements');
  const resolveSlot = (name: 'needle' | 'value' | 'bar' | 'zone'): ResolvedElementMotion => {
    const rec = elementsRec[name];
    return isPlainObject(rec) ? canonElement(rec, base, diagnostics) : base;
  };

  const spikeRec = section(merged, 'spike');
  const motion: ResolvedMotion = {
    ...base,
    spike: canonSpike(spikeRec),
    blink: canonBlink(section(merged, 'blink')),
    refreshHz: optNum(merged.refresh_hz, null),
    elements: {
      needle: resolveSlot('needle'),
      value: resolveSlot('value'),
      bar: resolveSlot('bar'),
      zone: resolveSlot('zone'),
    },
  };

  return { motion, provenance, diagnostics };
}

// --- style -----------------------------------------------------------------

export interface ResolvedStyleResult {
  style: ResolvedStyle;
  provenance: Provenance;
}

/** Resolve a gauge's style tokens against the family default. */
export function resolveStyle(input: CascadeInput): ResolvedStyleResult {
  const family = familyOfRenderer(input.gauge.renderer.id);
  const fallback = FAMILY_STYLE_DEFAULTS[family];

  const { merged, provenance } = mergeLayers([
    ['app', input.appDefaults?.style],
    ['dashboard', input.dashboardDefaults?.style],
    ['gauge', input.gauge.style],
    ['instance', input.instance?.style_overrides],
  ]);

  const palette = section(merged, 'palette');
  const face = section(merged, 'face');
  const bezel = section(merged, 'bezel');
  const ticks = section(merged, 'ticks');
  const labels = section(merged, 'labels');
  const needle = section(merged, 'needle');
  const readout = section(merged, 'readout');
  const title = section(merged, 'title');
  const zones = section(merged, 'zones');
  const lamp = section(merged, 'lamp');
  const dial = section(merged, 'dial');
  const effects = section(merged, 'effects');

  const style: ResolvedStyle = {
    palette: {
      face: str(palette.face, fallback.palette.face),
      faceAccent: str(palette.face_accent, fallback.palette.faceAccent),
      needle: str(palette.needle, fallback.palette.needle),
      hub: str(palette.hub, fallback.palette.hub),
      trim: str(palette.trim, fallback.palette.trim),
      label: str(palette.label, fallback.palette.label),
      value: str(palette.value, fallback.palette.value),
      warn: str(palette.warn, fallback.palette.warn),
      crit: str(palette.crit, fallback.palette.crit),
      plate: str(palette.plate, fallback.palette.plate),
      glow: str(palette.glow, fallback.palette.glow),
    },
    face: {
      material: oneOf(face.material, ['flat', 'gradient', 'brushed', 'carbon', 'matte', 'image'], fallback.face.material),
      radius: num(face.radius, fallback.face.radius),
      inset: num(face.inset, fallback.face.inset),
      image: imageId(face.image),
    },
    bezel: {
      style: oneOf(bezel.style, ['flat', 'metallic', 'double', 'none'], fallback.bezel.style),
      width: num(bezel.width, fallback.bezel.width),
      highlight: bool(bezel.highlight, fallback.bezel.highlight),
    },
    ticks: {
      major: num(ticks.major, fallback.ticks.major),
      minorPerMajor: num(ticks.minor_per_major, fallback.ticks.minorPerMajor),
      length: num(ticks.length, fallback.ticks.length),
      width: num(ticks.width, fallback.ticks.width),
      placement: oneOf(ticks.placement, ['inside', 'outside'], fallback.ticks.placement),
      skipSmall: bool(ticks.skip_small, fallback.ticks.skipSmall),
    },
    labels: {
      font: font(isPlainObject(labels.font) ? labels.font : undefined, fallback.labels.font),
      size: num(labels.size, fallback.labels.size),
      rotation: num(labels.rotation, fallback.labels.rotation),
    },
    needle: {
      shape: oneOf(needle.shape, ['blade', 'tapered', 'sword', 'dot', 'image'], fallback.needle.shape),
      length: num(needle.length, fallback.needle.length),
      width: num(needle.width, fallback.needle.width),
      taper: num(needle.taper, fallback.needle.taper),
      hubRadius: num(needle.hub_radius, fallback.needle.hubRadius),
      glow: num(needle.glow, fallback.needle.glow),
      shadow: bool(needle.shadow, fallback.needle.shadow),
      image: imageId(needle.image),
    },
    readout: {
      font: font(isPlainObject(readout.font) ? readout.font : undefined, fallback.readout.font),
      size: num(readout.size, fallback.readout.size),
      tabular: bool(readout.tabular, fallback.readout.tabular),
      plate: bool(readout.plate, fallback.readout.plate),
      plateRadius: num(readout.plate_radius, fallback.readout.plateRadius),
      unitInline: bool(readout.unit_inline, fallback.readout.unitInline),
      align: oneOf(readout.align, ['left', 'center', 'right'], fallback.readout.align),
    },
    title: {
      font: font(isPlainObject(title.font) ? title.font : undefined, fallback.title.font),
      size: num(title.size, fallback.title.size),
      transform: oneOf(title.transform, ['upper', 'as_is'], fallback.title.transform),
      position: oneOf(title.position, ['auto', 'top', 'bottom'], fallback.title.position),
    },
    zones: {
      width: num(zones.width, fallback.zones.width),
      inset: num(zones.inset, fallback.zones.inset),
      opacity: num(zones.opacity, fallback.zones.opacity),
      roundedCaps: bool(zones.rounded_caps, fallback.zones.roundedCaps),
    },
    lamp: {
      onImage: imageId(lamp.on_image),
      offImage: imageId(lamp.off_image),
      fit: oneOf(lamp.fit, ['contain', 'cover', 'fill'], fallback.lamp.fit),
      glow: num(lamp.glow, fallback.lamp.glow),
      offDim: num(lamp.off_dim, fallback.lamp.offDim),
      label: bool(lamp.label, fallback.lamp.label),
      value: bool(lamp.value, fallback.lamp.value),
      textOnly: bool(lamp.text_only, fallback.lamp.textOnly),
    },
    dial: {
      // Structural, not cosmetic: keep null when no layer set it so the
      // renderer's own geometry stays authoritative.
      startDeg: optNum(dial.start_deg, fallback.dial.startDeg),
      sweepDeg: optNum(dial.sweep_deg, fallback.dial.sweepDeg),
    },
    effects: {
      outerShadow: num(effects.outer_shadow, fallback.effects.outerShadow),
      reflection: bool(effects.reflection, fallback.effects.reflection),
      vignette: bool(effects.vignette, fallback.effects.vignette),
      textShadow: bool(effects.text_shadow, fallback.effects.textShadow),
      textOutline: bool(effects.text_outline, fallback.effects.textOutline),
    },
  };

  return { style, provenance };
}

// --- aggregate -------------------------------------------------------------

export interface ResolvedGauge {
  style: ResolvedStyle;
  motion: ResolvedMotion;
  styleProvenance: Provenance;
  motionProvenance: Provenance;
  diagnostics: MotionDiagnostic[];
}

/** Resolve style and motion together — the one call a gauge host makes. */
export function resolveGauge(input: CascadeInput): ResolvedGauge {
  const styleResult = resolveStyle(input);
  const motionResult = resolveMotion(input);
  return {
    style: styleResult.style,
    motion: motionResult.motion,
    styleProvenance: styleResult.provenance,
    motionProvenance: motionResult.provenance,
    diagnostics: motionResult.diagnostics,
  };
}
