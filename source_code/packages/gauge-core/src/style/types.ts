/**
 * Resolved style model — the concrete values renderers draw from.
 *
 * Gauge files carry *partial* `StyleTokens`; the cascade fills them in
 * (`resolveStyle`) and projects the result into these shapes. Every field
 * here is present and concrete: renderers never branch on `undefined`,
 * never re-implement a fallback, and a family default change propagates to
 * every gauge that didn't override it.
 *
 * Colors are CSS strings (the format's one color vocabulary).
 */

import type { FaceMaterial } from '../generated/FaceMaterial';
import type { BezelKind } from '../generated/BezelKind';
import type { ImageFit } from '../generated/ImageFit';
import type { NeedleShape } from '../generated/NeedleShape';
import type { TickLabelPlacement } from '../generated/TickLabelPlacement';
import type { TitlePosition } from '../generated/TitlePosition';
import type { TitleTransform } from '../generated/TitleTransform';
import type { TextAlign } from '../generated/TextAlign';

export interface ResolvedPalette {
  /** Gauge face / panel background. */
  face: string;
  /** Face accent for gradients and inset edges. */
  faceAccent: string;
  /** Needle, bar fill, or primary line. */
  needle: string;
  /** Needle hub / center cap. */
  hub: string;
  /** Tick marks and structural lines. */
  trim: string;
  /** Static text (titles, tick labels). */
  label: string;
  /** Live value text. */
  value: string;
  /** Warning zone / state. */
  warn: string;
  /** Critical zone / state. */
  crit: string;
  /** Readout plate backdrop. */
  plate: string;
  /** Glow (needle tip, live dot). */
  glow: string;
}

export interface ResolvedFont {
  family: string;
  /** CSS weight (100..900). */
  weight: number;
  italic: boolean;
  /** Letter spacing in ems. */
  tracking: number;
}

export interface ResolvedStyle {
  palette: ResolvedPalette;
  face: {
    material: FaceMaterial;
    /** Corner rounding, fraction of half the short edge. */
    radius: number;
    /** Inset from the component box, fraction of the short edge. */
    inset: number;
    image: string | null;
  };
  bezel: {
    style: BezelKind;
    /** Width, fraction of face radius. */
    width: number;
    highlight: boolean;
  };
  ticks: {
    major: number;
    minorPerMajor: number;
    /** Tick length, fraction of face radius. */
    length: number;
    /** Tick width, fraction of face radius. */
    width: number;
    placement: TickLabelPlacement;
    skipSmall: boolean;
  };
  labels: {
    font: ResolvedFont;
    /** Font size, fraction of face radius. */
    size: number;
    /** Rotation in degrees (bar-style renderers). */
    rotation: number;
  };
  needle: {
    shape: NeedleShape;
    /** Length, fraction of face radius. */
    length: number;
    /** Width at the base, fraction of face radius. */
    width: number;
    /** Thinning from base to tip (0..1). */
    taper: number;
    /** Hub radius, fraction of face radius. */
    hubRadius: number;
    /** Glow strength (0..1). */
    glow: number;
    shadow: boolean;
    image: string | null;
  };
  readout: {
    font: ResolvedFont;
    /** Font size, fraction of face radius / short edge. */
    size: number;
    tabular: boolean;
    plate: boolean;
    plateRadius: number;
    unitInline: boolean;
    align: TextAlign;
  };
  title: {
    font: ResolvedFont;
    /** Font size, fraction of face radius. */
    size: number;
    transform: TitleTransform;
    position: TitlePosition;
  };
  zones: {
    /** Arc/segment width, fraction of face radius. */
    width: number;
    /** Inset from the face edge. */
    inset: number;
    opacity: number;
    roundedCaps: boolean;
  };
  /**
   * Indicator lamp artwork and placement. A lamp is a stateful element: the
   * host swaps `onImage`/`offImage` as the channel crosses `data.on_when`.
   * With neither image set the `led` renderer draws its procedural lamp,
   * which is what every pre-artwork gauge expects.
   */
  lamp: {
    /** Asset id of the lit state, or null for the procedural lamp. */
    onImage: string | null;
    /** Asset id of the unlit state. */
    offImage: string | null;
    fit: ImageFit;
    /** Halo strength around the lit image, 0..1; colour from `palette.glow`. */
    glow: number;
    /**
     * Opacity used when the off state has no dedicated image and the lit art
     * is substituted for it, 0..1. Ignored when `offImage` is present — that
     * artwork already encodes how "off" looks.
     */
    offDim: number;
    /** Draw the gauge name under the lamp. */
    label: boolean;
    /** Draw the live channel value under the lamp. */
    value: boolean;
    /**
     * Draw the gauge name *as* the lamp (a printed word tell-tale), with no
     * lens and no artwork. Mutually exclusive with `onImage`/`offImage`.
     */
    textOnly: boolean;
  };
  /**
   * Dial clocking, in degrees clockwise from 12 o'clock. `null` means "the
   * renderer decides" — a gauge that never set the token keeps the built-in
   * geometry it had before the token existed.
   */
  dial: {
    startDeg: number | null;
    sweepDeg: number | null;
  };
  effects: {
    /** Outer drop shadow strength (0 = off). */
    outerShadow: number;
    reflection: boolean;
    vignette: boolean;
    textShadow: boolean;
    textOutline: boolean;
  };
}
