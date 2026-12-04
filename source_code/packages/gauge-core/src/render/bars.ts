/**
 * Bar renderers — `h-bar`, `v-bar`, and `segmented-bar`.
 *
 * Static layer: face, track, tick marks, min/max labels, title.
 * Dynamic layer: fill (solid or segmented), value text, peak marker.
 */

import type { DrawSink } from '../draw/sink';
import { darkenColor } from '../draw/drawUtils';
import type { GaugeRenderer } from './types';
import { drawText, facePaint, formatValue, rangePct, tickLabel, zoneColor } from './paint';
import type { RenderFrame } from './types';

export interface BarOptions {
  id: string;
  orientation: 'horizontal' | 'vertical';
  /** Fill in discrete segments rather than a continuous bar. */
  segmented: boolean;
}

interface BarLayout {
  track: { x: number; y: number; w: number; h: number };
  radius: number;
  valueSize: number;
  titleSize: number;
}

function layout(frame: RenderFrame, opts: BarOptions): BarLayout {
  const pad = Math.max(6, Math.min(frame.width, frame.height) * 0.06);
  const valueSize = Math.max(8, frame.style.readout.size * Math.min(frame.width, frame.height));
  const titleSize = Math.max(8, frame.style.title.size * Math.min(frame.width, frame.height));

  if (opts.orientation === 'horizontal') {
    const trackH = Math.max(10, frame.height * 0.24);
    return {
      track: {
        x: pad,
        y: frame.height * 0.52 - trackH / 2,
        w: Math.max(10, frame.width - pad * 2),
        h: trackH,
      },
      radius: Math.min(frame.height, trackH) * 0.3,
      valueSize,
      titleSize,
    };
  }

  const trackW = Math.max(10, frame.width * 0.3);
  return {
    track: {
      x: frame.width / 2 - trackW / 2,
      y: pad + titleSize * 1.6,
      w: trackW,
      h: Math.max(10, frame.height - pad * 2 - titleSize * 1.6 - valueSize * 1.8),
    },
    radius: Math.min(frame.width, trackW) * 0.3,
    valueSize,
    titleSize,
  };
}

function drawStatic(frame: RenderFrame, sink: DrawSink, opts: BarOptions): void {
  const { style, data } = frame;
  const l = layout(frame, opts);
  const { track } = l;

  // Face / component background.
  sink.setFillStyle(
    facePaint(sink, style, 0, 0, frame.width, frame.height),
  );
  sink.roundRect(0, 0, frame.width, frame.height, Math.min(frame.width, frame.height) * style.face.radius * 0.5);
  sink.fill();

  // Track.
  sink.setFillStyle(darkenColor(style.palette.face, 24));
  sink.roundRect(track.x, track.y, track.w, track.h, l.radius);
  sink.fill();

  // Zone ticks (warn/crit marks on the track edge).
  const marks: Array<[number | null, string]> = [
    [data.low_warn ?? null, style.palette.warn],
    [data.warn ?? null, style.palette.warn],
    [data.low_crit ?? null, style.palette.crit],
    [data.crit ?? null, style.palette.crit],
  ];
  sink.setGlobalAlpha(0.85);
  for (const [value, color] of marks) {
    if (value == null) continue;
    const pct = rangePct(value, data);
    sink.setFillStyle(color);
    if (opts.orientation === 'horizontal') {
      const x = track.x + pct * track.w;
      sink.fillRect(x - 1, track.y - 3, 2, track.h + 6);
    } else {
      const y = track.y + track.h - pct * track.h;
      sink.fillRect(track.x - 3, y - 1, track.w + 6, 2);
    }
  }
  sink.setGlobalAlpha(1);

  // Title.
  drawText(sink, {
    text: style.title.transform === 'upper' ? frame.name.toUpperCase() : frame.name,
    x: opts.orientation === 'horizontal' ? track.x : frame.width / 2,
    y: opts.orientation === 'horizontal' ? track.y - l.titleSize * 1.2 : l.titleSize * 0.6,
    font: style.title.font,
    sizePx: l.titleSize,
    color: style.palette.label,
    align: opts.orientation === 'horizontal' ? 'left' : 'center',
    baseline: 'middle',
    maxWidth: track.w,
    fit: 'truncate',
  });

  // Min/max labels at the track ends.
  const span = data.range.max - data.range.min;
  const labelSize = Math.max(7, l.valueSize * 0.55);
  if (opts.orientation === 'horizontal') {
    drawText(sink, {
      text: tickLabel(data.range.min, span),
      x: track.x,
      y: track.y + track.h + labelSize,
      font: style.labels.font,
      sizePx: labelSize,
      color: style.palette.trim,
      align: 'left',
      baseline: 'middle',
    });
    drawText(sink, {
      text: tickLabel(data.range.max, span),
      x: track.x + track.w,
      y: track.y + track.h + labelSize,
      font: style.labels.font,
      sizePx: labelSize,
      color: style.palette.trim,
      align: 'right',
      baseline: 'middle',
    });
  }
}

