/**
 * Fixture painters must actually run — and point the right way.
 *
 * The Rust `dashboard_fixtures` test proves the JSON parses and validates; it
 * cannot see a JS syntax error, a forbidden global, a runtime throw, an
 * op-budget regression, or a needle that sweeps backwards. This test closes
 * that gap: every `.ltgauge` under `fixtures/dashboards/` is compiled exactly
 * the way `painterWorker.ts` does, then `drawStatic`/`drawDynamic` are executed
 * against a `RecordingSink` with a plausible frame. For the dials it also
 * recovers the needle's pivot and tip from the dynamic op stream and checks
 * the angle at the range minimum, middle and maximum against the scale.
 */

// This package's tsconfig ships without Node types (the engine is portable);
// vitest still runs the suite in Node, so these runtime imports are real.
// @ts-expect-error -- no Node type definitions in this package
import { readdirSync, readFileSync } from 'node:fs';
// @ts-expect-error -- no Node type definitions in this package
import { fileURLToPath } from 'node:url';
// @ts-expect-error -- no Node type definitions in this package
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAX_OPS_PER_FRAME, MAX_RENDERER_SOURCE_BYTES } from '../../sandbox/limits';
import { validatePainterSource } from '../../sandbox/validate';
import { RecordingSink, type DrawOp } from '../../draw/record';
import { ledRenderer } from '../../render/led';
import { resolveGauge } from '../../style/resolve';
import type { GaugeFile } from '../../generated/GaugeFile';
import type { SandboxFrame } from '../../sandbox/protocol';

const FIXTURE_ROOT = fileURLToPath(new URL('../../../fixtures/dashboards', import.meta.url));

interface Fixture {
  path: string;
  gauge: GaugeFile;
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(path, out);
    else if (entry.name.endsWith('.ltgauge')) out.push(path);
  }
  return out;
}

function fixtures(): Fixture[] {
  return walk(FIXTURE_ROOT)
    .sort()
    .map((path) => ({ path, gauge: JSON.parse(readFileSync(path, 'utf8')) as GaugeFile }));
}

type PainterFn = (ctx: Record<string, unknown>) => void;

function compile(source: string): { drawStatic?: PainterFn; drawDynamic?: PainterFn } {
  // Same wrapper as painterWorker.compile(): top-level declarations come back
  // as values, exactly as they do inside the worker.
  const factory = new Function(
    `${source}
;return {
  drawStatic: typeof drawStatic === 'function' ? drawStatic : undefined,
  drawDynamic: typeof drawDynamic === 'function' ? drawDynamic : undefined,
};`
  ) as () => { drawStatic?: PainterFn; drawDynamic?: PainterFn };
  return factory();
}

function frameFor(gauge: GaugeFile, width: number, height: number, needle: number): SandboxFrame {
  const { style } = resolveGauge({ gauge });
  return {
    width,
    height,
    style,
    data: gauge.data,
    name: gauge.name,
    values: { needle, value: needle, bar: needle, zone: needle },
    peakValue: null,
    history: [],
    zone: 'normal',
    spikeActive: false,
    lamp: { on: false, blinking: false, visible: false, phase: 0 },
    assets: gauge.assets?.images?.map((a) => a.id) ?? [],
  };
}

/** Every numeric leaf in the op stream must be finite (no NaN geometry). */
function nonFiniteNumbers(ops: readonly DrawOp[]): string[] {
  const bad: string[] = [];
  const visit = (value: unknown, path: string): void => {
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) bad.push(path);
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, `${path}[${index}]`));
      return;
    }
    if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) visit(child, `${path}.${key}`);
    }
  };
  ops.forEach((op, index) => visit(op, `ops[${index}]`));
  return bad;
}

/** The needle's rotation in canvas degrees (0 = +x / 3 o'clock, clockwise). */
function needleAngle(ops: readonly DrawOp[]): number {
  // The first arc of a dial's dynamic frame is the hub shadow, centred on the
  // needle's pivot.
  const hub = ops.find(
    (op): op is Extract<DrawOp, { op: 'arc' }> => op.op === 'arc'
  );
  expect(hub, 'dynamic frame has no hub arc (needle pivot unknown)').toBeTruthy();
  const cx = hub!.cx;
  const cy = hub!.cy;

  let best = -1;
  let tipX = cx;
  let tipY = cy;
  for (const op of ops) {
    if (op.op === 'moveTo' || op.op === 'lineTo') {
      const d = (op.x - cx) ** 2 + (op.y - cy) ** 2;
      if (d > best) {
        best = d;
        tipX = op.x;
        tipY = op.y;
      }
    }
  }
  expect(best, 'no needle path in the dynamic frame').toBeGreaterThan(0);
  return (Math.atan2(tipY - cy, tipX - cx) * 180) / Math.PI;
}

