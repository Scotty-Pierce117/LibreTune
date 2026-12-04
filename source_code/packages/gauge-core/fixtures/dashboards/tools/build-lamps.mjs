/**
 * Build the indicator lamps for the reference clusters.
 *
 * Each lamp in the reference dashes was previously painted into a full-page
 * "shell" gauge with no `drawDynamic`, bound to a placeholder channel — so it
 * was frozen in whatever state the painter drew. This script moves every
 * tell-tale out of the shell and into its own `led` gauge with two pieces of
 * artwork (lit / unlit), a real channel binding and, where the reference has
 * them, a blink.
 *
 * Run from the repository root:
 *
 *   node packages/gauge-core/fixtures/dashboards/tools/build-lamps.mjs
 *
 * Output is idempotent: ids are derived from the cluster + lamp key, so
 * re-running rewrites the same files with the same ULIDs and the same
 * dashboard placements.
 *
 * Artwork rules (they are checked by `validateAssets`):
 *   - inline SVG only, no script, no event handlers, no external references;
 *   - no OEM wordmarks, logos or traced artwork — the pictograms below are
 *     original primitives.
 *
 * Housings differ per cluster. The S2000 prints each tell-tale bare on the
 * black mask (with a tight bloom); the Integrale has real tinted lenses, so its
 * lamps get a gasket + flat glass and no halo. See `lampSvg`.
 */

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');

/** Crockford base32: no I, L, O or U. */
const ULID_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Deterministic, validator-legal ULID for one lamp. */
function lampId(cluster, key) {
  const digest = createHash('sha256').update(`${cluster}:${key}`).digest();
  let out = '01JG';
  for (let i = 0; i < 22; i += 1) out += ULID_ALPHABET[digest[i] % 32];
  return out;
}

// ---------------------------------------------------------------------------
// Pictograms — drawn in the ink colour on a ~100-unit natural grid
// ---------------------------------------------------------------------------

/**
 * One stroked path. `k` is the halo pass's weight multiplier: the same glyph
 * is emitted a second time, wider and faint, to give a bare pictogram the soft
 * shadow its LED casts on the panel. Nothing else needs to know about it.
 */
const rounded = (v) => Math.round(v * 100) / 100;
const stroke = (d, c, w = 8, k = 1) =>
  `<path d="${d}" fill="none" stroke="${c}" stroke-width="${rounded(w * k)}" stroke-linecap="round" stroke-linejoin="round"/>`;

/**
 * The pictograms. Each is drawn on its own natural grid (declared in
 * `GLYPH_BOX`), touched up against the reference photo crops: outline icons
 * (battery, oil, engine, ABS, fog lamps) stay outlined, the occupant and car
 * tell-tales are solid, and the two car icons are silhouettes rather than
 * wireframes. The lamp's `ink` size says how large that natural box must land
 * inside the lamp box, so a glyph's proportions and its printed size are
 * independent of each other.
 */
