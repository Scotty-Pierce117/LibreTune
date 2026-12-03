/**
 * Sink tests — CanvasSink mapping, declarative text fitting, and the
 * record → replay round-trip.
 *
 * All tests draw into recording proxies (no rasterizer): CanvasSink is
 * verified by the ctx calls it emits, and the round-trip proves that a
 * RecordingSink op stream replays onto a canvas with byte-identical
 * calls — the property the sandbox-worker path and SVG export will both
 * depend on.
 */

import { describe, it, expect } from 'vitest';
import { createRecordingContext } from '../../golden/recordingContext';
import { CanvasSink } from '../canvas';
import { RecordingSink, replayDrawOps, type DrawOp } from '../record';
import type { DrawSink } from '../sink';

/** A drawing script that exercises the whole sink surface. */
function drawScript(sink: DrawSink): void {
  sink.save();
  sink.translate(10, 20);
  sink.rotate(0.5);
  sink.scale(2, 2);

  const bg = sink.createLinearGradient(0, 0, 0, 100, [
    { offset: 0, color: '#10131a' },
    { offset: 1, color: '#1c2230' },
  ]);
  sink.setFillStyle(bg);
  sink.fillRect(0, 0, 100, 100);

  const hub = sink.createRadialGradient(-4, -4, 0, 0, 0, 12, [
    { offset: 0, color: '#aaaaaa' },
    { offset: 0.5, color: '#666666' },
    { offset: 1, color: '#444444' },
  ]);

  sink.beginPath();
  sink.moveTo(50, 50);
  sink.arc(50, 50, 40, 0, Math.PI, true);
  sink.quadraticCurveTo(20, 20, 10, 10);
  sink.bezierCurveTo(5, 5, 15, 5, 20, 10);
  sink.rect(2, 2, 8, 8);
  sink.closePath();
  sink.setFillStyle('#ff2d55');
  sink.setStrokeStyle(hub);
  sink.setLineWidth(2.5);
  sink.setLineCap('round');
  sink.setLineJoin('round');
  sink.setLineDash([4, 2], 1);
  sink.setGlobalAlpha(0.9);
  sink.fill('evenodd');
  sink.stroke();

  sink.setShadow({ color: 'rgba(0,0,0,0.5)', blur: 8, offsetX: 3, offsetY: 3 });
  sink.fillText({
    text: 'RPM',
    x: 50,
    y: 90,
    font: 'bold 12px GoldenSans',
    color: '#e2e8f0',
    align: 'center',
    baseline: 'middle',
    shadow: { color: 'rgba(0,0,0,0.4)', blur: 2 },
  });
  sink.setShadow(null);
  sink.clip();

  sink.beginPath();
  sink.ellipse(50, 10, 20, 5, 0.25, 0, Math.PI * 2);
  sink.setStrokeStyle('#94a3b8');
  sink.stroke();
  sink.strokeText(
    { text: 'OUTLINE', x: 5, y: 5, font: '10px GoldenSans', color: '#5eead4' },
    1.5,
  );

  sink.restore();
}

