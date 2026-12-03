/**
 * `led` — boolean indicator lamp. On when the value is above the range
 * midpoint (so 0/1 channels and threshold-driven switches both work).
 */

import type { GaugeRenderer } from './types';
import { darkenColor, lightenColor } from '../draw/drawUtils';
import { drawText, formatValue, rangePct } from './paint';

const ledRenderer: GaugeRenderer = {
  id: 'led',
  family: 'indicator',

  drawStatic(frame, sink) {
    const { style } = frame;
    const minDim = Math.min(frame.width, frame.height);
    const titleSize = Math.max(8, style.title.size * minDim);

    // Subtle socket plate so an off lamp is still visible.
    sink.setFillStyle(darkenColor(style.palette.face, 6));
    sink.roundRect(0, 0, frame.width, frame.height, minDim * style.face.radius * 0.5);
    sink.fill();

    drawText(sink, {
      text: style.title.transform === 'upper' ? frame.name.toUpperCase() : frame.name,
      x: frame.width / 2,
      y: frame.height - titleSize,
      font: style.title.font,
      sizePx: titleSize,
      color: style.palette.label,
      align: 'center',
      baseline: 'middle',
      maxWidth: frame.width * 0.94,
      fit: 'truncate',
    });
  },

  drawDynamic(frame, sink) {
    const { style, data } = frame;
    const minDim = Math.min(frame.width, frame.height);
    const radius = Math.min(frame.width, frame.height * 0.62) * 0.34;
    const cx = frame.width / 2;
    const cy = frame.height * 0.42;
    const on = rangePct(frame.values.zone, data) >= 0.5;

    const color =
      frame.zone === 'crit' ? style.palette.crit : frame.zone === 'warn' ? style.palette.warn : style.palette.needle;

    if (on) {
      sink.save();
      if (style.needle.glow > 0) {
        sink.setShadow({ color, blur: 8 + style.needle.glow * 18, offsetX: 0, offsetY: 0 });
      }
      sink.beginPath();
      sink.arc(cx, cy, radius, 0, Math.PI * 2);
      sink.setFillStyle(lightenColor(color, 12));
      sink.fill();
      sink.restore();

      sink.beginPath();
      sink.arc(cx - radius * 0.3, cy - radius * 0.3, radius * 0.35, 0, Math.PI * 2);
      sink.setFillStyle('rgba(255, 255, 255, 0.35)');
      sink.fill();
    } else {
      sink.beginPath();
      sink.arc(cx, cy, radius, 0, Math.PI * 2);
      sink.setFillStyle(darkenColor(style.palette.face, 30));
      sink.fill();
      sink.setStrokeStyle(darkenColor(style.palette.face, 45));
      sink.setLineWidth(Math.max(1, minDim * 0.01));
      sink.stroke();
    }

    // Live value under the lamp (small, optional-feeling but useful).
    drawText(sink, {
      text: formatValue(frame.values.value, data.digits),
      x: frame.width / 2,
      y: cy + radius + Math.max(8, minDim * 0.08),
      font: style.readout.font,
      sizePx: Math.max(8, style.readout.size * minDim * 0.5),
      color: on ? style.palette.value : style.palette.trim,
      align: 'center',
      baseline: 'middle',
      maxWidth: frame.width * 0.9,
      fit: 'shrink',
    });
  },
};

export { ledRenderer };
