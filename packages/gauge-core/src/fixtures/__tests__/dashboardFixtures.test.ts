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

describe('dashboard fixture painters', () => {
  const all = fixtures();

  it('finds the fixture gauges', () => {
    expect(all.length).toBeGreaterThan(0);
  });

  for (const { path, gauge } of all) {
    const name = path.slice(FIXTURE_ROOT.length + 1).replace(/\\/g, '/');
    const source = gauge.renderer.source;
    const isShell = gauge.renderer.id.includes('shell');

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
      // The shell is static-only by design; every dial animates a needle.
      if (!isShell) {
        expect(painter.drawDynamic, 'dials must animate a needle').toBeTypeOf('function');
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
            // A dynamic frame without a path is a needle that vanished.
            expect(ops.some((op) => op.op === 'fill' || op.op === 'stroke')).toBe(true);
          }
        }
      }
    });

    if (!isShell) {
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
        const SCALE_POINTS: Record<string, [number, number, number]> = {
          'integrale-speed': [0, 120, 240],
          'integrale-tach': [1000, 5000, 9000],
          'integrale-aux-boost': [100, 160, 220],
          'integrale-aux-volt': [9, 12, 15],
          'integrale-aux-fuel': [0, 0.5, 1],
          'integrale-aux-temp': [50, 90, 130],
        };
        const points = SCALE_POINTS[gauge.renderer.id];
        expect(points, `declare the printed scale points for ${gauge.renderer.id}`).toBeTruthy();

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