const GLYPHS = {
  /** Oil can, tilted: low flat-bottomed body, cap at the left, spout rising to
   *  the right and a drop falling from its tip (natural 93 x 36, wide and low:
   *  the body is a little over half the glyph's width, as printed). */
  oil: (c, _dir, k) =>
    stroke('M3 26H22l8-6h22v10a7 7 0 0 1-7 7H10a7 7 0 0 1-7-7z', c, 5, k) +
    stroke('M10 26v-9h13v9', c, 5, k) +
    stroke('M53 25L84 9', c, 6, k) +
    `<path d="M88 14c-4 6-5 10 0 10s4-4 0-10z" fill="${c}"/>`,
  /** Battery: wide case, two terminals on the lid, `−` and `+` printed inside
   *  (natural 100 x 62, the case filling the lower two thirds). */
  battery: (c, _dir, k) =>
    stroke('M2 16h96v48H2z', c, 6, k) +
    `<rect x="12" y="3" width="20" height="13" rx="2" fill="${c}"/>` +
    `<rect x="68" y="3" width="20" height="13" rx="2" fill="${c}"/>` +
    stroke('M14 44h20', c, 6, k) +
    stroke('M64 44h24M76 32v24', c, 6, k),
  /** Check engine: horizontal side-profile block (cam cover, right-hand probe,
   *  lower-right foot) with the detached bracket stub on the left. */
  engine: (c, _dir, k) =>
    stroke('M2 26h9M2 26v20M2 46h9', c, 5, k) +
    stroke('M14 26h13V8h28v8h12v12h12v14H67v5H57v12H14z', c, 5, k),
  /** Warning triangle: nested double outline, exclamation omitted. */
  triangle: (c, _dir, k) =>
    stroke('M50 16L88 78H12z', c, 7, k) +
    stroke('M50 34L74 70H26z', c, 5, k),
  /** Brake: parentheses around an exclamation bar. */
  brake: (c, _dir, k) =>
    stroke('M30 26a28 28 0 0 0 0 48', c, 7, k) +
    stroke('M70 26a28 28 0 0 1 0 48', c, 7, k) +
    `<rect x="47" y="30" width="6" height="24" rx="3" fill="${c}"/>` +
    `<circle cx="50" cy="64" r="4" fill="${c}"/>`,
  /** Pad wear: a disc ringed by four broken wear arcs. */
  pad: (c, _dir, k) =>
    stroke('M50 34a16 16 0 1 1 0 32 16 16 0 0 1 0-32z', c, 6, k) +
    `<circle cx="50" cy="50" r="27" fill="none" stroke="${c}" stroke-width="${rounded(6 * k)}" stroke-dasharray="13 29.4"/>`,
  /** Coolant: thermometer with a filled bulb and wavy coolant lines. Wide and
   *  low in print (about 30 x 23 page px), so the waves run nearly the full
   *  natural width instead of a small pair under the bulb. */
  thermo: (c, _dir, k) =>
    stroke('M36 8h9v34h-9z', c, 5, k) +
    `<circle cx="40.5" cy="52" r="11" fill="${c}"/>` +
    stroke('M56 15h20M56 27h14M56 39h20', c, 5, k) +
    stroke('M8 66q7-6 14 0t14 0t14 0t14 0t14 0t14 0M8 73q7-6 14 0t14 0t14 0t14 0t14 0t14 0', c, 4.2, k),
  /** Upright thermometer for the small keystone lamps (the recess prints a
   *  tall, narrow coolant icon, unlike the wide lens glyph above). */
  thermoTall: (c, _dir, k) =>
    stroke('M46 22h8v38h-8z', c, 6, k) +
    `<circle cx="50" cy="70" r="12" fill="${c}"/>` +
    stroke('M64 32h12M64 46h8M64 60h12', c, 5, k) +
    stroke('M26 88q7-5 14 0t14 0M26 94q7-5 14 0t14 0', c, 4, k),
  /** High beam: a filled "D" lens on the right with five beams to its left.
   *  Natural 100 x 56 — the lens is essentially square (as printed) and the
   *  beams are five thin bars, not a thick comb; ratio 55 x 31 page px. */
  beam: (c, _dir, k) =>
    stroke('M0 3h26M0 15.5h27M0 28h28M0 40.5h27M0 53h26', c, 5, k) +
    `<path d="M40 0h18c28 1 42 13 42 28s-14 27-42 28h-18z" fill="${c}"/>`,
  /** Low beam (dipped): two hollow lenses with rays fanning outward. */
  lowBeam: (c, _dir, k) =>
    `<ellipse cx="34" cy="50" rx="15" ry="14" fill="none" stroke="${c}" stroke-width="${rounded(4.5 * k)}" transform="rotate(-14 34 50)"/>` +
    `<ellipse cx="66" cy="50" rx="15" ry="14" fill="none" stroke="${c}" stroke-width="${rounded(4.5 * k)}" transform="rotate(14 66 50)"/>` +
    stroke('M16 34l-11-8M9 50h-9M16 66l-11 8M84 34l11-8M91 50h9M84 66l11 8', c, 6, k),
  /** Front fog: lens right, three beams and a serrated line to the left. */
  fogLamp: (c, _dir, k) =>
    `<path d="M62 22q24 4 24 28q0 24-24 28z" fill="none" stroke="${c}" stroke-width="${rounded(6 * k)}" stroke-linejoin="round"/>` +
    stroke('M22 32h30M18 50h34M22 68h30', c, 6, k) +
    stroke('M10 22l-5 8l5 8l-5 8l5 8l-5 8l5 8', c, 5, k),
  /** Rear fog: mirror of the front-fog lens, serration outboard right. */
  rearFog: (c, _dir, k) =>
    `<path d="M34 22q-24 4-24 28q0 24 24 28z" fill="none" stroke="${c}" stroke-width="${rounded(6 * k)}" stroke-linejoin="round"/>` +
    stroke('M46 32h30M44 50h34M46 68h30', c, 6, k) +
    stroke('M90 32l4 6l-4 6l4 6l-4 6', c, 5, k),
  /** Rear defrost: a screen with three internal wavy heater lines. */
  defrost: (c, _dir, k) =>
    `<rect x="12" y="28" width="76" height="48" rx="7" fill="none" stroke="${c}" stroke-width="${rounded(6 * k)}"/>` +
    stroke('M32 66c0-8 8-8 8-16s-8-8-8-16M50 66c0-8 8-8 8-16s-8-8-8-16M68 66c0-8 8-8 8-16s-8-8-8-16', c, 5, k),
  /** ABS: a thin elliptical ring inside two heavy parentheses that hug it,
   *  with the three letters filling the ring. Measured 57 x 44 page px, ring
   *  stroke ~4.5 px, parentheses ~5 px, letters ~26 x 20 px. */
  abs: (c, _dir, k) =>
    `<ellipse cx="50" cy="50" rx="38" ry="31" fill="none" stroke="${c}" stroke-width="${rounded(6.5 * k)}"/>` +
    stroke('M14 82a45 45 0 0 1 0-64', c, 8.5, k) +
    stroke('M86 82a45 45 0 0 0 0-64', c, 8.5, k) +
    stroke('M24 64l6-27l6 27M27 55h7', c, 5.5, k) +
    stroke('M41 37v27M41 37h4a6.5 6.5 0 0 1 0 13h-4M41 50h5a6.5 6.5 0 0 1 0 14h-5', c, 5.5, k) +
    stroke('M67 40h-7a4 4 0 0 0 0 8h4a4 4 0 0 1 0 9h-7', c, 5.5, k),
  /** Seat belt: a solid seated occupant whose strap is a **gap** punched
   *  through the silhouette (the panel shows through), never a dark stroke
   *  painted over it. The slot lives in `GLYPH_SLOT`. */
  belt: (c, _dir, k) =>
    `<path fill="${c}" d="` +
    'M50 3a15 15 0 1 0 0 30a15 15 0 0 0 0-30Z ' +
    'M34 32q14-6 28 2l4 10v34H32V42Z ' +
    'M30 44L4 68l9 8l16-16Z ' +
    'M60 46l17 18q4 6-4 9l-8 5l-13-13Z ' +
    'M32 76h24l-4 26H40Z ' +
    'M66 34h19v54H66Z' +
    '"/>',
  /** SRS: a solid occupant thrown back by the deploying bag. */
  srs: (c, _dir, k) =>
    `<circle cx="30" cy="42" r="20" fill="${c}"/>` +
    `<circle cx="66" cy="24" r="11" fill="${c}"/>` +
    `<path d="M52 36q10-1 12 10l-5 15H48q-4-14 4-25z" fill="${c}"/>` +
    `<path d="M48 61l-10 17l8 6l10-15z M58 61l8 17l-8 5l-8-13z" fill="${c}"/>` +
    `<path d="M74 28l16-11l5 7l-17 10z" fill="${c}"/>`,
  /** Door ajar: the car from behind, both doors swung open. */
  door: (c, _dir, k) =>
    `<path d="M30 32l7-12h26l7 12v62H30z M37 28h26v18H37z M37 78h26v9H37z" fill="${c}" fill-rule="evenodd"/>` +
    `<path d="M30 50L6 72l6 14l18-18z M70 50l24 22l-6 14l-18-18z" fill="${c}"/>`,
  /** Boot ajar: a car in profile with the rear hatch raised. */
  boot: (c, _dir, k) =>
    `<path d="M2 62q0-10 12-13l22-2l13-9h16l9 10l22 2q9 1 9 12z M20 62a7.5 7.5 0 1 0 15 0a7.5 7.5 0 1 0 -15 0Z M68 62a7.5 7.5 0 1 0 15 0a7.5 7.5 0 1 0 -15 0Z M40 48l13-6h9l2 6z" fill="${c}" fill-rule="evenodd"/>` +
    `<path d="M66 44L92 26l5 7L70 50Z" fill="${c}"/>`,
  /** `EX` as letter paths (white on a red lens, no font dependency). Natural
   *  ink about 78 x 42, printed ~20 x 10 page px — two wide condensed letters,
   *  not the tiny square monogram this used to be. */
  ex: (c, _dir, k) =>
    stroke('M10 6h30M10 6v38M10 25h24M10 44h30', c, 8, k) +
    stroke('M58 6l32 38M90 6l-32 38', c, 8, k),
  /** Plain lens, no pictogram (the round park-brake lamp). */
  lens: () => '',
  /** Turn arrow; `dir` mirrors it. `lip` paints a light edge on the lower
   *  right, the moulded cut-out's highlight. */
  arrow: (c, dir = 1, k, lip) =>
    arrowPath(c, dir, 50, -8, 50, 28, 9, lip, k),
  /** The S2000's chunky tell-tale arrow: taller head, short thick shaft, with
   *  the dark keyline the printed symbol carries. */
  arrowTall: (c, dir = 1, k, lip) =>
    arrowPath(c, dir, 50, -2, 50, 46, 22, lip, k, '#0b0c0c'),
};

