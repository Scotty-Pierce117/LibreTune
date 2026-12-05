import { describe, it, expect } from 'vitest';
import { FORBIDDEN_GLOBALS, validatePainterSource } from '../validate';
import { MAX_RENDERER_SOURCE_BYTES } from '../limits';

const VALID_SOURCE = `
function drawDynamic(ctx) {
  const s = ctx.style;
  const pct = ctx.data.range.max > ctx.data.range.min
    ? (ctx.values.needle - ctx.data.range.min) / (ctx.data.range.max - ctx.data.range.min)
    : 0;
  const sink = ctx.sink;
  sink.save();
  sink.setFillStyle(s.palette.needle);
  sink.beginPath();
  sink.arc(ctx.width / 2, ctx.height / 2, Math.min(ctx.width, ctx.height) * 0.4, 0, pct * Math.PI * 2);
  sink.lineTo(ctx.width / 2, ctx.height / 2);
  sink.closePath();
  sink.fill();
  sink.fillText({ text: String(ctx.values.value), x: ctx.width / 2, y: 12, font: '12px sans-serif', color: s.palette.value });
  sink.restore();
}
`;

describe('validatePainterSource', () => {
  it('accepts a typical drawing renderer', () => {
    const result = validatePainterSource(VALID_SOURCE);
    expect(result.ok).toBe(true);
    expect(result.diagnostics).toEqual([]);
  });

  it('rejects network and storage globals with a line number', () => {
    for (const global of ['fetch', 'WebSocket', 'localStorage', 'document', 'globalThis'] as const) {
      const result = validatePainterSource(`function drawDynamic(ctx) { ${global}('x'); }`);
      expect(result.ok).toBe(false);
      expect(result.diagnostics[0]?.message).toContain(global);
      expect(result.diagnostics[0]?.line).toBe(1);
    }
  });

  it('rejects eval and Function', () => {
    for (const source of [
      'function drawDynamic(ctx) { eval("1"); }',
      'function drawDynamic(ctx) { new Function("return 1")(); }',
    ]) {
      expect(validatePainterSource(source).ok).toBe(false);
    }
  });

  it('rejects reflection escape hatches', () => {
    for (const source of [
      'function drawDynamic(ctx) { ctx.sink.constructor("return 1")(); }',
      'function drawDynamic(ctx) { ctx.__proto__; }',
      'function drawDynamic(ctx) { Object.prototype; }',
    ]) {
      const result = validatePainterSource(source);
      expect(result.ok).toBe(false);
      expect(result.diagnostics.some((d) => /reflection/.test(d.message))).toBe(true);
    }
  });

  it('reports syntax errors with a location', () => {
    const result = validatePainterSource('function drawDynamic(ctx) {');
    expect(result.ok).toBe(false);
    expect(result.diagnostics[0]?.message).toMatch(/syntax error/i);
  });

  it('rejects module syntax (renderers are classic scripts)', () => {
    expect(validatePainterSource('import x from "y";').ok).toBe(false);
    expect(validatePainterSource('export const x = 1;').ok).toBe(false);
  });

  it('rejects timers and message passing', () => {
    for (const name of ['setTimeout', 'setInterval', 'postMessage', 'queueMicrotask'] as const) {
      expect(validatePainterSource(`function drawDynamic(ctx) { ${name}(() => 0, 1); }`).ok).toBe(
        false,
      );
    }
  });

  it('enforces the source budget', () => {
    const huge = `// ${'x'.repeat(MAX_RENDERER_SOURCE_BYTES + 10)}`;
    const result = validatePainterSource(huge);
    expect(result.ok).toBe(false);
    expect(result.diagnostics[0]?.message).toContain('budget');
  });

  it('rejects empty source', () => {
    expect(validatePainterSource('   ').ok).toBe(false);
  });

  it('keeps the forbidden list free of drawing names', () => {
    for (const allowed of ['arc', 'fill', 'stroke', 'text', 'gradient', 'lineTo']) {
      expect(FORBIDDEN_GLOBALS.has(allowed)).toBe(false);
    }
  });
});
