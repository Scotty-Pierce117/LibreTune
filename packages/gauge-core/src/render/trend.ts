/**
 * Time-series renderers — `trend` (line chart with fill and live dot) and
 * `histogram` (distribution of recent samples). Both read the host-provided
 * sample history.
 */

import type { DrawSink } from '../draw/sink';
import { darkenColor, lightenColor } from '../draw/drawUtils';
import type { GaugeRenderer } from './types';
import { drawText, facePaint, formatValue, rangePct } from './paint';
import type { RenderFrame } from './types';

interface Panel {
  x: number;
  y: number;
  w: number;
  h: number;
}

function panel(frame: RenderFrame): { panel: Panel; titleSize: number; pad: number; titleH: number } {
  const pad = Math.max(6, Math.min(frame.width, frame.height) * 0.05);
  const titleSize = Math.max(8, frame.style.title.size * Math.min(frame.width, frame.height));
  const titleH = titleSize * 1.6;
  return {
    pad,
    titleSize,
    titleH,
    panel: {
      x: pad,
      y: pad + titleH,
      w: Math.max(10, frame.width - pad * 2),
      h: Math.max(10, frame.height - pad * 2 - titleH),
    },
  };
}

function drawPanelChrome(frame: RenderFrame, sink: DrawSink, p: Panel): void {
  const { style } = frame;
  sink.setFillStyle(facePaint(sink, style, 0, 0, frame.width, frame.height));
  sink.roundRect(0, 0, frame.width, frame.height, Math.min(frame.width, frame.height) * style.face.radius * 0.5);
  sink.fill();

  sink.setFillStyle(darkenColor(style.palette.face, 12));
  sink.roundRect(p.x, p.y, p.w, p.h, Math.min(p.w, p.h) * 0.06);
  sink.fill();

  sink.setStrokeStyle('rgba(148, 163, 184, 0.16)');
  sink.setLineWidth(1);
  for (let i = 1; i < 4; i++) {
    const y = p.y + (p.h * i) / 4;
    sink.beginPath();
    sink.moveTo(p.x, y);
    sink.lineTo(p.x + p.w, y);
    sink.stroke();
  }
}

function drawTitleAndLimits(
  frame: RenderFrame,
  sink: DrawSink,
  p: Panel,
  titleSize: number,
): void {
  const { style, data } = frame;
  drawText(sink, {
    text: style.title.transform === 'upper' ? frame.name.toUpperCase() : frame.name,
    x: p.x,
    y: p.y - titleSize * 0.9,
    font: style.title.font,
    sizePx: titleSize,
    color: style.palette.label,
    align: 'left',
    baseline: 'middle',
    maxWidth: p.w * 0.6,
    fit: 'truncate',
  });
  const labelSize = Math.max(7, titleSize * 0.72);
  drawText(sink, {
    text: formatValue(data.range.max, 0),
    x: p.x + p.w,
    y: p.y + labelSize * 0.6,
    font: style.labels.font,
    sizePx: labelSize,
    color: style.palette.trim,
    align: 'right',
    baseline: 'middle',
  });
  drawText(sink, {
    text: formatValue(data.range.min, 0),
    x: p.x + p.w,
    y: p.y + p.h - labelSize * 0.6,
    font: style.labels.font,
    sizePx: labelSize,
    color: style.palette.trim,
    align: 'right',
    baseline: 'middle',
  });
}

function normalizedPoints(frame: RenderFrame, p: Panel): Array<{ x: number; y: number }> {
  const history = frame.history;
  const count = Math.max(2, Math.min(history.length, 120));
  if (history.length >= 2) {
    const start = history.length - count;
    return history.slice(start).map((v, i) => ({
      x: p.x + (p.w * i) / (count - 1),
      y: p.y + p.h - rangePct(v, frame.data) * p.h,
    }));
  }
  // No history yet: a flat line at the current value (steady, not random).
  const y = p.y + p.h - rangePct(frame.values.value, frame.data) * p.h;
  return [
    { x: p.x, y },
    { x: p.x + p.w, y },
  ];
}