/**
 * Holes punched through a glyph's silhouette. A seat belt's strap is not a dark
 * stroke painted over the occupant: the panel shows through it, so the strap is
 * a mask cut — the same path the black slash would have drawn, in the mask's
 * black. Returns null for every glyph that has no cut-outs.
 */
const GLYPH_SLOT = {
  belt: (_c, _dir, k) =>
    `<path d="M28 30L62 76" fill="none" stroke="#000" stroke-width="${rounded(7 * k)}" stroke-linecap="round"/>` +
    `<path d="M31 72H64" fill="none" stroke="#000" stroke-width="${rounded(6 * k)}" stroke-linecap="round"/>`,
};

/** A symmetric turn arrow: `tip` is the point, `back` the rear of the head,
 *  `tail` the far end of the shaft, `halfHead`/`halfShaft` the heights. */
function arrowPath(c, dir, tip, back, tail, halfHead, halfShaft, lip, k, keyline) {
  const x = (v) => 50 + dir * v;
  const d =
    `M${x(tip)} 50 L${x(back)} ${50 - halfHead} L${x(back)} ${50 - halfShaft} ` +
    `L${x(-tail)} ${50 - halfShaft} L${x(-tail)} ${50 + halfShaft} ` +
    `L${x(back)} ${50 + halfShaft} L${x(back)} ${50 + halfHead} Z`;
  return (
    (lip ? `<path d="${d}" fill="${lip}" transform="translate(${dir * 2} 2)"/>` : '') +
    `<path d="${d}" fill="${c}"${keyline ? ` stroke="${keyline}" stroke-width="${rounded(5 * k)}" stroke-linejoin="round"` : ''}/>`
  );
}

/**
 * Each glyph's natural ink box, in its own grid units. The lamp's `ink` size
 * is fitted to this box, so the box must stay tight around the drawn strokes.
 */
const GLYPH_BOX = {
  oil: [6, 8, 97, 42],
  battery: [1, 2, 99, 65],
  engine: [0, 5, 81, 62],
  triangle: [10, 14, 90, 80],
  brake: [15, 23, 85, 77],
  pad: [22, 22, 78, 78],
  thermo: [3, 3, 97, 75],
  thermoTall: [24, 20, 79, 97],
  beam: [0, 0, 100, 56],
  lowBeam: [0, 22, 100, 78],
  fogLamp: [4, 20, 90, 80],
  rearFog: [10, 20, 96, 80],
  defrost: [10, 26, 90, 78],
  abs: [0, 12, 97, 89],
  belt: [3, 1, 86, 103],
  srs: [9, 12, 92, 85],
  door: [4, 18, 96, 96],
  boot: [1, 25, 96, 70],
  ex: [5, 1, 95, 49],
  arrow: [0, 22, 100, 78],
  arrowTall: [0, 4, 100, 96],
};

