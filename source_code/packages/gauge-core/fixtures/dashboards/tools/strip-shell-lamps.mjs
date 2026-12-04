/**
 * Strip the frozen tell-tales out of the reference cluster shells.
 *
 * The lamps are now their own `led` gauges (see `build-lamps.mjs`), so the
 * shell must stop painting them — otherwise a live lamp would draw on top of
 * a permanently-lit one. Each cluster's lamp block and the helpers that only
 * served it are removed; everything that is genuinely static decoration
 * (housing, moulding, bezel, vents, screws, printed scale) stays.
 *
 * Run after `build-lamps.mjs`:
 *
 *   node packages/gauge-core/fixtures/dashboards/tools/strip-shell-lamps.mjs
 *
 * The script asserts that every marker exists, so a shell edit that moves a
 * block fails loudly instead of half-applying.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');

/** Remove one block, asserting both markers are present exactly once. */
function cut(source, startMarker, endMarker, label) {
  const start = source.indexOf(startMarker);
  if (start < 0) throw new Error(`${label}: start marker not found`);
  if (source.indexOf(startMarker, start + 1) >= 0) {
    throw new Error(`${label}: start marker is not unique`);
  }
  const end = source.indexOf(endMarker, start);
  if (end < 0) throw new Error(`${label}: end marker not found`);
  return source.slice(0, start) + source.slice(end + endMarker.length);
}

/** Index of the `}` that closes the `{` at `open`. */
function matchingBrace(source, open) {
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  throw new Error('unbalanced braces');
}

/** Remove a top-level helper function together with its leading comment. */
function dropFunction(source, name) {
  const at = source.indexOf(`function ${name}(`);
  if (at < 0) throw new Error(`function ${name} not found`);
  const body = source.indexOf('{', at);
  const end = matchingBrace(source, body);
  // Walk back over the doc comment directly above the function.
  let from = at;
  const before = source.lastIndexOf('/*', at);
  if (before >= 0 && source.slice(before, at).trimEnd().endsWith('*/')) from = before;
  let to = end + 1;
  while (source[to] === '\n') to += 1;
  return source.slice(0, from) + source.slice(to);
}

const SHELLS = [
  {
    file: 'libre-integrale/gauges/integrale-shell.ltgauge',
    cuts: [
      ['  // --- warning lamps ---', '  arrow(0.7276, 0.3328, 1);', 'integrale lamps'],
    ],
    helpers: ['ltLamp', 'ltGlyph'],
    note: 'the 12 tell-tales and both turn arrows are now lamp gauges',
  },
  {
    file: 'libre-s2000/gauges/s2000-shell.ltgauge',
    cuts: [
      [
        '  /* ---- warning lamps in the trough ---',
        '  arrow(975, 450, 1);',
        's2000 lamps',
      ],
      ['  ltLamp(s, \'clock\', 216, 690', '\n', 's2000 clock backlight'],
    ],
    helpers: ['ltLamp', 'ltLampBody'],
    note: 'the 13 tell-tales and both turn arrows are now lamp gauges',
  },
  {
    file: 'libre-tech/gauges/libre-tech-shell.ltgauge',
    cuts: [['  var sy = H * 0.098;', '  arrow(W * 0.875, H * 0.115, 1);', 'libretech lamps']],
    helpers: [],
    note: 'the oil / warning / brake strip and both arrows are now lamp gauges',
  },
];

for (const shell of SHELLS) {
  const path = join(ROOT, shell.file);
  const gauge = JSON.parse(readFileSync(path, 'utf8'));
  let source = gauge.renderer.source;

  for (const [start, end, label] of shell.cuts) {
    source = cut(source, start, end, label);
  }
  for (const name of shell.helpers) {
    source = dropFunction(source, name);
  }

  gauge.renderer.source = source;
  writeFileSync(path, `${JSON.stringify(gauge, null, 2)}\n`, 'utf8');
  console.log(`${shell.file}: ${shell.note}`);
}