/** Smallest signed difference between two canvas angles, in degrees. */
function angleDelta(a: number, b: number): number {
  let d = (a - b) % 360;
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  return d;
}

/**
 * Gauges that have no needle: they light a segmented band/arc up to the
 * value (the S2000 cluster). They are gated by the fill test below instead
 * of the needle-sweep test.
 */
const SEGMENTED_RENDERERS = new Set(['s2000-tach', 's2000-coolant', 's2000-fuel']);

/** Gauges that print a value instead of moving a needle or a band. */
const DIGITAL_RENDERERS = new Set(['s2000-speed']);

/**
 * Number of radial bars in a segmented gauge's dynamic frame.
 *
 * Every bar is `moveTo` + `lineTo` on one stroked path, so a bar costs two
 * ops and the whole band costs two strokes: one for the ghost (always full)
 * and one for the lit part. Subtracting the count at the range minimum gives
 * the number of *lit* bars, without depending on colours or draw order.
 */
function barCount(ops: readonly DrawOp[]): number {
  let n = 0;
  for (let i = 0; i < ops.length - 1; i += 1) {
    if (ops[i].op === 'moveTo' && ops[i + 1].op === 'lineTo') n += 1;
  }
  return n;
}

describe('dashboard fixture painters', () => {
  // Indicator lamps are built-in `led` gauges, not painters — they are gated
  // by the lamp suite below.
  const all = fixtures().filter((f) => Boolean(f.gauge.renderer.source));

  it('finds the fixture gauges', () => {
    expect(all.length).toBeGreaterThan(0);
  });

  for (const { path, gauge } of all) {
    const name = path.slice(FIXTURE_ROOT.length + 1).replace(/\\/g, '/');
    const source = gauge.renderer.source;
    const isShell = gauge.renderer.id.includes('shell');
    const isSegmented = SEGMENTED_RENDERERS.has(gauge.renderer.id);
    const isDigital = DIGITAL_RENDERERS.has(gauge.renderer.id);

    it(`${name} carries a valid sandbox painter`, () => {
      expect(source, 'renderer.source is required for a fixture painter').toBeTruthy();
      expect(gauge.renderer.api).toBe('ltgauge-draw/1');
      expect(new TextEncoder().encode(source!).length).toBeLessThanOrEqual(
        MAX_RENDERER_SOURCE_BYTES
      );

      const validation = validatePainterSource(source!);
      expect(validation.diagnostics).toEqual([]);
      expect(validation.ok).toBe(true);
    });

    it(`${name} defines the phases it needs`, () => {
      const painter = compile(source!);
      expect(painter.drawStatic, 'every fixture has a static layer').toBeTypeOf('function');
      // The shell is static-only by design; every dial and band animates.
      if (!isShell) {
        expect(painter.drawDynamic, 'dials and bands must animate').toBeTypeOf('function');
      } else {
        expect(painter.drawDynamic).toBeUndefined();
      }
    });

    it(`${name} draws within the budget at every needle position`, () => {
      const painter = compile(source!);
      const min = gauge.data.range.min;
      const max = gauge.data.range.max;
      const samples = [min, min + (max - min) * 0.25, (min + max) / 2, max];
      const width = isShell ? 1520 : 336;
      const height = isShell ? 900 : 336;

      for (const needle of samples) {
        const frame = frameFor(gauge, width, height, needle);
        const phases = (['drawStatic', 'drawDynamic'] as const).filter((p) => painter[p]);
        expect(phases.length).toBeGreaterThan(0);
        for (const phase of phases) {
          const sink = new RecordingSink();
          painter[phase]!({ ...frame, sink });

          const ops = sink.getOps();
          expect(ops.length, `${phase} at needle=${needle}`).toBeLessThanOrEqual(MAX_OPS_PER_FRAME);
          expect(
            nonFiniteNumbers(ops),
            `${phase} at needle=${needle} produced NaN geometry`
          ).toEqual([]);
          if (phase === 'drawDynamic') {
            // A dynamic frame with no paint is a needle (or digit, or lit
            // segment) that vanished. Value-printing gauges legitimately
            // draw only text, so text counts.
            expect(
              ops.some(
                (op) =>
                  op.op === 'fill' ||
                  op.op === 'stroke' ||
                  op.op === 'fillText' ||
                  op.op === 'strokeText'
              ),
              'a dynamic frame must draw something'
            ).toBe(true);
          }
        }
      }
    });

    if (isSegmented) {
      it(`${name} lights its segments up to the value`, () => {
        const painter = compile(source!);
        const { style } = resolveGauge({ gauge });
        expect(style.dial.startDeg, 'segmented gauges do not use dial.start_deg').toBeNull();
        expect(style.dial.sweepDeg, 'segmented gauges do not use dial.sweep_deg').toBeNull();

        const min = gauge.data.range.min;
        const max = gauge.data.range.max;
        const counts = [min, min + (max - min) * 0.5, max].map((needle) => {
          const sink = new RecordingSink();
          painter.drawDynamic!({ ...frameFor(gauge, 336, 336, needle), sink });
          return barCount(sink.getOps());
        });
        const [atMin, atHalf, atMax] = counts;

        // The ghost pass draws the whole band at every value, so the bar
        // count at the minimum is the total and the rest is the lit part.
        const total = atMin;
        expect(total, 'the band must have segments').toBeGreaterThan(10);
        expect(atHalf - atMin, 'half range lights about half the band').toBeGreaterThan(
          total * 0.3
        );
        expect(atHalf - atMin, 'half range lights about half the band').toBeLessThan(
          total * 0.75
        );
        expect(atMax - atMin, 'full range lights every segment').toBe(total);
        // The minimum frame is the ghost alone: the band must still be drawn
        // (a dead scale would look like a missing gauge), with nothing lit.
        expect(atMin, 'the ghost band is drawn even at zero').toBeGreaterThan(0);

        // Monotonic across a finer sweep, and never beyond the band.
        let previous = -1;
        for (const fraction of [0, 0.25, 0.5, 0.75, 1]) {
          const sink = new RecordingSink();
          painter.drawDynamic!({
            ...frameFor(gauge, 336, 336, min + (max - min) * fraction),
            sink,
          });
          const lit = barCount(sink.getOps()) - atMin;
          expect(lit, `lit bars at ${fraction * 100}%`).toBeGreaterThanOrEqual(previous);
          expect(lit, `lit bars at ${fraction * 100}%`).toBeLessThanOrEqual(total);
          previous = lit;
        }

        // The band is layered by colour: ghost + lit for each zone, so a tach
        // frame must always be exactly four strokes, and the LAST one must be
        // the critical colour — a palette swap that leaves the lit bars
        // orange still counts the same number of bars, and only this catches
        // it. (The arcs fill instead of stroking, so this is tach-only.)
        if (gauge.renderer.id === 's2000-tach') {
          const sink = new RecordingSink();
          painter.drawDynamic!({ ...frameFor(gauge, 336, 336, max), sink });
          const ops = sink.getOps();
          const strokes = ops.filter((op) => op.op === 'stroke');
          const styles: string[] = [];
          let current: string | null = null;
          for (const op of ops) {
            if (op.op === 'strokeStyle') current = String(op.style);
            if (op.op === 'stroke') styles.push(current ?? '');
          }
          expect(strokes.length, 'the band is four stroked passes').toBe(4);
          const crit = style.palette.crit.toLowerCase();
          expect(
            styles[styles.length - 1]?.toLowerCase(),
            'the final stroke is the critical (red) pass'
          ).toBe(crit);
        }
      });
    } else if (isDigital) {
      it(`${name} redraws its digits as the value changes`, () => {
        const painter = compile(source!);
        const min = gauge.data.range.min;
        const max = gauge.data.range.max;
        const stream = (needle: number): string => {
          const sink = new RecordingSink();
          painter.drawDynamic!({ ...frameFor(gauge, 435, 140, needle), sink });
          return JSON.stringify(sink.getOps());
        };
        // A digit that never redraws is a display stuck on one number.
        const atMin = stream(min);
        const atMax = stream(max);
        expect(atMin.length).toBeGreaterThan(0);
        expect(atMax.length).toBeGreaterThan(0);
        expect(atMin).not.toBe(atMax);
      });
    } else if (
      !isShell &&
      // Only a gauge that declares dial clocking has a printed scale to sweep
      // against. The LibreTech row meters light a segment column and its
      // cluster gauges print a value, so neither belongs here.
      gauge.style?.dial?.start_deg != null &&
      gauge.style?.dial?.sweep_deg != null
    ) {
      it(`${name} sweeps its needle the right way`, () => {
        const painter = compile(source!);
        const { style } = resolveGauge({ gauge });
        const dial = style.dial;
        expect(dial.startDeg, 'dial.start_deg is required for the sweep check').not.toBeNull();
        expect(dial.sweepDeg, 'dial.sweep_deg is required for the sweep check').not.toBeNull();

        // Values that sit on the dial's printed start / centre / end. The needle
        // must land on the scale's start / middle / end for them — a reversed or
        // mis-clocked mapping fails here (that is the regression class this
        // fixture test exists to catch).
        //
        // Integrale tach/aux dials print a scale that differs from the declared
        // range, so their points are explicit; everything else prints its range.
        const SCALE_POINTS: Record<string, [number, number, number]> = {
          'integrale-speed': [0, 120, 240],
          'integrale-tach': [1000, 5000, 9000],
          'integrale-aux-boost': [100, 160, 220],
          'integrale-aux-volt': [9, 12, 15],
          'integrale-aux-fuel': [0, 0.5, 1],
          'integrale-aux-temp': [50, 90, 130],
        };
        const min = gauge.data.range.min;
        const max = gauge.data.range.max;
        const points = SCALE_POINTS[gauge.renderer.id] ?? [
          min,
          (min + max) / 2,
          max,
        ];

        const start = dial.startDeg! - 90;
        const sweep = dial.sweepDeg!;
        const cases: Array<[number, number, string]> = [
          [points![0], start, 'scale start'],
          [points![1], start + sweep / 2, 'scale middle'],
          [points![2], start + sweep, 'scale end'],
        ];

        for (const [needle, expected, label] of cases) {
          const sink = new RecordingSink();
          painter.drawDynamic!({ ...frameFor(gauge, 336, 336, needle), sink });
          const actual = needleAngle(sink.getOps());
          const delta = angleDelta(actual, expected);
          expect(
            Math.abs(delta),
            `${label} (value ${needle}): needle at ${actual.toFixed(1)}°, expected ${expected.toFixed(1)}°`
          ).toBeLessThanOrEqual(2);
        }
      });
    }
  }
});