/**
 * One lamp state as a self-contained SVG.
 *
 * Three housings, because the two clusters are physically different:
 *
 *  - `bare` — the pictogram alone on a transparent field. This is the S2000:
 *    its tell-tales are printed straight on the black panel, so a painted disc
 *    behind every icon would read as a row of buttons and leave 15 dark circles
 *    when off. The lit state adds a soft shadow on the strokes (a wider, faint
 *    second pass of the same glyph) plus the renderer's ink-tinted glow —
 *    never a bloom disc, which would put a lit grey circle behind a bare icon.
 *  - `glass` — an Integrale lens: a thin dark gasket, flat tinted glass, printed
 *    pictogram. The measured off tint is the artwork's `glassOff`; the lit
 *    state is the same lens backlit (`glassOn`). Flat and matte — the
 *    reference lenses have no dome, no sheen and no halo.
 *  - `lens` — the S2000's round park-brake lamp, the one genuine lens in that
 *    cluster: a hot centre fading to a red rim, no pictogram. Its bloom is
 *    real, so it keeps one.
 *
 * Both states keep identical geometry so the images swap without moving.
 * `inkFrac` gives the pictogram's printed size as a fraction of the lamp box;
 * without it the glyph keeps its natural size (`glass` lamps print smaller,
 * as the reference's lenses do).
 */
function lampSvg({ glyph, kind, lit, glassOn, glassOff, ink, inkOff, dir, inkFrac, lip }) {
  const g = GLYPHS[glyph] ?? GLYPHS.lens;
  const box = GLYPH_BOX[glyph] ?? [0, 0, 100, 100];
  // The reference's lens glyphs print with a hairline-ish stroke: scaling the
  // glyph 0.92 -> 0.70 already takes ~24 % off the printed width, so the
  // relative weight only comes down a little further (~35 % absolute).
  const weight = kind === 'glass' ? 0.92 : 1;
  const color = lit ? ink : inkOff;
  const body = g(color, dir, weight, lip);
  const halo = lit && kind === 'bare' && glyph !== 'lens' ? `<g opacity="0.13">${g(color, dir, weight * 1.75, lip)}</g>` : '';
  const slot = GLYPH_SLOT[glyph]?.(color, dir, weight) ?? '';
  const glass = lit ? glassOn : glassOff;

  // Fit the natural ink box to the lamp: either an explicit printed size or
  // the housing's default (bare pictograms print at 1:1, lens glyphs at 0.70).
  const boxW = box[2] - box[0];
  const boxH = box[3] - box[1];
  const scale = inkFrac
    ? Math.min((inkFrac[0] * 100) / boxW, (inkFrac[1] * 100) / boxH)
    : kind === 'glass'
      ? 0.70
      : 1.0;
  const tx = 50 - (scale * (box[0] + box[2])) / 2;
  const ty = 50 - (scale * (box[1] + box[3])) / 2;

  const bloom =
    lit && kind === 'lens' ? `<circle cx="50" cy="50" r="44" fill="url(#bloom)"/>` : '';

  // A thin gasket ring, a flat tinted glass and one soft bevel at the top —
  // no wide dark ring and no specular sheen (the reference lenses have
  // neither; both read as painted discs about 8 % darker at the very edge).
  const housing =
    kind === 'lens'
      ? [
          `<circle cx="50" cy="50" r="49" fill="#160d0a"/>`,
          `<circle cx="50" cy="50" r="46" fill="url(#lens)"/>`,
          `<circle cx="50" cy="50" r="46" fill="none" stroke="rgba(255,150,100,0.35)" stroke-width="2"/>`,
        ]
      : kind === 'glass'
        ? [
            `<circle cx="50" cy="50" r="49.5" fill="#2a241f"/>`,
            `<circle cx="50" cy="50" r="47" fill="${glass}"/>`,
            `<circle cx="50" cy="50" r="48.2" fill="none" stroke="rgba(0,0,0,0.35)" stroke-width="1.6"/>`,
            `<path d="M50 3.4a46.6 46.6 0 0 0-33 13.6" fill="none" stroke="rgba(255,255,255,0.10)" stroke-width="2.4"/>`,
          ]
        : [];

  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">',
    '<defs>',
    ...(kind === 'lens'
      ? [
          `<radialGradient id="lens" cx="45%" cy="42%" r="58%">
      <stop offset="0" stop-color="${lit ? '#fff6d2' : '#4a2620'}"/>
      <stop offset="0.38" stop-color="${lit ? '#ffb14e' : '#3a1c17'}"/>
      <stop offset="0.78" stop-color="${lit ? '#f0441e' : '#2a1210'}"/>
      <stop offset="1" stop-color="${lit ? '#8a1008' : '#1a0c0a'}"/>
    </radialGradient>`,
        ]
      : []),
    `<radialGradient id="bloom" cx="50%" cy="50%" r="50%">
      <stop offset="0.42" stop-color="${kind === 'lens' ? '#ff4a20' : ink}" stop-opacity="0.26"/>
      <stop offset="1" stop-color="${kind === 'lens' ? '#ff4a20' : ink}" stop-opacity="0"/>
    </radialGradient>`,
    ...(slot
      ? [
          `<mask id="slot" maskUnits="userSpaceOnUse" x="-20" y="-20" width="140" height="140">
      <rect x="-20" y="-20" width="140" height="140" fill="#fff"/>${slot}
    </mask>`,
        ]
      : []),
    '</defs>',
    ...housing,
    bloom,
    `<g transform="translate(${rounded(tx)} ${rounded(ty)}) scale(${rounded(scale)})">${
      slot ? `<g mask="url(#slot)">${halo}${body}</g>` : `${halo}${body}`
    }</g>`,
    '</svg>',
  ].join('');
}


const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');

// ---------------------------------------------------------------------------
// Cluster definitions
// ---------------------------------------------------------------------------

/** 1520x900 reference page: a circle of diameter `px` as a page fraction. */
const box = (px) => ({ w: px / 1520, h: px / 900 });

/** A lamp centred on a 1520x900 reference page. */
const atPx = (cx, cy, diameter) => {
  const { w, h } = box(diameter);
  return { x: cx / 1520 - w / 2, y: cy / 900 - h / 2, w, h };
};

