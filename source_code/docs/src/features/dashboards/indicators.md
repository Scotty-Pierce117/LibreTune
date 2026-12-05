# Indicators and Lamps

Warning lights, tell-tales and turn arrows are **stateful elements**, not
pictures. A lamp has an on state and an off state, each of which may be
artwork — a bitmap you imported, or an inline SVG you wrote — and the host
swaps between them as its channel changes.

That distinction matters more than it sounds. A lamp painted into a
dashboard's background (or into a static painter) is permanently in whatever
state it was drawn in: a brake warning light that can never go out, or turn
arrows permanently lit green. Those are the defects this element exists to
prevent.

## Anatomy of a lamp

A lamp is an ordinary gauge with `renderer.id: "led"` and three optional
pieces of configuration:

```json
{
  "schema_version": 2,
  "id": "01JG…",
  "name": "OIL",
  "data": {
    "channel": "oilPressure",
    "fallbacks": ["oilPress", "sensor04"],
    "range": { "min": 0, "max": 100 },
    "on_when": { "op": "lt", "value": 10 }
  },
  "renderer": { "id": "led" },
  "style": {
    "lamp": {
      "on_image": "oil-on",
      "off_image": "oil-off",
      "fit": "contain",
      "glow": 0.55,
      "label": false,
      "value": false
    }
  },
  "motion": { "blink": { "enabled": true, "period_ms": 500, "duty": 0.5 } },
  "assets": {
    "fonts": [],
    "images": [
      { "id": "oil-on",  "kind": "svg", "data": "…" },
      { "id": "oil-off", "kind": "svg", "data": "…" }
    ]
  }
}
```

### `data.on_when` — what lights it

| `op` | Meaning |
|------|---------|
| `truthy` | non-zero (boolean channels, switches) |
| `gt` / `gte` | above / at or above a threshold |
| `lt` / `lte` | below / at or below a threshold |
| `eq` / `neq` | exactly equal / not equal |

Add `"invert": true` to flip the result — the usual case of a switch that
reads 1 when everything is *fine*.

The rule is evaluated against the **raw** channel value, so a motion preset
can never make a warning light lag its sensor. `motion.jitter` acts as a
hysteresis band on the flip, so a signal dithering on the threshold cannot
make the lamp chatter.

`on_when` is optional for backwards compatibility: without it a lamp uses the
historical rule, *lit above the range midpoint*. New lamps should always set
it.

### `style.lamp` — what it looks like

| Field | Meaning |
|-------|---------|
| `on_image` | asset id of the lit state |
| `off_image` | asset id of the unlit state |
| `fit` | `contain` (default), `cover`, `fill` |
| `glow` | halo around the lit state, 0..1 — artwork halos take `palette.glow`, a text lamp glows in its label ink |
| `off_dim` | opacity for the substituted image when a state has no dedicated artwork |
| `label` | draw the gauge name under the lamp |
| `value` | draw the live channel value under the lamp |
| `text_only` | draw the gauge name *as* the lamp — no lens, no artwork |

Both images are validated against the gauge's own `assets.images`, and the
validator warns when you set only one of the pair. An asymmetric pair is still
usable: the state without artwork draws the image you did supply, at
`off_dim`, so the lamp still changes state. `text_only` wins over artwork: the
images are kept (and the validator warns) so toggling a word tell-tale back to
artwork does not lose the assets you imported.

With neither image set the renderer falls back to its procedural lens, which
is what every gauge authored before artwork existed expects. A printed word
tell-tale (`BRAKE`, `MAINT REQ'D`, `CRUISE CONTROL`) sets `text_only` instead:
its name is drawn in `palette.label` — dimmed when off — and a two-word name
gets two centred lines. That is why the reference clusters do not need word
art in a data URL, with all its font-resolution risk.

A pictogram should be **bare**: the lit and unlit states are the icon alone,
on a transparent background, because the cluster prints tell-tales straight
on the panel. Only a lamp that really is a lens (a round brake lamp) should
draw a housing; 15 painted discs would read as a row of buttons and leave 15
dark circles when the lamps are off.

### `motion.blink` — when it flashes

```json
{ "enabled": true, "period_ms": 500, "duty": 0.5, "phase_ms": 0 }
```

`period_ms` is the full on+off cycle (500 ms = 2 Hz), `duty` is the fraction
spent lit, and `phase_ms` staggers lamps. `enabled` must be `true` — a blink
spec without it does nothing, so it is safe to keep the timing while the blink
is switched off. The phase comes from wall-clock time, so two lamps with the
same spec stay in lockstep and a screenshot is reproducible. A lamp blinks only
while it is lit. Blink is a lamp behaviour: it is honoured by `led` gauges (and
by a custom painter that reads `ctx.lamp`), and enabling it on another built-in
renderer is ignored — the validator now warns about it.

