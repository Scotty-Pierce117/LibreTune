/**
 * `led` — a stateful indicator lamp.
 *
 * An LED has two states, and each state may be artwork: `style.lamp.onImage`
 * and `style.lamp.offImage` name embedded assets (PNG, GIF or inline SVG)
 * which the host swaps as the channel crosses `data.on_when`. That is the
 * whole point of the element — a warning light baked into a background
 * picture can never go out.
 *
 * With no artwork configured the renderer falls back to its procedural lamp
 * (a domed lens), which is what every gauge authored before lamp artwork
 * existed expects. A lamp with `style.lamp.text_only` is the exception: it
 * is a printed word tell-tale, drawn as coloured text with no lens at all.
 * State always comes from the host (`frame.lamp`), never from this file, so
 * the rule lives in one place and a painter sees the same answer.
 */

import type { GaugeRenderer, RenderFrame } from './types';
import type { DrawSink } from '../draw/sink';
import { darkenColor, lightenColor } from '../draw/drawUtils';
import type { ImageFit } from '../generated/ImageFit';
import { drawText, formatValue } from './paint';

/** Intrinsic pixel size of a drawable, or null when it is not known yet. */
function imageSize(img: CanvasImageSource): { w: number; h: number } | null {
  const any = img as unknown as {
    naturalWidth?: number;
    naturalHeight?: number;
    width?: number;
    height?: number;
  };
  const w = any.naturalWidth ?? any.width ?? 0;
  const h = any.naturalHeight ?? any.height ?? 0;
  return w > 0 && h > 0 ? { w, h } : null;
}

/** Place artwork inside the gauge box according to `fit`. */
function placeImage(
  img: CanvasImageSource,
  boxW: number,
  boxH: number,
  fit: ImageFit,
): { dx: number; dy: number; dw: number; dh: number } {
  const size = imageSize(img);
  if (!size || fit === 'fill') {
    return { dx: 0, dy: 0, dw: boxW, dh: boxH };
  }
  const sx = boxW / size.w;
  const sy = boxH / size.h;
  const scale = fit === 'cover' ? Math.max(sx, sy) : Math.min(sx, sy);
  const dw = size.w * scale;
  const dh = size.h * scale;
  return { dx: (boxW - dw) / 2, dy: (boxH - dh) / 2, dw, dh };
}

/** True when the lamp has any artwork configured. */
function hasArt(frame: RenderFrame): boolean {
  const { lamp } = frame.style;
  return Boolean(lamp.onImage || lamp.offImage);
}

/** Split a word tell-tale into at most two centred lines. */
function labelLines(name: string): string[] {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length <= 1) return [name.trim()];
  return [words[0], words.slice(1).join(' ')];
}

/**
 * A word tell-tale (`style.lamp.text_only`): no lens and no artwork, only the
 * gauge name, lit in `palette.label` and dimmed when off. Two lines when the
 * name has more than one word (`MAINT REQ'D`, `CRUISE CONTROL`), because that
 * is how the printed tell-tales in the reference clusters read.
 */
function drawTextLamp(frame: RenderFrame, sink: DrawSink): void {
  const { style, lamp } = frame;
  const minDim = Math.min(frame.width, frame.height);
  const lines = labelLines(frame.name);
  // One size for every line. Letting `fit: shrink` do it would shrink only the
  // longest line, so `MAINT` and `REQ'D` would come out at different sizes.
  // 0.62 em is a conservative average advance for a bold sans.
  const longest = lines.reduce((a, b) => (b.length > a.length ? b : a), '');
  const widthCap = (frame.width * 0.94) / Math.max(1, longest.length * 0.62);
  const heightCap = (frame.height * 0.92) / (lines.length * 1.12);
  const size = Math.max(6, Math.min(style.title.size * minDim, widthCap, heightCap));
  const lineHeight = size * 1.12;
  const color = lamp.visible ? style.palette.label : darkenColor(style.palette.label, 72);
  const shadow =
    lamp.visible && style.lamp.glow > 0
      ? { color, blur: 4 + style.lamp.glow * 14, offsetX: 0, offsetY: 0 }
      : null;

  for (let i = 0; i < lines.length; i += 1) {
    const text = style.title.transform === 'upper' ? lines[i].toUpperCase() : lines[i];
    drawText(sink, {
      text,
      x: frame.width / 2,
      y: frame.height / 2 + (i - (lines.length - 1) / 2) * lineHeight,
      font: style.title.font,
      sizePx: size,
      color,
      align: 'center',
      baseline: 'middle',
      maxWidth: frame.width * 0.94,
      fit: 'shrink',
      shadow,
    });
  }
}