/**
 * A non-square box centred on a 1520x900 reference page. Word tell-tales need
 * the width: `CRUISE CONTROL` is wider than it is tall, and a square box would
 * either shrink the text or clip it.
 */
const atPxRect = (cx, cy, w, h) => ({
  x: (cx - w / 2) / 1520,
  y: (cy - h / 2) / 900,
  w: w / 1520,
  h: h / 900,
});

/** A lamp centred on a page fraction (Integrale placements are fractions). */
const atFrac = (cx, cy, diameter) => {
  const { w, h } = box(diameter);
  return { x: cx - w / 2, y: cy - h / 2, w, h };
};

const INTEGRALE_PALETTE = {
  face: '#0b0a09',
  needle: '#e0a92a',
  label: '#f1b70b',
  value: '#f3f7fa',
  warn: '#d76b33',
  crit: '#7d3527',
  trim: '#c9c2b0',
  plate: '#0b0a0a',
  glow: '#ffb03c',
};

const S2000_PALETTE = {
  face: '#0b0b0c',
  needle: '#f26722',
  label: '#f2f0ea',
  value: '#3fd24a',
  warn: '#c96a2e',
  crit: '#e0301f',
  trim: '#c8c6c0',
  plate: '#151515',
  glow: '#ff6a30',
};

const LIBRETECH_PALETTE = {
  face: '#08090b',
  needle: '#e01c1c',
  label: '#ffd21e',
  value: '#f5f6f7',
  warn: '#ffd21e',
  crit: '#e0201f',
  trim: '#43464e',
  plate: '#0a0b0e',
  glow: '#ff3b30',
};

/**
 * Lamps, one entry per tell-tale.
 *
 * `channel`/`on` are the real binding: `{ op, value }` becomes `data.on_when`.
 * A lamp with no `glyph` is a word tell-tale: `style.lamp.text_only` draws the
 * gauge name in the ink colour, with no lens and no artwork. */
