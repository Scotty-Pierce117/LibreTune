# Libre Integrale — reference fixture

A high-fidelity recreation of a 1980s Italian rally-hatchback instrument
cluster (the Delta Integrale–era Veglia Borletti layout), authored as v2
gauge/dashboard JSON: a full-page panel gauge, two large dials and four
auxiliary gauges.

This directory is the canonical copy. To see it in the app, copy the files
into the dashboard library:

```
<payload>/
  libre-integrale.ltdash
  gauges/*.ltgauge
```

```
# Windows
$dst = "$env:APPDATA\com.libretune.app\dashboards"
New-Item -ItemType Directory -Force "$dst\gauges" | Out-Null
Copy-Item libre-integrale.ltdash $dst
Copy-Item gauges\*.ltgauge "$dst\gauges"
```

## Legal constraints (non-negotiable)

- The **shipped artefacts** (JSON, painters, assets) carry no OEM wordmarks,
  model names or logos. "VEGLIA BORLETTI", "Lancia", "Delta" and the shield
  logo must not appear in any gauge or painter source.
- "RPM x100", "km/h", "bar", "volt", "fuel", "°C" are generic units and fine.
- Glyphs are generic automotive pictograms (oil can, battery, thermometer …),
  not traced OEM art.
- Nominative reference to the original car is confined to this README; the
  brand line rendered on the tach is **`LIBRE INTEGRALE`**.


## Reference photo

