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
  low_crit?, peak_hold?}, renderer:{id}, style?:{palette, face, bezel, ticks,
  labels, needle, readout, title, zones, dial, effects}, motion?:{preset, model,
  tau_ms, stiffness, damping_ratio, rise_scale, fall_scale, max_slew, deadband,
  spike, refresh_hz, elements}}.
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

${PAINTER_API_REFERENCE}`;