const CLUSTERS = [
  {
    dir: 'libre-integrale',
    palette: INTEGRALE_PALETTE,
    // The reference lenses are flat printed glass, not backlit LEDs: the photo
    // shows no halo around either lit lamp, so the led renderer adds no shadow
    // and the artwork carries no bloom. The lit state is the lens itself,
    // brightened.
    glow: 0,
    lamps: [
      // Left cluster. Columns are 0.3430 / 0.4161 (measured on the photo and
      // mapped through the page box; the left pair is 107 page px apart, not
      // the 92 px the older 0.3554 column gave); rows 0.3358 / 0.4100 / 0.4840.
      { key: 'low-beam', name: 'DIP', glyph: 'lowBeam', kind: 'glass', at: atFrac(0.3430, 0.3358, 55), channel: 'lowBeam', fallbacks: ['dippedBeam', 'headlights'], on: { op: 'truthy' }, ink: '#ffe9a8', inkOff: '#e0a60c', glassOff: '#5c6264', glassOn: '#93a2a6' },
      { key: 'battery', name: 'BATT', glyph: 'battery', kind: 'glass', size: [31, 21], at: atFrac(0.4161, 0.3358, 55), channel: 'batteryVolt', fallbacks: ['batteryVoltage', 'batt'], range: { min: 0, max: 20 }, on: { op: 'lt', value: 12.5 }, ink: '#ffe9a8', inkOff: '#e0a60c', glassOff: '#4b332a', glassOn: '#8a5f4a' },
      { key: 'front-fog', name: 'FOG', glyph: 'fogLamp', kind: 'glass', at: atFrac(0.3430, 0.4100, 55), channel: 'frontFog', fallbacks: ['frontFogLamp'], on: { op: 'truthy' }, ink: '#ffe9a8', inkOff: '#e0a60c', glassOff: '#7c7e74', glassOn: '#b0b2a4' },
      { key: 'rear-fog', name: 'RR FOG', glyph: 'rearFog', kind: 'glass', at: atFrac(0.4161, 0.4100, 55), channel: 'rearFog', fallbacks: ['rearFogLamp'], on: { op: 'truthy' }, ink: '#f2c230', inkOff: '#e0a60c', glassOff: '#5c301c', glassOn: '#f0652a' },
      { key: 'high-beam', name: 'MAIN', glyph: 'beam', kind: 'glass', at: atFrac(0.3430, 0.4840, 55), channel: 'highBeam', fallbacks: ['mainBeam'], on: { op: 'truthy' }, ink: '#ffe9a8', inkOff: '#e0a60c', glassOff: '#46403c', glassOn: '#8d8178' },
      { key: 'defrost', name: 'DEF', glyph: 'defrost', kind: 'glass', at: atFrac(0.4161, 0.4840, 55), channel: 'rearDefrost', fallbacks: ['defrost'], on: { op: 'truthy' }, ink: '#ffe9a8', inkOff: '#e0a60c', glassOff: '#4a413b', glassOn: '#8d8278' },
      // Right cluster.
      { key: 'oil', name: 'OIL', glyph: 'oil', kind: 'glass', at: atFrac(0.6100, 0.3358, 55), channel: 'oilPressure', fallbacks: ['oilPress', 'sensor04'], range: { min: 0, max: 100 }, on: { op: 'lt', value: 10 }, ink: '#ffe9a8', inkOff: '#e0a60c', glassOff: '#452c20', glassOn: '#8a5a3c' },
      { key: 'warning', name: 'WARN', glyph: 'triangle', kind: 'glass', at: atFrac(0.6780, 0.3358, 55), channel: 'checkEngine', fallbacks: ['mil', 'engineWarning'], on: { op: 'truthy' }, ink: '#ffe9a8', inkOff: '#e0a60c', glassOff: '#4b332a', glassOn: '#96703f' },
      { key: 'brake', name: 'BRAKE', glyph: 'brake', kind: 'glass', at: atFrac(0.6100, 0.4100, 55), channel: 'brakeSwitch', fallbacks: ['brake'], on: { op: 'truthy' }, ink: '#ffe9a8', inkOff: '#e0a60c', glassOff: '#4b332a', glassOn: '#9a5a46' },
      { key: 'pad', name: 'PADS', glyph: 'pad', kind: 'glass', at: atFrac(0.6780, 0.4100, 55), channel: 'padWear', fallbacks: ['brakePadWear'], on: { op: 'truthy' }, ink: '#ffe9a8', inkOff: '#e0a60c', glassOff: '#452c20', glassOn: '#8a5a3c' },
      { key: 'ex', name: 'EX', glyph: 'ex', kind: 'glass', size: [20, 10], at: atFrac(0.6100, 0.4840, 55), channel: 'exhaustFault', fallbacks: ['exhaust'], on: { op: 'truthy' }, ink: '#f3f7fa', inkOff: '#e8ecef', glassOff: '#3e1d17', glassOn: '#b04a3a' },
      { key: 'thermo', name: 'TEMP', glyph: 'thermo', kind: 'glass', size: [30, 22.7], at: atFrac(0.6780, 0.4840, 55), channel: 'coolant', fallbacks: ['clt', 'CLT'], range: { min: -40, max: 140 }, on: { op: 'gte', value: 110 }, ink: '#ffe9a8', inkOff: '#e0a60c', glassOff: '#463f39', glassOn: '#8a7a6c' },
      // Turn arrows: the reference draws them as flat cut-outs, not lenses, so
      // they stay bare — near-black with a lit lip on the lower right. They are
      // the one tell-tale that must blink.
      { key: 'turn-left', name: '', glyph: 'arrow', kind: 'bare', dir: -1, at: atFrac(0.2895, 0.3328, 58), channel: 'turnLeft', fallbacks: ['turnSignalLeft', 'indicatorLeft'], on: { op: 'truthy' }, ink: '#5fe07a', inkOff: '#151311', lip: '#8a8578', blink: true, noLabel: true },
      { key: 'turn-right', name: '', glyph: 'arrow', kind: 'bare', dir: 1, at: atFrac(0.7276, 0.3328, 58), channel: 'turnRight', fallbacks: ['turnSignalRight', 'indicatorRight'], on: { op: 'truthy' }, ink: '#5fe07a', inkOff: '#151311', lip: '#8a8578', blink: true, noLabel: true },
    ],
  },
  {
    dir: 'libre-s2000',
    palette: S2000_PALETTE,
    // The S2000's tell-tales are LEDs printed on a black mask; at the reference
    // exposure each has a tight bloom. Keep it restrained - a 20 px shadow
    // turns a 50 px icon into a smudge.
    glow: 0.14,
    lamps: [
      // Lamp trough. Centres and printed sizes are measured straight off the
      // photo (page px at 1520x900), not off the box: the row's box centres
      // were already right, but every pictogram printed 15-40 % too large, so
      // the ink sizes below are what make the row read at the reference's
      // width. `ink` is the pictogram's printed size, independent of the box.
      { key: 'brake', name: 'BRAKE', glyph: null, textSize: 0.72, at: atPxRect(416, 730.5, 94, 44), channel: 'brakeSwitch', fallbacks: ['brake'], on: { op: 'truthy' }, ink: '#ff4636' },
      { key: 'battery', name: 'BATT', glyph: 'battery', kind: 'bare', size: [52, 34], at: atPx(501, 730.5, 60), channel: 'batteryVolt', fallbacks: ['batteryVoltage', 'batt'], range: { min: 0, max: 20 }, on: { op: 'lt', value: 12.5 }, ink: '#ff4a38' },
      { key: 'oil', name: 'OIL', glyph: 'oil', kind: 'bare', size: [68, 25], at: atPx(586, 730.5, 72), channel: 'oilPressure', fallbacks: ['oilPress', 'sensor04'], range: { min: 0, max: 100 }, on: { op: 'lt', value: 10 }, ink: '#ff4a38' },
      { key: 'engine', name: 'CHECK', glyph: 'engine', kind: 'bare', size: [65, 41], at: atPx(671, 730.5, 70), channel: 'checkEngine', fallbacks: ['mil', 'engineWarning'], on: { op: 'truthy' }, ink: '#ff9a4a' },
      { key: 'maint', name: "MAINT REQ'D", glyph: null, textSize: 0.46, at: atPxRect(756, 730.5, 50, 36), channel: 'maintRequired', fallbacks: ['maintenanceDue'], on: { op: 'truthy' }, ink: '#ff8a3a' },
      { key: 'cruise', name: 'CRUISE CONTROL', glyph: null, textSize: 0.46, at: atPxRect(842, 730.5, 68, 36), channel: 'cruiseActive', fallbacks: ['cruiseControl'], on: { op: 'truthy' }, ink: '#4ee06a' },
      // The two open-warning tell-tales: boot (profile, hatch up) and doors
      // (rear view, both doors swung out) - the pair printed in the trough.
      { key: 'boot', name: 'TRUNK', glyph: 'boot', kind: 'bare', size: [59, 29], at: atPx(1002, 730.5, 68), channel: 'bootOpen', fallbacks: ['trunkOpen', 'rearHatch'], on: { op: 'truthy' }, ink: '#ff3a2c' },
      { key: 'door', name: 'DOOR', glyph: 'door', kind: 'bare', size: [41, 37], at: atPx(1083, 730.5, 46), channel: 'doorsOpen', fallbacks: ['door', 'doorSwitch'], on: { op: 'truthy' }, ink: '#ff3a2c' },
      // Upper field, at the photo's own positions: the field prints on bare
      // panel, so unlike the trough there is no housing to stay with.
      { key: 'abs', name: 'ABS', glyph: 'abs', kind: 'bare', size: [55, 47], at: atPx(506, 496, 64), channel: 'absFault', fallbacks: ['absWarning'], on: { op: 'truthy' }, ink: '#ff9a5e' },
      { key: 'belt', name: 'BELT', glyph: 'belt', kind: 'bare', size: [35, 38], at: atPx(333, 538, 44), channel: 'seatBelt', fallbacks: ['seatbelt'], on: { op: 'truthy' }, ink: '#ff2a1f' },
      { key: 'srs', name: 'SRS', glyph: 'srs', kind: 'bare', size: [46, 38], at: atPx(505, 563, 52), channel: 'airbagFault', fallbacks: ['srsFault'], on: { op: 'truthy' }, ink: '#ff2a1f' },
      { key: 'brake-lens', name: '', glyph: 'lens', kind: 'lens', at: atPx(995, 562, 35), channel: 'parkBrake', fallbacks: ['handbrake'], on: { op: 'truthy' }, ink: '#ffd6a0', noLabel: true },
      { key: 'high-beam', name: '', glyph: 'beam', kind: 'bare', size: [55, 31], at: atPx(1072, 559, 72), channel: 'highBeam', fallbacks: ['mainBeam'], on: { op: 'truthy' }, ink: '#3a6a9a', inkOff: '#2f3038', noLabel: true },
      // Turn arrows: both sit level, just above the speed digits.
      { key: 'turn-left', name: '', glyph: 'arrowTall', kind: 'bare', dir: -1, size: [45, 42], at: atPx(549, 405, 48), channel: 'turnLeft', fallbacks: ['turnSignalLeft'], on: { op: 'truthy' }, ink: '#3fd24a', inkOff: '#243326', blink: true, noLabel: true },
      { key: 'turn-right', name: '', glyph: 'arrowTall', kind: 'bare', dir: 1, size: [45, 42], at: atPx(968, 407, 48), channel: 'turnRight', fallbacks: ['turnSignalRight'], on: { op: 'truthy' }, ink: '#3fd24a', inkOff: '#243326', blink: true, noLabel: true },
    ],
  },
  {
    dir: 'libre-tech',
    palette: LIBRETECH_PALETTE,
    lamps: [
      // Measured off the reference photo (800x533) through the fixture's page
      // mapping — page = 1.984 * photo - 33.6 (x) / -77.8 (y), i.e. the
      // housing 14..1506 x 130..770 at 1520x900. The keystone recess between
      // the dials is 664..855 x 202..262 and carries four evenly spaced
      // tell-tales (check, coolant, brake, battery); the V below holds the oil
      // lamp alone.
      { key: 'engine', name: 'CHECK', glyph: 'engine', size: [16, 12], at: atPx(703, 228, 20), channel: 'checkEngine', fallbacks: ['mil', 'engineWarning'], on: { op: 'truthy' }, ink: '#f0a01e', glow: 0.7 },
      { key: 'coolant', name: 'TEMP', glyph: 'thermoTall', size: [9, 13], at: atPx(741, 228, 20), channel: 'coolant', fallbacks: ['clt', 'CLT'], range: { min: -40, max: 140 }, on: { op: 'gte', value: 110 }, ink: '#f0a01e', glow: 0.7 },
      { key: 'brake', name: 'BRAKE', glyph: 'brake', size: [10, 13], at: atPx(779, 228, 20), channel: 'brakeSwitch', fallbacks: ['brake'], on: { op: 'truthy' }, ink: '#f0a01e', glow: 0.7 },
      { key: 'battery', name: 'BATT', glyph: 'battery', size: [16, 10.5], at: atPx(817, 228, 20), channel: 'batteryVolt', fallbacks: ['batteryVoltage', 'batt'], range: { min: 0, max: 20 }, on: { op: 'lt', value: 12.5 }, ink: '#f0a01e', glow: 0.6 },
      // Oil sits in the V's lit position on the photo.
      { key: 'oil', name: 'OIL', glyph: 'oil', size: [17, 7], at: atPx(762, 586, 20), channel: 'oilPressure', fallbacks: ['oilPress', 'sensor04'], range: { min: 0, max: 100 }, on: { op: 'lt', value: 10 }, ink: '#e8a317', glow: 0.75 },
      // Turn arrows, top left / top right: flat green cut-outs, 2 Hz blink.
      { key: 'turn-left', name: '', glyph: 'arrow', dir: -1, at: atPx(309, 214, 44), channel: 'turnLeft', fallbacks: ['turnSignalLeft'], on: { op: 'truthy' }, ink: '#35e06a', inkOff: '#1a2a1c', blink: true, noLabel: true },
      { key: 'turn-right', name: '', glyph: 'arrow', dir: 1, at: atPx(1210, 213, 44), channel: 'turnRight', fallbacks: ['turnSignalRight'], on: { op: 'truthy' }, ink: '#35e06a', inkOff: '#1a2a1c', blink: true, noLabel: true },
    ],
  },
];