`reference/delta-integrale.jpg` (2500×1668, **git-ignored** — `/reference/` is
the repo's reference-materials folder). Crop and zoom it while working — every
detail below was measured off it. The photo is not part of the repository and
is never embedded in a dashboard.

```
# 1x crop, 2x upscale
x=240  y=620  w=560 h=520   → speedometer
x=1640 y=610  w=560 h=520   → tachometer
x=660  y=620  w=480 h=500   → lamp grid (left group)
x=760  y=630  w=700 h=520   → boost / volt / fuel
```

## Acceptance render

1520×900 page, device pixel ratio 2. The reference photo shows the car at
rest: tach just off its stop, speed 0, warm engine, and the rear fog + `EX`
lenses lit. Preview values (the gauges bind to the ECU-native names, shown
first):

```json
{ "rpm": 900, "vss1": 0, "map": 100, "batteryVolt": 13.8, "fuelLevel": 0.55, "coolant": 85, "rearFog": 1, "exhaustFault": 1 }
```

`renders/libre-integrale.png` is that state (generated with the shared
`fixture-render.mjs` harness at 2×), so the lamp lenses can be compared with
the photo crop directly.

Each gauge lists the alternate channel spellings in `data.fallbacks`
(`GaugeHost.readRaw` tries the primary channel, then the fallbacks in order;
an instance `channel_override` is authoritative). Order per gauge:
speed `vss1` → `speed`, `VEHICLESPEED`; coolant `coolant` → `clt`, `CLT`;
battery `batteryVolt` → `batteryVoltage`, `battery`, `batt`; fuel `fuelLevel`
→ `fuel`, `fuelTankLevel`; boost `map` → `MAP`, `boost`; tach `rpm` → `RPM`.

## Reference layout (normalised to the 1520×900 page)

The real cluster is a wide, short moulded panel recessed in a black dash. The
panel measures **3.66:1** in the photo (1941 × 531 px); the table below is the
shipped layout, measured off the photo and re-fitted to that aspect.

| Part | x | y | w | h |
|---|---|---|---|---|
| Black dash background | 0 | 0 | 1 | 1 |
| Grey moulded panel | 0.050 | 0.300 | 0.900 | 0.415 |
| Speedometer (0–240) | 0.056 | 0.310 | 0.221 | 0.374 |
| Tachometer (10–90) | 0.722 | 0.310 | 0.221 | 0.374 |
| Boost (bar) | 0.455 | 0.338 | 0.106 | 0.179 |
| Voltmeter | 0.325 | 0.529 | 0.106 | 0.179 |
| Fuel | 0.455 | 0.529 | 0.106 | 0.179 |
| Coolant | 0.585 | 0.529 | 0.106 | 0.179 |

The big dials sit **0.007–0.008 of the panel width** from the panel edges —
they nearly touch it, exactly as in the photo.

**Lamp field.** Twelve round lenses in two 2×3 groups, plus two turn-arrow
cut-outs. Glass diameter is **55 CSS px** = 0.0362 of the page width
(0.0611 of the page height); row pitch 67 px (0.0742 H). The two groups are
not the same column pitch: the left pair is 107 px apart (0.0731 W), the right
pair 107 px (0.0706 W), exactly as measured.

| Slot | page x | page y | glyph | glass |
|---|---|---|---|---|
| Left group col 1 | 0.3430 | rows below | dipped beam, front fog, high beam | grey-blue / warm grey / warm near-black |
| Left group col 2 | 0.4161 | rows below | battery, rear fog (**lit**), rear defrost | brown / orange / dark warm grey |
| Right group col 1 | 0.6042 | rows below | oil can, brake, `EX` (**lit**) | brown / brown / matte brick |
| Right group col 2 | 0.6748 | rows below | warning triangle, pad wear, coolant | brown / brown / warm dark grey |
| Left turn arrow | 0.2895 | 0.3328 | flat black cut-out | — |
| Right turn arrow | 0.7276 | 0.3328 | flat black cut-out | — |

Rows are y **0.3358 / 0.4100 / 0.4840**. `EX` occupies the right group's third
row, left column. The lamps are drawn by their own gauges, not the shell.

## Visual specification

**Panel.** Warm mid-grey (`#948d80` → `#756e63`), matte with a faint mottle,
slightly top-lit, ~14 px corner radius, a soft dark seam along the top edge
and a bevel at the bottom. Circular cut-outs behind each dial with a dark
inner shadow so the dials sit *in* the panel. Two small black knobs below the
speedo and tach, clear of the dial discs.

**Dial geometry (measured).**

| Dial | θ(0) from 12 o'clock | Sweep | Labels |
|---|---|---|---|
| Speedometer | 270° (9 o'clock) | 270° | 0 step 20 → 240 at 6 o'clock |
| Tachometer | 120° (4 o'clock) | 240° | 10 step 10 → 90 at 12 o'clock |
| Aux gauges | 270° (9 o'clock) | 180° | 3 labels (left, top, right) |

The speedo crosshair marks 0 (left) and 160 (right), with an extra rim block
at 80 (top) and a red one at 240; the tach crosshair marks 60 (left) and a
separate **"0" rest mark at 3 o'clock** (engine stopped; the scale itself
starts at 10). The needle runs from one **12.5 % over-run before
the scale** to the matching over-run past its end, so 0 rpm rests at 3 o'clock
and 10000 ×100 sits half past one. A vertical hairline marks max on both.

The auxiliary dials' **hub sits 0.23 R below the face centre**, so the amber
band packs into the upper half and the lower half carries only the pictogram
and the unit label.

**Big-dial ring stack** (outside → inside), the signature of the cluster:

1. dark bezel rim with a thin bright highlight;
2. a **machined silver ring** (~0.09 r): pale champagne-grey with fine white
   radial hash marks, brightest at the top;
3. a hairline amber circle;
4. a wide **amber beaded band** (~0.06 r): fat square dashes on a ~5° cycle,
   so it reads as a string of beads; on the tach the dashes from the **70**
   label to the end are **red**, closed by a solid red end block at 90; on the
   speedo only the last dashes and the 240 block are red;
5. a thin pale boundary arc just inside the beads;
6. the number ring;
7. a thin **double amber hairline arc** inside the numbers;
8. the face: near-black (`#0d0c0a`) with a faint radial sunburst.

Major ticks (every 20 km/h / 10 ×100) are amber lines crossing the rim into
the bead band; minors (every 10 / 5) are short pale hashes in the rim.

**Aux-gauge scale** is different and distinctive: a wide (≈0.22 r) **backlit
amber band** about the hub, with a bright core and soft outer glow, black
graduation dashes burned into it, and taller pale-yellow major ticks standing
on it. Both ends of the band are capped with a solid **orange-red block**.
Numbers sit on the black face at 0.44 R (clear of the band); the unit label
sits at 4–5 o'clock in pale cream.

| Gauge | Channel | Range | Labels |
|---|---|---|---|
| Boost | `map` (kPa) | 0 … 250 kPa, printed 0 … 1.2 bar | `0`, `0.6`, `1.2` (left / top / right) |
| Volts | `batteryVolt` | 9 … 15 V | 9, 12, 15 |
| Fuel | `fuelLevel` | 0 … 1 | 0, ½, 1 |
| Coolant | `coolant` | 50 … 130 °C | 50, 90, 130 |

The boost scale prints **0 … 1.2 bar** across the sweep; the channel is MAP in
kPa absolute, converted in the painter with `bar = (kPa − 100) / 100`, so
100 kPa reads 0 bar and 220 kPa reads 1.2. The unit on the face stays `bar`
because that is what the dial prints; `data.units` carries the channel's unit.

The pictogram sits at 8 o'clock inside the face (turbo, battery, pump,
thermometer), amber outline, ~0.22 dial width. The turbo is a volute with a
tail, an eight-spoke turbine wheel and a two-line outlet.

**Speedometer extra content.** "km/h" inside the face lower-left, amber. A
black inset **odometer window** at top centre (0.30 of the dial diameter wide,
0.10 D tall): six white barrel digits `053837` with a thin dark frame and tiny
amber `km` above it. Below the hub, four small black cells with seven-segment
`1 4 2 8`, the last cell red-tinted. Both are static (decorative) in this
replica.

**Tachometer extra content.** Two-line `LIBRE INTEGRALE` in small tracked caps
at the face centre (replaces the OEM brand), `RPM x100` at ≈1:53
(`cx + 0.5 R, cy − 0.33 R`) in wide tracked caps, both amber.

**Needles.** **Amber** (`#f0bf1a`) — not red — tapered blade that comes to a
point, with a slim counterweight tail (~22 % of length, cut at an angle) and a
dark grey domed hub (~0.15 dial diameter, no screw slot).
Two small silver screws flank the hub at ±0.25 r. Faint drop shadow.

**Lamps.** 55 px flat tinted lenses, flush with the moulding, inside a thin
gasket: a 47 px glass in a 49.5 px rim, a **~3 % dark edge** (1.6 units) and one
soft bevel highlight at the top-left. No raised boss, no dome, no specular,
**no sheen ellipse** and **no glow** — the reference lenses are printed glass,
so `style.lamp.glow` is **0** and the SVG carries no bloom. The pictograms are
thin **outline** line-art printed at **0.70 of the glyph's natural size**
(stroke 6 units at weight 0.92, i.e. ~35 % thinner than the 0.92-scaled artwork
these replaced), amber `#f1b70b` when the lamp is off; the lit glyph is a
warmer cream `#ffe9a8`, not a specular highlight. Measured glyph sizes are
28–34 px wide by 14–26 px tall inside the 55 px lens.

Glass tints, measured off the photo (off state; the lit variants brighten the
same tint):

| Lamp | Glass | Lamp | Glass |
|---|---|---|---|
| dipped beam | `#5c6264` | battery | `#4b332a` |
| front fog | `#7c7e74` | oil can / pad wear | `#452c20` |
| high beam | `#46403c` | triangle / brake | `#4b332a` |
| rear defrost | `#4a413b` | coolant | `#463f39` |
| rear fog (lit) | `#f0652a` + amber glyph `#f2c230` | `EX` (lit) | `#b04a3a` + white `#f3f7fa` letters |

The two lit lamps are **flat and matte** — the rear fog is a bright orange
lens with a warm amber symbol printed on it, and `EX` is a matte brick with
white tracked letters 13 × 10 px. Neither has a specular or a halo.

Glyph shapes (all outline unless noted):

| Slot | Symbol |
|---|---|
| dipped beam | two hollow tilted ellipses side by side, three rays fanning outward from each |
| high beam | one filled "D" lens (flat left edge) with five horizontal beams to the left |
| front fog | one "D" lens on the right, three horizontal beams to the left, a vertical serrated line outboard of the beams |
| rear fog | mirror of front fog (lens left, beams and serration right) |
| rear defrost | rounded rect with three internal wavy heater lines |
| battery | wide box, two top terminals, `−` left and `+` right, **inside** the box |
| warning triangle | nested double triangle, no exclamation |
| brake | open `( ! )` — two arcs with gaps at 12 and 6, tall exclamation between them |
| pad wear | plain circle ringed by four broken wear arcs at the diagonals |
| oil can | outline can in three-quarter view: trapezoid body, handle loop, cap, spout rising right with a filled drop at its tip |
| coolant | thermometer: narrow stem, filled bulb, three ticks, two wavy coolant lines under the bulb |
| `EX` | white tracked letter paths on the matte brick lens (drawn as paths, not a font) |

Turn arrows are flat near-black arrow **cut-outs** in the panel, not round
lamps: 43 × 24 px, no outline, `#151311` with a **light lip** on the lower-right
edge only (a light path behind the fill, offset 2 px) — the moulded cut-out's
highlight.

## Implementation notes

- Renderers are sandboxed `ltgauge-draw/1` painters (`drawStatic` for all
  markings, `drawDynamic` for needle + live text). Budget 2000 ops/frame,
  250 ms/frame, 64 KB source.
- No `measureText`: pass `maxWidth` + `fit` to `fillText`.
- The static layer is cached per (size, style, data), so markings are free
  per frame; keep dynamic work to paths + a handful of text calls.
- Colours come from `style.palette` so the whole cluster can be re-themed.
  Shell: `face` (panel light), `face_accent` (panel dark), `plate` (dash),
  `hub` (lamp gasket), `trim` (metal), `label` (printed lamp ink), `warn`
  (lit rear-fog glass), `crit` (EX glass), `value` (paper text). Dials:
  `face`/`face_accent` (faces), `needle`, `hub` (hub cap), `trim` (machined
  rim and screws), `label` (print), `value` (odometer, unit label), `crit`
  (red scale ends and caps), `glow` (aux band glow).
- `packages/gauge-core/src/fixtures/__tests__/dashboardFixtures.test.ts`
  compiles and runs every painter in this tree; keep it green when editing.


## Indicators

The warning lamps and turn arrows are **not** painted by `integrale-shell`.
They are 14 separate `led` gauges (`gauges/libre-integrale-lamp-*.ltgauge`),
one per tell-tale, each with two embedded SVG states (lit / unlit) and a real
channel binding. The shell keeps the panel, moulding, dial cut-outs and knobs;
the cut-outs the reference has are the lamp gauges on top.

Twelve of the fourteen are **glass** lamps (`kind: glass` in the builder): a
thin dark gasket edge, the measured off tint as flat glass, and the printed
amber pictogram at 0.70 of its natural size. The lit image brightens the same
lens and warms the glyph — there is no bloom, no halo, no sheen and no raised
dome. `EX` is a glass lamp too, with the two letters drawn as paths so it needs
no font. The two turn arrows are bare cut-outs (no lens, near-black with a lit
lip), because that is what the reference moulds.

The reference's off lenses still show their amber symbol, so the off state is
**not** a dark silhouette: it is the printed glyph on the measured tint. That
is the biggest behavioural difference from the S2000's bare-panel lamps.

| Lamp | File suffix | Channel | Lit when |
|------|-------------|---------|----------|
| Dipped beam | `low-beam` | `lowBeam` | truthy |
| Battery | `battery` | `batteryVolt` | < 12.5 V |
| Front fog | `front-fog` | `frontFog` | truthy |
| Rear fog | `rear-fog` | `rearFog` | truthy |
| High beam | `high-beam` | `highBeam` | truthy |
| Rear defrost | `defrost` | `rearDefrost` | truthy |
| Oil pressure | `oil` | `oilPressure` | < 10 psi |
| Warning triangle | `warning` | `checkEngine` | truthy |
| Brake | `brake` | `brakeSwitch` | truthy |
| Pad wear | `pad` | `padWear` | truthy |
| Exhaust (`EX`) | `ex` | `exhaustFault` | truthy |
| Coolant | `thermo` | `coolant` | ≥ 110 °C |
| Turn arrows | `turn-left` / `turn-right` | `turnLeft` / `turnRight` | truthy, blinking at 2 Hz |

The photo was taken with the ignition on and the engine cold, so only the rear
fog and `EX` are lit. The acceptance render keeps those two lit to match it;
live they start off and light only when their channels assert.

### Known deviations

- The thermo glyph is ~23 px wide against ~30 px in the photo.
- The rear-fog glyph has no internal `D` hatching or tall serration.
- The glass lenses carry no cast shadow.

Rebuild the lamps and strip the shell after editing the table in
`../tools/build-lamps.mjs`:

```
node packages/gauge-core/fixtures/dashboards/tools/build-lamps.mjs
node packages/gauge-core/fixtures/dashboards/tools/strip-shell-lamps.mjs
```

See [Indicators and Lamps](../../../../../docs/src/features/dashboards/indicators.md)
for the model.