describe('CanvasSink', () => {
  it('maps sink calls 1:1 onto the context', () => {
    const rec = createRecordingContext();
    const sink = new CanvasSink(rec.ctx);
    drawScript(sink);
    const ops = rec.ops;

    // Spot-check the shapes the mapping must preserve.
    expect(ops[0]).toEqual({ op: 'save', args: [] });
    expect(ops).toContainEqual({ op: 'translate', args: [10, 20] });
    expect(ops).toContainEqual({ op: 'rotate', args: [0.5] });
    expect(ops).toContainEqual({ op: 'scale', args: [2, 2] });
    expect(ops).toContainEqual({ op: 'fill', args: ['evenodd'] });
    expect(ops).toContainEqual({ op: 'set', args: ['lineCap', 'round'] });
    expect(ops).toContainEqual({ op: 'set', args: ['fillStyle', { $grad: 1 }] });
    expect(ops).toContainEqual({ op: 'set', args: ['strokeStyle', { $grad: 2 }] });
    expect(ops).toContainEqual({ op: 'addColorStop', args: [1, 0, '#10131a'] });
    expect(ops).toContainEqual({ op: 'set', args: ['globalAlpha', 0.9] });
    expect(ops).toContainEqual({ op: 'clip', args: [] });
    expect(ops[ops.length - 1]).toEqual({ op: 'restore', args: [] });
  });

  it('shrinks text to maxWidth by scaling the px font size', () => {
    const rec = createRecordingContext();
    const sink = new CanvasSink(rec.ctx);
    // 'ABCDEFG' → 7 chars × 7px = 49px wide in the recording measure stub.
    sink.fillText({
      text: 'ABCDEFG',
      x: 0,
      y: 0,
      font: '14px GoldenSans',
      color: '#fff',
      maxWidth: 24.5, // exactly half → font must halve to 7px
      fit: 'shrink',
    });
    // The measure pass sets the unscaled font first; the LAST font set is
    // the one the text draws with.
    const fontSets = rec.ops.filter((o) => o.op === 'set' && o.args[0] === 'font');
    expect(fontSets[fontSets.length - 1]).toEqual({
      op: 'set',
      args: ['font', '7px GoldenSans'],
    });
  });

  it('truncates overflowing text with an ellipsis', () => {
    const rec = createRecordingContext();
    const sink = new CanvasSink(rec.ctx);
    // 'ABCDEFGHIJ' → 70px; maxWidth 25 fits at most 'ABC…' (4 chars = 28px? no — 28 > 25 → 'AB…' = 21px).
    sink.fillText({
      text: 'ABCDEFGHIJ',
      x: 0,
      y: 0,
      font: '14px GoldenSans',
      color: '#fff',
      maxWidth: 25,
      fit: 'truncate',
    });
    const textOps = rec.ops.filter((o) => o.op === 'fillText');
    expect(textOps).toEqual([{ op: 'fillText', args: ['AB…', 0, 0] }]);
  });

  it('leaves text untouched when it fits or no fit mode is given', () => {
    const rec = createRecordingContext();
    const sink = new CanvasSink(rec.ctx);
    sink.fillText({ text: 'OK', x: 1, y: 2, font: '10px GoldenSans', color: '#fff', maxWidth: 5, fit: 'shrink' });
    expect(rec.ops).toContainEqual({ op: 'set', args: ['font', '10px GoldenSans'] });
    expect(rec.ops).toContainEqual({ op: 'fillText', args: ['OK', 1, 2] });
  });
});

describe('record → replay round-trip', () => {
  it('replays a recorded op stream with byte-identical ctx calls', () => {
    // Direct: draw straight through CanvasSink onto a recording ctx.
    const direct = createRecordingContext();
    drawScript(new CanvasSink(direct.ctx));

    // Recorded: draw through RecordingSink, then replay onto another ctx.
    const recorder = new RecordingSink();
    drawScript(recorder);
    const ops: DrawOp[] = recorder.getOps();
    const replayed = createRecordingContext();
    replayDrawOps(new CanvasSink(replayed.ctx), ops);

    expect(JSON.stringify(replayed.ops)).toBe(JSON.stringify(direct.ops));
  });

  it('records gradient creation inline and resolves tokens on replay', () => {
    const recorder = new RecordingSink();
    const g = recorder.createLinearGradient(0, 0, 0, 10, [
      { offset: 0, color: '#000' },
      { offset: 1, color: '#fff' },
    ]);
    recorder.setFillStyle(g);
    recorder.fillRect(0, 0, 5, 5);
    const ops = recorder.getOps();

    expect(ops[0]).toEqual({
      op: 'linearGradient',
      id: 1,
      x0: 0,
      y0: 0,
      x1: 0,
      y1: 10,
      stops: [
        { offset: 0, color: '#000' },
        { offset: 1, color: '#fff' },
      ],
    });
    expect(ops[1]).toEqual({ op: 'fillStyle', style: { __ltGradientId: 1 } });

    // Replay resolves the token back to a real gradient call chain.
    const rec = createRecordingContext();
    replayDrawOps(new CanvasSink(rec.ctx), ops);
    expect(rec.ops).toContainEqual({ op: 'createLinearGradient', args: [0, 0, 0, 10] });
    expect(rec.ops).toContainEqual({ op: 'addColorStop', args: [1, 0, '#000'] });
    expect(rec.ops).toContainEqual({ op: 'set', args: ['fillStyle', { $grad: 1 }] });
    expect(rec.ops).toContainEqual({ op: 'fillRect', args: [0, 0, 5, 5] });
  });
});
