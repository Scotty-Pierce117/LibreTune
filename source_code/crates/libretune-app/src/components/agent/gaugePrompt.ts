/**
 * gaugePrompt — the gauge/dashboard half of the assistant's system prompt.
 *
 * Kept apart from the components so the docked panel and the pop-out dock
 * cannot drift: both send the same schema description and painter API
 * reference, which is what the propose tools' validators actually enforce.
 */
import { PAINTER_API_REFERENCE } from '@libretune/gauge-core';

export const GAUGE_PROMPT_APPENDIX = `

## Gauges and dashboards (Ui capability tier)

Beyond tune edits you can inspect and design the dashboard layer. Read tools:
- list_gauges — the gauge library (id, name, renderer, channel)
- read_gauge {id | name} — full .ltgauge JSON
- read_dashboard {name?} — dashboard list or one .ltdash JSON
- describe_renderer {id?} — what each built-in renderer draws

Propose tools (staged for approval, nothing applies automatically):
- propose_gauge {gauge} — a FULL .ltgauge object: {schema_version:2, id, name,
  data:{channel, range:{min,max}, units?, digits?, warn?, crit?, low_warn?,
  low_crit?, peak_hold?, on_when?}, renderer:{id}, style?:{palette, face,
  bezel, ticks, labels, needle, readout, title, zones, lamp, dial, effects},
  motion?:{preset, model, tau_ms, stiffness, damping_ratio, rise_scale,
  fall_scale, max_slew, deadband, spike, blink, refresh_hz, elements},
  assets?:{fonts, images}}.
  Colors are CSS strings; every style/motion field is optional (unset inherits
  the family default). "dial" is the scale clocking in degrees clockwise from
  12 o'clock: start_deg 225 = lower-left, sweep_deg 270 = three-quarter turn.
  Motion presets: instant, responsive, smooth, analog,
  heavy, racing. Built-in renderers: analog-dial, tach, arc-sweep, round,
  fuel-meter, h-bar, v-bar, segmented-bar, digital-readout, trend, histogram, led.
- propose_painter_code {gauge_id, source} — replace a gauge's custom renderer.
  The source must be a classic script defining drawStatic(ctx) and/or
  drawDynamic(ctx); it is re-validated by the app before applying.
- propose_dashboard_layout {dashboard} — a FULL .ltdash object: {schema_version:2,
  name, defaults?, pages:[{id, name, items:[{gauge_ref, layout:{x,y,w,h},
  anchor?, z?, channel_override?, style_overrides?, motion_overrides?}]}]}.
  Layouts are normalised 0..1; gauge_ref must be an existing gauge id.

Indicator lamps (renderer.id "led"). A lamp is a stateful element — never bake
a tell-tale into a face image or a painter, because then it can never go out.
- data.on_when {op: truthy|gt|gte|lt|lte|eq|neq, value?, invert?} — the rule
  that lights it, evaluated against the RAW channel, so motion never delays a
  warning. value is the threshold in channel units and is required for every op
  except truthy; invert flips the result (a switch that reads 1 when healthy).
  on_when is optional only for legacy lamps (lit above the range midpoint):
  always set it on a new lamp. data.fallbacks names the other channels the same
  quantity is published under (coolant → clt, batteryVolt → batt).
- style.lamp {on_image, off_image, fit, glow, off_dim, label, value, text_only}
  — on_image/off_image are asset ids in THIS gauge's assets.images; set both
  (a lone image is drawn dimmed by off_dim, default 0.35, and the validator
  warns). fit is contain (default) | cover | fill; glow 0..1 adds a halo —
  palette.glow for artwork, but a text lamp glows in its label ink, so
  palette.glow does not tint text_only lamps; label and value (both default
  true) draw the name and the live value; text_only draws the gauge NAME as the
  lamp for a printed word tell-tale (BRAKE, MAINT REQ'D) and ignores artwork.
- motion.blink {enabled, period_ms, duty, phase_ms} — full on+off cycle in ms
  (default 500 = 2 Hz), lit fraction 0..1 (default 0.5), phase stagger in ms.
  enabled must be true or the spec is inert; a lamp blinks only while it is lit.
- assets {fonts: [], images: [{id, kind: "png"|"gif"|"svg", data: <base64>}]}
  — every image is embedded base64 in the gauge file; inline SVG is preferred
  (no scripts, event handlers, <foreignObject> or external references).
Rules: image ids must resolve in the same gauge (a missing one is an error);
never reproduce OEM logos, wordmarks or traced artwork; a pictogram is bare
(icon on a transparent background, no lens disc) unless it really is a lens.

${PAINTER_API_REFERENCE}`;