function drawDynamic(frame: RenderFrame, sink: DrawSink, opts: BarOptions): void {
  const { style, data } = frame;
  const l = layout(frame, opts);
  const { track } = l;
  const pct = rangePct(frame.values.bar, data);
  const color = frame.zone === 'normal' ? style.palette.needle : zoneColor(frame.zone, style);

  if (opts.segmented) {
    const segments = Math.max(4, Math.round(style.ticks.major) || 20);
    const gap = Math.max(1, (opts.orientation === 'horizontal' ? track.w : track.h) * 0.012);
    const segLength =
      ((opts.orientation === 'horizontal' ? track.w : track.h) - gap * (segments - 1)) / segments;
    const lit = Math.round(pct * segments);
    sink.setFillStyle(color);
    for (let i = 0; i < segments; i++) {
      if (i >= lit) break;
      if (opts.orientation === 'horizontal') {
        const x = track.x + i * (segLength + gap);
        sink.roundRect(x, track.y, segLength, track.h, Math.min(segLength, track.h) * 0.25);
      } else {
        const y = track.y + track.h - (i + 1) * (segLength + gap);
        sink.roundRect(track.x, y, track.w, segLength, Math.min(track.w, segLength) * 0.25);
      }
      sink.fill();
    }
  } else if (pct > 0.001) {
    sink.save();
    if (style.needle.glow > 0) {
      sink.setShadow({
        color: style.palette.glow,
        blur: 4 + style.needle.glow * 10,
        offsetX: 0,
        offsetY: 0,
      });
    }
    sink.setFillStyle(color);
    if (opts.orientation === 'horizontal') {
      sink.roundRect(track.x, track.y, Math.max(l.radius, track.w * pct), track.h, l.radius);
    } else {
      const h = Math.max(l.radius, track.h * pct);
      sink.roundRect(track.x, track.y + track.h - h, track.w, h, l.radius);
    }
    sink.fill();
    sink.restore();
  }

  // Peak marker.
  if (frame.peakValue != null && data.peak_hold) {
    const peakPct = rangePct(frame.peakValue, data);
    sink.setFillStyle(style.palette.trim);
    if (opts.orientation === 'horizontal') {
      const x = track.x + peakPct * track.w;
      sink.fillRect(x - 1, track.y - 2, 2, track.h + 4);
    } else {
      const y = track.y + track.h - peakPct * track.h;
      sink.fillRect(track.x - 2, y - 1, track.w + 4, 2);
    }
  }

  // Value text.
  const units = data.units ? ` ${data.units}` : '';
  const text = `${formatValue(frame.values.value, data.digits)}${units}`;
  if (opts.orientation === 'horizontal') {
    drawText(sink, {
      text,
      x: track.x + track.w,
      y: track.y + track.h + l.valueSize * 0.9,
      font: style.readout.font,
      sizePx: l.valueSize,
      color: frame.spikeActive ? style.palette.crit : style.palette.value,
      align: 'right',
      baseline: 'middle',
      maxWidth: track.w,
      fit: 'shrink',
    });
  } else {
    drawText(sink, {
      text,
      x: frame.width / 2,
      y: track.y + track.h + l.valueSize * 1.1,
      font: style.readout.font,
      sizePx: l.valueSize,
      color: frame.spikeActive ? style.palette.crit : style.palette.value,
      align: 'center',
      baseline: 'middle',
      maxWidth: frame.width * 0.95,
      fit: 'shrink',
    });
  }
}

/** Create a bar renderer. */
export function createBarRenderer(opts: BarOptions): GaugeRenderer {
  return {
    id: opts.id,
    family: 'bars',
    drawStatic: (frame, sink) => drawStatic(frame, sink, opts),
    drawDynamic: (frame, sink) => drawDynamic(frame, sink, opts),
  };
}