// ---------------------------------------------------------------------------
// Emit
// ---------------------------------------------------------------------------

function gaugeFor(cluster, lamp) {
  const id = lampId(cluster.dir, lamp.key);
  const kind = lamp.kind ?? 'bare';
  const glow = lamp.glow ?? cluster.glow ?? (lamp.glyph ? 0.55 : 0.75);
  // The unlit pictogram on a bare panel is nearly invisible; on a tinted lens
  // it is printed ink, so it keeps its colour (the reference's off lenses all
  // show their amber symbol).
  const inkOff = lamp.inkOff ?? (kind === 'bare' ? '#2f2b27' : lamp.ink);
  const art = lamp.glyph
    ? [
        {
          id: `${lamp.key}-on`,
          kind: 'svg',
          data: b64(
            lampSvg({
              glyph: lamp.glyph,
              kind,
              lit: true,
              glassOn: lamp.glassOn,
              glassOff: lamp.glassOff,
              ink: lamp.ink,
              inkOff,
              dir: lamp.dir,
              inkFrac: lamp.size ? [lamp.size[0] / (lamp.at.w * 1520), lamp.size[1] / (lamp.at.h * 900)] : null,
              lip: lamp.lip,
            }),
          ),
        },
        {
          id: `${lamp.key}-off`,
          kind: 'svg',
          data: b64(
            lampSvg({
              glyph: lamp.glyph,
              kind,
              lit: false,
              glassOn: lamp.glassOn,
              glassOff: lamp.glassOff,
              ink: lamp.ink,
              inkOff,
              dir: lamp.dir,
              inkFrac: lamp.size ? [lamp.size[0] / (lamp.at.w * 1520), lamp.size[1] / (lamp.at.h * 900)] : null,
              lip: lamp.lip,
            }),
          ),
        },
      ]
    : [];

  const data = {
    channel: lamp.channel,
    ...(lamp.fallbacks?.length ? { fallbacks: lamp.fallbacks } : {}),
    ...(lamp.range ? { range: lamp.range } : { range: { min: 0, max: 1 } }),
    on_when: {
      op: lamp.on.op,
      ...(lamp.on.value === undefined ? {} : { value: lamp.on.value }),
    },
    ...(lamp.digits === undefined ? {} : { digits: lamp.digits }),
  };

  // A word tell-tale is not artwork: it is the gauge name drawn in the ink
  // colour, with no lens. The cluster palette's label token becomes that ink.
  const textOnly = !lamp.glyph;

  return {
    schema_version: 2,
    id,
    name: lamp.name || lamp.key.replace(/-/g, ' ').toUpperCase(),
    data,
    renderer: { id: 'led' },
    style: {
      palette: textOnly
        ? { ...cluster.palette, label: lamp.ink }
        : kind === 'bare'
          ? // A bare pictogram's glow is its own ink, not the cluster's warm
            // token: the renderer's bloom is the light the symbol throws.
            { ...cluster.palette, glow: lamp.ink }
          : cluster.palette,
      title: textOnly
        ? {
            size: lamp.textSize ?? 0.3,
            // The reference prints these in a condensed grotesque. Bahnschrift
            // is present on Windows; elsewhere the host falls back to its
            // default sans, so the text is a preference, not baked artwork.
            font: { family: 'Bahnschrift SemiCondensed', weight: 700 },
            transform: 'upper',
          }
        : { size: 0.2 },
      lamp: {
        ...(lamp.glyph
          ? { on_image: `${lamp.key}-on`, off_image: `${lamp.key}-off` }
          : { text_only: true }),
        fit: 'contain',
        glow,
        off_dim: 0.3,
        // Artwork *is* the lamp; a text tell-tale draws its name instead, so
        // neither variant needs the under-lamp label.
        label: false,
        value: false,
      },
    },
    motion: lamp.blink
      ? { blink: { enabled: true, period_ms: 500, duty: 0.5 } }
      : { model: 'instant' },
    ...(art.length ? { assets: { fonts: [], images: art } } : {}),
  };
}