/**
 * Fixture indicator lamps must be *live*.
 *
 * The whole point of moving the tell-tales out of the shell is that each one
 * is bound to a channel and draws a different image in each state. A lamp
 * that regressed to a static picture, lost its off state, or fell back to the
 * unbound midpoint rule fails here.
 */
describe('dashboard fixture lamps', () => {
  const lamps = fixtures().filter((f) => !f.gauge.renderer.source);

  it('finds the lamp gauges', () => {
    expect(lamps.length).toBeGreaterThan(0);
  });

  for (const { path, gauge } of lamps) {
    const name = path.slice(FIXTURE_ROOT.length + 1).replace(/\\/g, '/');

    it(`${name} is a built-in lamp`, () => {
      expect(gauge.renderer.id, 'fixture lamps use the built-in led renderer').toBe('led');
      expect(gauge.renderer.api ?? null).toBeNull();
    });

    it(`${name} is bound to a channel, not the legacy midpoint rule`, () => {
      expect(gauge.data.channel.trim().length).toBeGreaterThan(0);
      expect(
        gauge.data.on_when,
        'a fixture lamp must state what lights it (data.on_when)'
      ).toBeTruthy();
      const rule = gauge.data.on_when!;
      if (rule.op !== 'truthy') {
        expect(
          rule.value,
          `op "${rule.op}" needs a threshold`
        ).toBeTypeOf('number');
      }
    });

    it(`${name} draws its lit and unlit states`, () => {
      const resolved = resolveGauge({ gauge });
      const style = resolved.style;
      const hasArt = Boolean(style.lamp.onImage || style.lamp.offImage);

      const frame = (visible: boolean) => ({
        width: 100,
        height: 100,
        style,
        data: gauge.data,
        name: gauge.name,
        values: { needle: 1, value: 1, bar: 1, zone: 1 },
        peakValue: null,
        history: [],
        zone: 'normal' as const,
        spikeActive: false,
        images: { get: () => ({ width: 64, height: 64 }) as unknown as CanvasImageSource },
        lamp: { on: visible, blinking: false, visible, phase: 0 },
      });

      const draw = (visible: boolean) => {
        const sink = new RecordingSink();
        ledRenderer.drawDynamic(frame(visible), sink);
        return sink.getOps();
      };

      if (!hasArt) {
        // Word tell-tales (EX, BRAKE, MAINT REQ'D, CRUISE) are printed text,
        // not a lens: no artwork, no disc, and a different colour when lit.
        expect(style.lamp.textOnly, 'a lamp with no artwork must be text-only').toBe(true);
        const lit = draw(true);
        const off = draw(false);
        expect(lit.some((op) => op.op === 'drawImageAsset')).toBe(false);
        expect(lit.some((op) => op.op === 'fill'), 'a text tell-tale has no lens').toBe(false);
        // The socket plate lives in the static phase; a regression there
        // would put a disc behind the printed word without touching the
        // dynamic stream this test drives above.
        const staticSink = new RecordingSink();
        ledRenderer.drawStatic?.(frame(false), staticSink);
        const staticOps = staticSink.getOps();
        expect(
          staticOps.some((op) => op.op === 'fill'),
          'the static phase must not draw a lens plate under a text tell-tale'
        ).toBe(false);
        expect(staticOps.some((op) => op.op === 'drawImageAsset')).toBe(false);
        const colors = (ops: readonly DrawOp[]) =>
          ops.flatMap((op) => (op.op === 'fillText' ? [String(op.spec.color)] : []));
        const litColors = colors(lit);
        const offColors = colors(off);
        expect(litColors.length, 'a text tell-tale must draw its name').toBeGreaterThan(0);
        expect(offColors.length).toBe(litColors.length);
        expect(litColors[0], 'the lit and off states must differ').not.toBe(offColors[0]);
        return;
      }

      expect(style.lamp.onImage, 'the lit state needs an image').toBeTruthy();
      expect(style.lamp.offImage, 'the unlit state needs an image').toBeTruthy();

      for (const id of [style.lamp.onImage!, style.lamp.offImage!]) {
        expect(
          gauge.assets?.images?.some((asset) => asset.id === id),
          `asset "${id}" must be embedded in the gauge`
        ).toBe(true);
      }

      const litOps = draw(true);
      const offOps = draw(false);
      const litIds = litOps.filter((op) => op.op === 'drawImageAsset').map((op) => op.id);
      const offIds = offOps.filter((op) => op.op === 'drawImageAsset').map((op) => op.id);

      expect(litIds, 'the lit frame draws the on state').toContain(style.lamp.onImage!);
      expect(offIds, 'the unlit frame draws the off state').toContain(style.lamp.offImage!);
      // The states must actually differ — a lamp drawn the same both ways is
      // the static-picture bug this whole change removed.
      expect(JSON.stringify(litIds)).not.toBe(JSON.stringify(offIds));
    });

    it(`${name} has artwork that is safe to embed`, () => {
      for (const asset of gauge.assets?.images ?? []) {
        expect(['png', 'gif', 'svg']).toContain(asset.kind);
        // Decode without Node types (the package tsconfig has none): atob +
        // TextDecoder are both platform globals, and the art is UTF-8.
        const bytes = Uint8Array.from(atob(asset.data), (c) => c.charCodeAt(0));
        const decoded = new TextDecoder().decode(bytes);
        expect(decoded.length).toBeGreaterThan(0);
        if (asset.kind === 'svg') {
          expect(decoded).toContain('<svg');
          for (const forbidden of ['<script', 'onload=', 'href="http', 'xlink:href="http']) {
            expect(decoded.toLowerCase(), `${asset.id} must not contain ${forbidden}`).not.toContain(
              forbidden
            );
          }
        }
      }
    });

    it(`${name} blinks sanely when it blinks`, () => {
      const blink = gauge.motion?.blink;
      if (!blink?.enabled) return;
      expect(blink.period_ms ?? 500).toBeGreaterThan(0);
      const duty = blink.duty ?? 0.5;
      expect(duty).toBeGreaterThan(0);
      expect(duty).toBeLessThanOrEqual(1);
    });
  }
});