const trendRenderer: GaugeRenderer = {
  id: 'trend',
  family: 'timeseries',

  drawStatic(frame, sink) {
    const { style } = frame;
    const { panel: p, titleSize } = panel(frame);
    drawPanelChrome(frame, sink, p);
    drawTitleAndLimits(frame, sink, p, titleSize);
    void style;
  },

  drawDynamic(frame, sink) {
    const { style, data } = frame;
    const { panel: p } = panel(frame);
    const points = normalizedPoints(frame, p);
    const color = frame.zone === 'normal' ? style.palette.needle : style.palette.crit;

    // Area fill under the line.
    const fill = sink.createLinearGradient(0, p.y, 0, p.y + p.h, [
      { offset: 0, color: `${color}55` },
      { offset: 1, color: `${color}08` },
    ]);
    sink.beginPath();
    sink.moveTo(points[0].x, p.y + p.h);
    for (const pt of points) sink.lineTo(pt.x, pt.y);
    sink.lineTo(points[points.length - 1].x, p.y + p.h);
    sink.closePath();
    sink.setFillStyle(fill);
    sink.fill();

    // Line.
    sink.beginPath();
    sink.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) sink.lineTo(points[i].x, points[i].y);
    sink.setStrokeStyle(color);
    sink.setLineWidth(Math.max(1.2, Math.min(frame.width, frame.height) * 0.012));
    sink.setLineCap('round');
    sink.setLineJoin('round');
    sink.stroke();

    // Live dot.
    const last = points[points.length - 1];
    sink.save();
    sink.setShadow({ color, blur: 8, offsetX: 0, offsetY: 0 });
    sink.beginPath();
    sink.arc(last.x, last.y, Math.max(2.5, Math.min(frame.width, frame.height) * 0.02), 0, Math.PI * 2);
    sink.setFillStyle(lightenColor(color, 30));
    sink.fill();
    sink.restore();

    // Current value, top-right.
    drawText(sink, {
      text: `${formatValue(frame.values.value, data.digits)}${data.units ? ` ${data.units}` : ''}`,
      x: p.x + p.w,
      y: p.y - Math.max(8, style.title.size * Math.min(frame.width, frame.height)) * 0.9,
      font: style.readout.font,
      sizePx: Math.max(9, style.readout.size * Math.min(frame.width, frame.height)),
      color: frame.spikeActive ? style.palette.crit : style.palette.value,
      align: 'right',
      baseline: 'middle',
      maxWidth: p.w * 0.4,
      fit: 'shrink',
    });
  },
};

const histogramRenderer: GaugeRenderer = {
  id: 'histogram',
  family: 'timeseries',

  drawStatic(frame, sink) {
    const { panel: p, titleSize } = panel(frame);
    drawPanelChrome(frame, sink, p);
    drawTitleAndLimits(frame, sink, p, titleSize);
  },

  drawDynamic(frame, sink) {
    const { style } = frame;
    const { panel: p } = panel(frame);
    const buckets = 24;
    const counts = new Array<number>(buckets).fill(0);
    for (const sample of frame.history) {
      const idx = Math.min(buckets - 1, Math.floor(rangePct(sample, frame.data) * buckets));
      counts[idx] += 1;
    }
    const maxCount = Math.max(1, ...counts);
    const gap = Math.max(1, p.w * 0.004);
    const barW = (p.w - gap * (buckets - 1)) / buckets;

    for (let i = 0; i < buckets; i++) {
      const h = (counts[i] / maxCount) * (p.h - 2);
      if (h <= 0) continue;
      const x = p.x + i * (barW + gap);
      sink.setFillStyle(i / buckets >= 0.8 ? style.palette.warn : style.palette.needle);
      sink.roundRect(x, p.y + p.h - h, barW, h, Math.min(barW, 2));
      sink.fill();
    }

    // Current value marker.
    const x = p.x + rangePct(frame.values.value, frame.data) * p.w;
    sink.setFillStyle(style.palette.crit);
    sink.fillRect(x - 1, p.y, 2, p.h);

    drawText(sink, {
      text: `${formatValue(frame.values.value, frame.data.digits)}${frame.data.units ? ` ${frame.data.units}` : ''}`,
      x: p.x + p.w,
      y: p.y - Math.max(8, style.title.size * Math.min(frame.width, frame.height)) * 0.9,
      font: style.readout.font,
      sizePx: Math.max(9, style.readout.size * Math.min(frame.width, frame.height)),
      color: style.palette.value,
      align: 'right',
      baseline: 'middle',
      maxWidth: p.w * 0.4,
      fit: 'shrink',
    });
  },
};

export { histogramRenderer, trendRenderer };