function placementsFor(cluster) {
  return cluster.lamps.map((lamp) => ({
    gauge_ref: lampId(cluster.dir, lamp.key),
    layout: lamp.at,
    z: 4,
  }));
}

let written = 0;
for (const cluster of CLUSTERS) {
  const dir = join(ROOT, cluster.dir);
  const gaugesDir = join(dir, 'gauges');
  mkdirSync(gaugesDir, { recursive: true });

  for (const lamp of cluster.lamps) {
    const gauge = gaugeFor(cluster, lamp);
    const file = join(gaugesDir, `${cluster.dir}-lamp-${lamp.key}.ltgauge`);
    writeFileSync(file, `${JSON.stringify(gauge, null, 2)}\n`, 'utf8');
    written += 1;
  }

  // Rewrite the dashboard: keep every non-lamp item, then append the lamps.
  // A lamp that was renamed (e.g. immobiliser → boot) leaves both a file and a
  // placement behind; drop both so the generator stays idempotent across edits
  // to the table.
  const prefix = `${cluster.dir}-lamp-`;
  const currentFiles = new Set(cluster.lamps.map((lamp) => `${prefix}${lamp.key}.ltgauge`));
  const staleIds = new Set();
  for (const file of readdirSync(gaugesDir)) {
    if (!file.startsWith(prefix) || !file.endsWith('.ltgauge')) continue;
    if (currentFiles.has(file)) continue;
    const stale = JSON.parse(readFileSync(join(gaugesDir, file), 'utf8'));
    if (stale.id) staleIds.add(stale.id);
    unlinkSync(join(gaugesDir, file));
    console.log(`  removed stale ${file}`);
  }

  const dashFile = join(dir, `${cluster.dir}.ltdash`);
  const dash = JSON.parse(readFileSync(dashFile, 'utf8'));
  const lampIds = new Set(cluster.lamps.map((l) => lampId(cluster.dir, l.key)));
  const page = dash.pages[0];
  page.items = page.items.filter(
    (item) => !lampIds.has(item.gauge_ref) && !staleIds.has(item.gauge_ref),
  );
  page.items.push(...placementsFor(cluster));
  page.items.sort((a, b) => a.z - b.z || a.gauge_ref.localeCompare(b.gauge_ref));
  writeFileSync(dashFile, `${JSON.stringify(dash, null, 2)}\n`, 'utf8');

  console.log(
    `${cluster.dir}: ${cluster.lamps.length} lamps, ${cluster.lamps.filter((l) => l.glyph).length * 2} assets`,
  );
}

console.log(`wrote ${written} lamp gauges`);