/**
 * The image to draw for the current state, plus the opacity to draw it at.
 *
 * An asymmetric pair (only one image set) is a validation warning, but the
 * renderer still has to do something sensible — and, crucially, *different*
 * in the two states: the state that has no image of its own borrows the one
 * the file does have, dimmed by `off_dim`. Without that the lamp would draw
 * the same picture at full opacity on and off, which is exactly the static
 * tell-tale this element exists to replace.
 */
function artworkFor(frame: RenderFrame): { id: string; alpha: number } | null {
  const { lamp } = frame.style;
  if (frame.lamp.visible) {
    if (lamp.onImage) return { id: lamp.onImage, alpha: 1 };
    if (lamp.offImage) return { id: lamp.offImage, alpha: lamp.offDim };
    return null;
  }
  if (lamp.offImage) return { id: lamp.offImage, alpha: 1 };
  if (lamp.onImage) return { id: lamp.onImage, alpha: lamp.offDim };
  return null;
}

const ledRenderer: GaugeRenderer = {
  id: 'led',
  family: 'indicator',

  drawStatic(frame, sink) {
    const { style } = frame;
    const minDim = Math.min(frame.width, frame.height);

    // Artwork carries its own housing, so the socket plate would sit under
    // the picture. The procedural lamp still needs it to be visible when off;
    // a text tell-tale is printed on the panel and has no lens at all.
    if (!hasArt(frame) && !style.lamp.textOnly) {
      sink.setFillStyle(darkenColor(style.palette.face, 6));
      sink.roundRect(0, 0, frame.width, frame.height, minDim * style.face.radius * 0.5);
      sink.fill();
    }

    // A text tell-tale's label is stateful (lit colour vs dimmed), so it is
    // drawn in the dynamic phase instead.
    if (style.lamp.textOnly) return;
    if (!style.lamp.label) return;
    const titleSize = Math.max(8, style.title.size * minDim);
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
    const { style, data, lamp } = frame;
    const minDim = Math.min(frame.width, frame.height);

    // Procedural lamp geometry (also the fallback when art is missing).
    const radius = Math.min(frame.width, frame.height * 0.62) * 0.34;
    const cx = frame.width / 2;
    const cy = frame.height * 0.42;

    const art = artworkFor(frame);
    const img = art ? frame.images.get(art.id) : null;

    if (style.lamp.textOnly) {
      drawTextLamp(frame, sink);
    } else if (art && img) {
      sink.save();
      if (lamp.visible && style.lamp.glow > 0) {
        sink.setShadow({
          color: style.palette.glow,
          blur: 6 + style.lamp.glow * 22,
          offsetX: 0,
          offsetY: 0,
        });
      }
      if (art.alpha < 1) sink.setGlobalAlpha(art.alpha);
      if (style.lamp.fit !== 'contain') {
        // `cover` legitimately overflows — keep it inside the gauge box.
        sink.beginPath();
        sink.rect(0, 0, frame.width, frame.height);
        sink.clip();
      }
      const rect = placeImage(img, frame.width, frame.height, style.lamp.fit);
      sink.drawImageAsset(art.id, rect.dx, rect.dy, rect.dw, rect.dh);
      sink.restore();
    } else {
      // Either no artwork was configured, or it has not decoded yet — the
      // host keeps drawing until it has, so this is never the final frame.
      const lit = lamp.visible;
      const color =
        frame.zone === 'crit'
          ? style.palette.crit
          : frame.zone === 'warn'
            ? style.palette.warn
            : style.palette.needle;

      if (lit) {
        sink.save();
        if (style.needle.glow > 0) {
          sink.setShadow({
            color,
            blur: 8 + style.needle.glow * 18,
            offsetX: 0,
            offsetY: 0,
          });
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
    }

    if (!style.lamp.value) return;
    const valueY = style.lamp.textOnly
      ? frame.height - Math.max(6, minDim * 0.06)
      : art && img
        ? frame.height - Math.max(8, minDim * 0.09)
        : cy + radius + Math.max(8, minDim * 0.08);
    drawText(sink, {
      text: formatValue(frame.values.value, data.digits),
      x: frame.width / 2,
      y: valueY,
      font: style.readout.font,
      sizePx: Math.max(8, style.readout.size * minDim * 0.5),
      color: lamp.visible ? style.palette.value : style.palette.trim,
      align: 'center',
      baseline: 'middle',
      maxWidth: frame.width * 0.9,
      fit: 'shrink',
    });
  },
};

export { ledRenderer };