## Artwork rules

- Images are embedded in the `.ltgauge` document as base64, which is what
  keeps a single gauge portable.
- PNG, GIF and inline SVG are supported. SVG is recommended: it scales
  crisply at any gauge size and stays small.
- SVG must be self-contained. Scripts, event handlers, `<foreignObject>`,
  `<iframe>`, entities and external `href`/`url(http…)` references are
  rejected by validation.
- Budgets: an image over 256 KiB warns, over 2 MiB is rejected.
- The lit and unlit states should share geometry so the swap does not move.

## Adding lamps in the designer

1. Select the gauge and set **Renderer → led**.
2. **Assets → Import image…** to embed the lit state, then the unlit state.
3. **Lamp → On image / Off image** to point each state at its asset.
4. Or turn on **Lamp → Text only** for a printed word tell-tale and skip the
   artwork; its colour is the palette's `label` token.
5. **Data → Indicator → Lit when** to choose the rule and threshold.
6. Optionally **Motion → Blink** for a flashing tell-tale.
7. Place the lamp over the dash like any other gauge.

Lamps are ordinary placements: they have a layout rectangle, a z-order and a
channel override, so one lamp definition can be reused across a dash or moved
between pages.

## Authoring with the assistant

The in-app AI Assistant (capability tier **Gauges** or **Full control**) and an
external agent over [MCP](../mcp-server.md) use the same `propose_gauge` tool,
validated by the same rules:

> *"Design an oil-pressure warning lamp that lights below 10 psi, with lit and
> unlit artwork."*

That proposal is `renderer.id: "led"`, `data.on_when: {"op": "lt", "value": 10}`
and the two states as base64 in `assets.images` — a gauge file is
self-contained, so artwork is embedded rather than referenced from disk. For a
printed word tell-tale the model sets `style.lamp.text_only` instead of
inventing word art, which keeps the lettering crisp at any size and lets it
inherit the palette.

A proposal is never applied by itself: the in-app tool enters the normal
proposal review queue, and an MCP proposal sits under *External agent
proposals* until you press **Apply**. Nothing is burned, and nothing is written
to your dashboard until you accept it.

## What is (and is not) a lamp

This audit covers the three reference clusters. Everything an indicator
*should* be is now an element; everything else is genuinely static
decoration and stays in the cluster's painter.

| Feature | Libre Integrale | Libre S2000 | LibreTech | Status |
|---------|-----------------|-------------|-----------|--------|
| Warning / tell-tale lamps | 12 | 13 | 5 | **lamp elements** |
| Turn arrows | 2 | 2 | 2 | **lamp elements, blinking** |
| Printed lenses, gaskets, pictograms | 12 glass lenses | park-brake lens | bare pictograms | lamp artwork (SVG) |
| Housing, moulding, bezels, dial wells | ✓ | ✓ | ✓ | static painter |
| Vents, screws, buttons, attach tabs | ✓ | ✓ | ✓ | static painter |
| Tick marks, numerals, printed scale | ✓ | ✓ | ✓ | static painter |
| Wordmarks and brand lettering | ✓ | ✓ | ✓ | static painter |
| Dial faces (gradient, machined rings, sheen, vignette) | painter | painter | inline SVG face | static by design |
| Odometer / trip / clock digits | ✓ | ✓ | — | static (decorative) |
| Gear row (Integrale) | ✓ | — | — | static (decorative) |
| Value readouts, needles, segment bands | — | — | — | live gauges |

Notes on the remaining static items:

- **Odometer, trip and clock digits** in the Integrale and S2000 shells are
  *decorative*: the reference clusters have no odometer channel, so a live
  version would need a tune-level distance accumulator. The fixtures print a
  fixed reading (documented in each README) rather than pretending to be
  live.
- **Dial faces as artwork** (LibreTech) are static because a face does not
  change with data. They are referenced through `style.face.image`, which the
  host draws beneath the renderer.
- **Brand lettering** is static because it is printed on the panel.

## Page background images

`pages[].background.image` is modelled and validated but **not rendered**
yet: the app reads only `background.color`. Cluster shell artwork therefore
still lives in a painter. If you need a photographic backdrop today, put it
in a full-page gauge's `style.face.image` instead — that path is drawn by the
host.
