/**
 * `digital-readout` — big numeric display with optional plate and title.
 * The pure typography gauge: no needle, no ticks.
 */

import type { GaugeRenderer } from './types';
import { drawText, facePaint, formatValue, zoneColor } from './paint';
import type { RenderFrame } from './types';

function layout(frame: RenderFrame) {
  const minDim = Math.min(frame.width, frame.height);
  return {
    valueSize: Math.max(10, frame.style.readout.size * minDim),
    titleSize: Math.max(8, frame.style.title.size * minDim),
    minDim,
  };
}

const readoutRenderer: GaugeRenderer = {
  id: 'digital-readout',
  family: 'readout',

  drawStatic(frame, sink) {
    const { style } = frame;
    const l = layout(frame);

    // Face.
    sink.setFillStyle(facePaint(sink, style, 0, 0, frame.width, frame.height));
    sink.roundRect(0, 0, frame.width, frame.height, l.minDim * style.face.radius * 0.5);
    sink.fill();

    // Title.
    drawText(sink, {
      text: style.title.transform === 'upper' ? frame.name.toUpperCase() : frame.name,
      x: frame.width / 2,
      y: frame.height * 0.16,
      font: style.title.font,
      sizePx: l.titleSize,
      color: style.palette.label,
      align: 'center',
      baseline: 'middle',
      maxWidth: frame.width * 0.9,
      fit: 'truncate',
    });

    // Readout plate (static; digits are dynamic).
    if (style.readout.plate) {
      const plateW = frame.width * 0.86;
      const plateH = l.valueSize * 1.5;
      sink.setFillStyle(style.palette.plate);
      sink.roundRect(
        frame.width / 2 - plateW / 2,
        frame.height * 0.5 - plateH / 2,
        plateW,
        plateH,
        style.readout.plateRadius * plateH,
      );
      sink.fill();
    }
  },

  drawDynamic(frame, sink) {
    const { style, data } = frame;
    const l = layout(frame);
    const units = data.units ? (style.readout.unitInline ? ` ${data.units}` : '') : '';

    drawText(sink, {
      text: `${formatValue(frame.values.value, data.digits)}${units}`,
      x: style.readout.align === 'left' ? frame.width * 0.07 : style.readout.align === 'right' ? frame.width * 0.93 : frame.width / 2,
      y: frame.height * 0.5,
      font: style.readout.font,
      sizePx: l.valueSize,
      color: frame.spikeActive ? style.palette.crit : zoneColor(frame.zone, style),
      align: style.readout.align,
      baseline: 'middle',
      maxWidth: frame.width * 0.9,
      fit: 'shrink',
      shadow: style.effects.textShadow ? { color: 'rgba(0,0,0,0.55)', blur: 2 } : null,
    });

    // Units below the value when not inline.
    if (data.units && !style.readout.unitInline) {
      drawText(sink, {
        text: data.units,
        x: frame.width / 2,
        y: frame.height * 0.5 + l.valueSize * 0.75,
        font: style.labels.font,
        sizePx: Math.max(8, l.valueSize * 0.32),
        color: style.palette.trim,
        align: 'center',
        baseline: 'middle',
        maxWidth: frame.width * 0.8,
        fit: 'truncate',
      });
    }
  },
};

export { readoutRenderer };
