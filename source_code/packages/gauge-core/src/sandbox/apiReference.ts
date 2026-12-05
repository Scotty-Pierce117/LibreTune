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
  ctx.style                  resolved style tokens (palette, lamp, needle, ticks, …)
  ctx.data                   { channel, range, warn, crit, low_warn, low_crit, digits, units, on_when }
  ctx.name                   gauge name (title text)
  ctx.values                 { needle, value, bar, zone } — host-smoothed
  ctx.peakValue              number | null
  ctx.history                number[] (oldest → newest)
  ctx.zone                   'normal' | 'warn' | 'crit'
  ctx.spikeActive            boolean
  ctx.lamp                   { on, blinking, visible, phase } — indicator state
  ctx.assets                 string[] — embedded asset ids you may draw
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
  drawImageAsset(id, dx, dy, dw?, dh?)                 // artwork by asset id
  drawImageAssetRect(id, sx, sy, sw, sh, dx, dy, dw, dh) // one atlas, many sprites
  createLinearGradient(x0,y0,x1,y1, stops) / createRadialGradient(...)  // stops inline

Rules:
  - There is NO measureText. Text carries maxWidth + fit ('shrink' | 'truncate')
    and layout happens on the main thread.
  - Draw images by asset id only. Image objects, canvas snapshots and data URLs
    are unavailable: \`ctx.assets\` lists what exists and an unknown id draws
    nothing until it decodes.
  - Indicator lamps read \`ctx.lamp\` — do not re-derive the on/off rule.
  - No fetch/WebSocket/storage/timers/globalThis/Function/eval/Image/Blob/URL —
    they are rejected before the code is stored and stripped at runtime.
  - Keep to ${MAX_OPS_PER_FRAME} ops per frame and ${RENDER_TIMEOUT_MS} ms per render.
`;
