/**
 * The `ltgauge-draw/1` API reference, as text.
 *
 * Shown in the Code tab's help panel and reused as the AI system-prompt
 * appendix — one source of truth for "what a renderer may call".
 */

import { MAX_OPS_PER_FRAME, RENDER_TIMEOUT_MS } from './limits';

export const PAINTER_API_REFERENCE = `# ltgauge-draw/1

A renderer is a classic script (no import/export) that defines one or both:

  function drawStatic(ctx)  // face, ticks, labels, title — cached
  function drawDynamic(ctx) // needle, fills, value text — every frame

Both receive \`ctx\`, an object with:

  ctx.width, ctx.height      component size in CSS px
  ctx.style                  resolved style tokens (palette, needle, ticks, …)
  ctx.data                   { channel, range, warn, crit, low_warn, low_crit, digits, units }
  ctx.name                   gauge name (title text)
  ctx.values                 { needle, value, bar, zone } — host-smoothed
  ctx.peakValue              number | null
  ctx.history                number[] (oldest → newest)
  ctx.sink                   drawing API (below)

Drawing API (canvas-shaped, one-way — no queries):

  save() restore() translate(x,y) rotate(rad) scale(x,y) clip()
  beginPath() closePath() moveTo(x,y) lineTo(x,y)
  arc(cx,cy,r,startRad,endRad,ccw?) ellipse(...) quadraticCurveTo(...) bezierCurveTo(...)
  rect(x,y,w,h) roundRect(x,y,w,h,r)
  fill() stroke() fillRect(x,y,w,h) clearRect(x,y,w,h)
  setFillStyle(colorOrGradient) setStrokeStyle(colorOrGradient)
  setLineWidth(w) setLineCap(cap) setLineJoin(join) setLineDash([...]) setGlobalAlpha(a)
  setShadow({ color, blur, offsetX, offsetY } | null)
  fillText({ text, x, y, font, color, align?, baseline?, maxWidth?, fit?, shadow? })
  strokeText(spec, width)
  drawImage(img, dx, dy, dw?, dh?)
  createLinearGradient(x0,y0,x1,y1, stops) / createRadialGradient(...)  // stops inline

Rules:
  - There is NO measureText. Text carries maxWidth + fit ('shrink' | 'truncate')
    and layout happens on the main thread.
  - No fetch/WebSocket/storage/timers/globalThis/Function/eval — they are
    rejected before the code is stored and stripped at runtime.
  - Keep to ${MAX_OPS_PER_FRAME} ops per frame and ${RENDER_TIMEOUT_MS} ms per render.
`;
