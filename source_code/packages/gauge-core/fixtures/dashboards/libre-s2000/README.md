# Libre S2000 — reference fixture

A high-fidelity recreation of an early-2000s roadster instrument cluster (the
AP1 S2000 layout), authored as v2 gauge/dashboard JSON: a moulded arch panel,
a **segmented radial tachometer band**, a **seven-segment digital speedometer**,
two **segmented arc gauges** and a warning-lamp strip.

This directory is the canonical copy. To see it in the app:

```
$dst = "$env:APPDATA\com.libretune.app\dashboards"
New-Item -ItemType Directory -Force "$dst\gauges" | Out-Null
Copy-Item libre-s2000.ltdash $dst
Copy-Item gauges\*.ltgauge "$dst\gauges"
```

## Reference photo

`reference/s2000.jpg` (2500×1406, **git-ignored** — `/reference/` is the repo's
reference-materials folder). It is a clean studio shot of the cluster powered
in its **all-segments test state** (every tach segment lit, `300` on the speed
display, all lamps on). Crop and zoom it while working; measure with a grid
overlay, don't eyeball.

Panel front face in the photo: **x 365…2132, y 197…1180 → 1768 × 984 px,
aspect 1.797**.

Useful crops:

```
x=250  y=380  w=720 h=520   → tach band, left half (labels 0-5, ticks)
x=800  y=440  w=520 h=400   → centre (speed digits, ABS, arrows)
x=1230 y=400  w=460 h=420   → coolant/fuel arcs, red zone end
x=600  y=730  w=940 h=170   → lamp strip, buttons
x=170  y=140  w=1700 h=1000 → whole panel
```

## Legal constraints (non-negotiable)

- The **shipped artefacts** (JSON, painters, assets) carry no OEM wordmarks,
  logos or moulded part codes **in the artwork**. The dashboard is called
  `Libre S2000` — that single nominative reference is intentional; nothing
  else names the original car. "HONDA", the H badge and the moulded part codes
  (`HR-0321`, `VISOR`, `PP-T`, `PMMA`, `PANEL >ABS<`) must not appear
  anywhere. Where the photo has embossed text, this fixture draws a neutral
  ribbed moulding recess instead.
- The shell gauge is named **`Cluster Shell`** (not after the car): the
  shipped metadata carries one deliberate reference, in the dashboard name.
- "km/h", "x1000r/min", "PUSH CANCEL", "SEL", "TRIP", "CLOCK", "BRAKE",
  "MAINT REQ'D", "CRUISE CONTROL", "mph·km/h" are generic and fine.
- Glyphs are generic automotive pictograms, not traced OEM art.
- Nominative reference to the original car is confined to this README and the
  dashboard's own name.

## Panel

- Moulded black panel. Page box **0.0321 / 0.0600 / 0.9357 / 0.8200**
  (1422 × 738 px at 1520×900, aspect **1.93**; the photo's front face is
  1768 × 984, aspect 1.797 — the page box is a hair wider because the page is
  not the photo).
- Crown: a **flat top 0.667 W wide**, centred on the panel, then shoulders at
  **≈34°** on both sides (the photo measures 34.0° left and 34.9° right; the
  shipped crown is centred so both sides match), straight sides, a recessed
  button band and a lower mounting flange.
- Tone: body `#2a2a2c` (lum 42), top edge lifted to `#404040` (lum ~64) by a
  smooth *continuous* vertical ramp that fades out by 0.30 H, plus one very
  soft secondary lift toward the upper left and a ±4-lum mottle. The crown
  reads **62–68 across its whole width**, the left surround 50–57, the lower
  band 40–44. **No two-stop gradient** — the ramp is continuous or it bands,
  and the gauge field is cut by the hood's seam arc, not by a horizontal line.
- Gauge field `#151515` (lum 21), lower band `#292b29` (lum 42), below the
  trough `#1c1c1a` (lum 28).
- Two silver Phillips screws on raised tabs at the crown (screw metal from
  `palette.trim`); four dark screws at the corners; **five** portrait vent
  slots each side (16 × 58 px), with the copper contact edges visible through
  them.
- The hood's seam is an arc concentric with the tach band (radius 1.062 × the
  band's outer radius), not a straight line.
- Lower band: a recessed strip with a rounded lamp trough (flat lum-20 fill
  from `palette.hub`, dark inner shadow at the top, soft light at the bottom),
  five round buttons and a lighter lower flange.

## Layout (fractions of the 1520×900 page — measured off the photo)

| Part | x | y | w | h |
|---|---|---|---|---|
| Panel | 0.0321 | 0.0600 | 0.9357 | 0.8200 |
| Tach band slot | 0.0362 | 0.2722 | 0.6283 | 0.4389 |
| Speed digits | 0.3849 | 0.4722 | 0.2862 | 0.1556 |
| Coolant arc | 0.6658 | 0.3933 | 0.2013 | 0.1689 |
| Fuel arc | 0.7540 | 0.5678 | 0.2013 | 0.1689 |
| Clock / trip / odo block | 0.367 | 0.619 | 0.255 | 0.120 |
| Lamp trough | 0.202 | 0.775 | 0.644 | 0.073 |
| Buttons CLOCK / − / + | 0.058 / 0.117 / 0.179 | 0.798 | — | — |
| Buttons SEL / TRIP | 0.889 / 0.939 | 0.798 | — | — |

The tach arc's centre sits at page **(739, 1057)** with **rx 780.7 / ry 799.4**
page px; the slot above is the box that contains the band, its ticks and the
`0 x1000r/min` label. The speed slot starts at y 0.4722 so its display window
(page 444–545) clears tach numerals 6–9 by ≥8 px *and* leaves a **14 px gap**
of face tone before the clock/trip block at 557.

## Tachometer band

- A **shallow arc**, 74.8° from the lower left (`0`) to the end block past
  `9`. The arc's centre sits far below the gauge box — not a 270° dial.
- **The scale is not linear in angle.** The photo's per-1000-rpm step grows
  from 6.3° to 9.2°, so the numerals sit at these unwrapped angles:

  | rpm/1000 | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 |
  |---|---|---|---|---|---|---|---|---|---|---|
  | ° | 214.4 | 220.7 | 227.4 | 234.5 | 242.1 | 250.1 | 258.5 | 267.3 | 276.6 | 285.4 |

- The **bars** are on a uniform **0.86° pitch** like the reference's ruled
  band: **0.70° bar, 0.16° gap** (duty 0.81), **84 bars (73 orange + 11 red)**
  over the sweep — ≈**9.7 per 1000 rpm**.
- **Orange** `#f26722` up to the critical threshold, then **wider red**
  `#c81f1a` bars (1.05° pitch, 0.82° bar). The red zone starts at the value in
  `data.crit` — **8100 rpm**, which lands on **277.5°**, the photo's measured
  red-zone start. Move the threshold and the red moves; a value exactly on the
  threshold lights the first red bar.
- The red section ends in a solid **angled end block** at 289.0°…290.2°,
  radial **0.995 → 0.900 r_out** (it starts at the band's outer edge, crosses
  the white arc line and ends inside the band), attached to the last bar with
  a 0.10° hairline and followed by a thin red bar just past it.
- A **white arc line** at **0.912 r_out**, 4 px thick, carries white **ticks on
  the inner side only** with rounded ends: short 0.021 r_out at quarters,
  medium 0.026 at halves, long 0.032 at integers (the long ones cross the
  line).
- Numerals `1`–`9` are **white, upright, bold condensed**, cap height ≈44 px
  (0.054 of the slot width), centred at **0.820 r_out** so their tops clear
  the tick tips by more than 12 px. `0` and `x1000r/min` sit at the
  lower-left end, on the black face.
- In the photo every segment is lit (test state). Live: segments up to the
  current rpm are bright, the rest ghost at **3 %** — a whisper, not a comb.
- No needle.

## Digital speedometer

- Three **seven-segment digits** (`300` in the photo), red-orange `#ff5340`, in
  a **continuous rounded tube**: the lit bars abut, the outer corners are
  round (radius ½ the stroke), and the only divisions are **hairline seams** —
  short 45° nicks at the corners and a V-notch where the upper and lower bars
  of a stroke meet at the mid-side. Cell **78 × 96 page px**, stroke 0.15 × the
  cell height, inter-digit gap 8 px.
- The display window is **x 0.407–0.593 W** (page 624–889), so `km/h` sits
  outside it on the face, and it stops 14 px short of the clock/trip block.
- `km/h` to the right in small red letters (static — it never changes).
- Window fill `#1b0f0c` (lum 27) with the unlit segments at **3 %** — in the
  photo they are lost inside the display's own glow, so the ghost must be
  almost invisible.
- Below (drawn by the shell, static): a clock `1:16`, a trip row `100 168`
  with `TRIP` and `A` labels, and the odometer `169.8` — all seven-segment.
  `TRIP` labels are amber/orange, not red.

## Coolant and fuel arcs

- Shallow arcs of tapered annular wedges on a black face, inside a thin white
  arc line with a nub at the apex. Band **0.0226 W thick** (r 0.792 … 0.995).
- **Coolant**: **19 wedges at 7.40° pitch, duty 0.95** (140.6° sweep,
  −160.3° … −19.7°). `C` left, `H` right, thermometer pictogram under the arc
  centre.
- **Fuel**: **33 wedges at 4.00° pitch, duty 0.87** (132° sweep, −156° …
  −24°). The fuel arc is *not* the same geometry as the coolant — it carries
  **1.85× the wedge density**. `E` left, `F` right, fuel-pump pictogram.
- **End caps sit outside the white line**, between it and the band's inner
  edge (r 0.64 … 0.79), as short radial blocks: **white at C and F**, **red at
  H and E**. The red block is only drawn when the gauge carries the matching
  threshold — `data.crit` for the coolant, `data.low_crit` for the fuel.
- Segments light up to the value; the rest ghost at **3 %**.

## Lamps and buttons

- Warning lamps in the lower band: `BRAKE` (red text), battery, oil can, check
  engine (orange), `MAINT REQ'D` (amber), `CRUISE CONTROL` (green), and **two
  red cars**: a profile with the boot lid raised and a rear view with both
  doors swung open. Upper field: `ABS` (thin orange ring inside two heavy
  parentheses, letters filling the ring), seatbelt, airbag/SRS (red), a red
  round park-brake lens and a blue high-beam D-lens near the fuel arc.
- Turn arrows: flat green arrows with a **dark keyline** (`#0b0c0c`, ~2 page
  px), one left of the speed digits at (549, 405) and one right at (968, 407)
  — level with each other and with the **top** of the speed display, as in
  the photo.
- Buttons: round dark `CLOCK`, `−`, `+`, `SEL`, `TRIP` with white labels;
  `PUSH CANCEL` above the lamp strip; `mph·km/h` above `SEL`.
- The photo has every lamp lit (test state). Live, they start off — the shell
  no longer paints any of them; they are the `led` gauges in `Indicators`
  below.

## Channels

The gauges bind to the ECU-native names, with the alternate spellings in
`data.fallbacks` (`GaugeHost.readRaw` tries the primary channel, then the
fallbacks in order; an instance `channel_override` is authoritative):

| Gauge | Channel | Fallbacks | Range | Marks |
|---|---|---|---|---|
| Tach | `rpm` | `RPM` | 0 … 9000 | `crit` 8100 = red zone start |
| Speed | `vss1` | `speed`, `VEHICLESPEED` | 0 … 300 | — |
| Coolant | `coolant` | `clt`, `CLT` | 50 … 130 °C | `warn` 108, `crit` 118 = red cap |
| Fuel | `fuelLevel` | `fuel`, `fuelTankLevel` | 0 … 1 | `low_warn` 0.18, `low_crit` 0.08 = red cap |

## Acceptance renders

1. `renders/libre-s2000.png` — **photo match**: tach at 9000 (all segments),
   speed 300, coolant at H, fuel at F, every lamp lit, clock `1:16`, trip
   `100168 A`, odo `169.8`.

   ```json
   {
     "rpm": 9000, "vss1": 300, "coolant": 130, "fuelLevel": 1,
     "brakeSwitch": 1, "batteryVolt": 11, "oilPressure": 5,
     "checkEngine": 1, "maintRequired": 1, "cruiseActive": 1,
     "bootOpen": 1, "doorsOpen": 1, "absFault": 1, "seatBelt": 1,
     "airbagFault": 1, "parkBrake": 1, "highBeam": 1,
     "turnLeft": 1, "turnRight": 1
   }
   ```

2. `renders/libre-s2000-driving.png` — rpm 5200, speed 138, coolant mid,
   fuel 0.62, all lamps off: segments light part-way, the rest ghost.

   ```json
   {
     "rpm": 5200, "vss1": 138, "coolant": 90, "fuelLevel": 0.62,
     "batteryVolt": 13.8, "oilPressure": 40,
     "brakeSwitch": 0, "checkEngine": 0, "maintRequired": 0,
     "cruiseActive": 0, "bootOpen": 0, "doorsOpen": 0, "absFault": 0,
     "seatBelt": 0, "airbagFault": 0, "parkBrake": 0, "highBeam": 0,
     "turnLeft": 0, "turnRight": 0
   }
   ```

   The lamp channels are listed explicitly: an absent channel reads its range
   minimum, and `batteryVolt = 0` / `oilPressure = 0` would (correctly) light
   those two warning lamps.

## Implementation notes

- Renderers are sandboxed `ltgauge-draw/1` painters: `drawStatic` draws the
  panel, band track, ticks, labels; `drawDynamic` draws lit segments, digits,
  arc fills. Budget 2000 ops/frame, 250 ms, 64 KB source.
- **The band is not a path per segment.** Ghost and lit passes are one stroked
  path each, whose disjoint subpaths are the individual radial bars (2 ops per
  bar, four stroke calls for the whole tach band: ghost orange, ghost red, lit
  orange, lit red). The bar list is memoised per critical threshold, so a
  dynamic frame rebuilds nothing.
- The speed digits are a **stroked skeleton**: one path per digit with round
  caps and joins gives the tube, then a seam overlay draws the corner nicks
  and the mid-side V-notches. `fill` is never used for a segment.
- The aux arcs use tapered trapezoid wedges (one path per pass) — they are
  twice as thick relative to their radius as the tach band, so a
  constant-width stroke would close the inner gaps. Their duty is limited by
  the sub-pixel gap at 1×: 0.40°/0.52° of arc is ~1 px at the shipped size.
- `ctx.sink.stroke()` uses the line width set **at stroke time**, so a zone
  with its own bar width needs its own stroke call.
- No `measureText`; text uses `maxWidth` + `fit`.
- Palette tokens that actually drive the artwork:
  `face` (panel), `face_accent` (lower band), `plate` (gauge field + display
  window + digit seams), `label` (printed white), `needle` (orange scale /
  lit digits), `crit` (red zone, red lamps, red caps), `warn` (amber
  `MAINT REQ'D`), `value` (green turn arrows and `CRUISE CONTROL`),
  `trim` (crown screw metal), `hub` (lamp-trough floor), `glow` (lit brake
  lens). `needle` is unused by the shell.
- The fixture test in `packages/gauge-core/src/fixtures/__tests__/dashboardFixtures.test.ts`
  classifies the S2000's gauges explicitly: `s2000-tach`, `s2000-coolant` and
  `s2000-fuel` are *segmented* (the test counts lit bars at 0 / 50 / 100 % and
  expects 0 / about half / all of them, and that a tach frame is exactly four
  strokes ending on `palette.crit`), `s2000-speed` is *digital* (it must
  redraw for a different value), and neither is held to the needle-sweep test
  that gates the Integrale dials.

## Indicators

The trough lamps, upper-field lamps and turn arrows are **not** painted by
`s2000-shell`. They are 15 separate `led` gauges
(`gauges/libre-s2000-lamp-*.ltgauge`), each with a real channel binding and an
explicit on and off state.

- **Twelve pictograms** carry two embedded SVG states (`on_image` /
  `off_image`). The art is **bare** — the pictogram alone on a transparent
  background. The lit state adds a soft shadow on the *strokes* (a wider,
  13 %-opacity second pass of the same glyph) plus the renderer's glow tinted
  to the lamp's own ink; there is **no bloom disc**. A painted disc behind a
  bare icon reads as a lit button and leaves 15 dark circles when it is off.
  The one exception is the round park-brake lens (`brake-lens`), which really
  is a lens and keeps its own bloom.
- The two car pictograms are the reference's **open-warning** pair: `boot` (in
  profile, hatch raised) and `door` (from behind, both doors swung out). They
  are not an immobiliser lamp — the photo has no key pictogram.
- **Three word tell-tales** (`BRAKE`, `MAINT REQ'D`, `CRUISE CONTROL`) are
  `text_only` lamps: no artwork and no lens, just the name drawn in its ink
  colour (red / amber / green), on two lines where the reference uses two,
  and dimmed when off. The font is Bahnschrift SemiCondensed, which resembles
  the reference's condensed lettering; other hosts fall back to their sans.
  `BRAKE` is a single line at 0.72 of its 94 × 44 box, which puts its cap
  height at the reference's ~20 px; the host font is not as condensed as the
  reference's decal, so the word prints a little wider (86 px against 63).
  The two-line lamps use 0.46 so each line's cap height lands near 13 page px.
- Turn arrows blink at 2 Hz; every other lamp is steady.

Placement and size are measured, not eyeballed: every entry in the builder
carries an `ink` size in page px, which the SVG fit uses to print the
pictogram at exactly the size the photo shows, independent of the lamp's box.
Lamp centres (page px) and printed ink sizes:

| Lamp | x | y | ink |
|---|---|---|---|
| `BRAKE` (text) | 416 | 730.5 | 61 × 20 (0.72 box 94 × 44) |
| Battery | 501 | 730.5 | 54 × 34 |
| Oil can | 586 | 730.5 | 65 × 25 (body 34 × 13.5) |
| Check engine | 671 | 730.5 | 62 × 39 |
| `MAINT REQ'D` (text) | 756 | 730.5 | 43 × 29 (0.46 box 50 × 36) |
| `CRUISE CONTROL` (text) | 842 | 730.5 | 64 × 29 (0.46 box 68 × 36) |
| Boot ajar | 1002 | 730.5 | 61 × 28 |
| Door ajar | 1083 | 730.5 | 40 × 36 |
| ABS | 506 | 496 | 57 × 44 |
| Seat belt | 333 | 538 | 35 × 38 |
| SRS | 505 | 563 | 46 × 38 |
| Park brake lens | 995 | 562 | 34 diameter |
| High beam | 1072 | 559 | 55 × 31 |
| Turn arrows | 549 / 968 | 405 / 407 | 42 × 41 |

The row's box centres were already right; its *span* was too wide because
every pictogram printed 15–40 % oversized (`BRAKE` 82 px against 61, the
battery 60 against 54), so the ink sizes above are what fix the span
(385…1118 now, against the photo's 385…1118). The `BRAKE` word is the one
exception: its cap height now matches, but the host font is wider than the
reference decal (see above).

The upper field is placed at the photo's own positions (the field prints on
bare panel, so unlike the trough there is no housing to stay with). The
trough row stays on the shell's trough recess: the shell's interior is laid
out ~10 % taller than the photo (everything from the numerals down sits
~30–60 px low), and moving the lamps alone would put them outside the recess.
See "Known offset" below.

### Known offset (shell interior)

Measured against the same warp, the shell's interior is uniformly ~10 % too
tall about the panel's top edge: the trough row prints at 730.5 against the
photo's 669, the numerals sit ~45 px low, the clock/trip block ~30–40 px low
and the speed digits ~50 px low. The **lamps in the upper field are at the
photo's positions**; the numerals, `x1000r/min` caption, speed digits, clock
block and the trough recess were deliberately left where they are rather than
half-moved. Fixing it properly means rescaling the shell interior (band top,
recess, buttons, labels and display block) *and* the tach numeral radius and
the speed gauge box together.

| Lamp | File suffix | Channel | Lit when |
|------|-------------|---------|----------|
| `BRAKE` (text) | `brake` | `brakeSwitch` | truthy |
| Battery | `battery` | `batteryVolt` | < 12.5 V |
| Oil | `oil` | `oilPressure` | < 10 psi |
| Check engine | `engine` | `checkEngine` | truthy |
| `MAINT REQ'D` (text) | `maint` | `maintRequired` | truthy |
| `CRUISE CONTROL` (text) | `cruise` | `cruiseActive` | truthy |
| Boot ajar | `boot` | `bootOpen` | truthy |
| Door ajar | `door` | `doorsOpen` | truthy |
| ABS | `abs` | `absFault` | truthy |
| Seat belt | `belt` | `seatBelt` | truthy |
| SRS | `srs` | `airbagFault` | truthy |
| Park brake lens | `brake-lens` | `parkBrake` | truthy |
| High beam | `high-beam` | `highBeam` | truthy |
| Turn arrows | `turn-left` / `turn-right` | `turnLeft` / `turnRight` | truthy, blinking at 2 Hz |

The reference photo is an all-segments **test state**, so every lamp was drawn
lit. Live, they start off — which is correct: none of these channels is
asserted until the ECU publishes it.

Rebuild after editing the table in `../tools/build-lamps.mjs`:

```
node packages/gauge-core/fixtures/dashboards/tools/build-lamps.mjs
node packages/gauge-core/fixtures/dashboards/tools/strip-shell-lamps.mjs
```

The build script is the only writer of these gauges: it rewrites every lamp in
all three clusters, re-places them in the dashboard, and deletes lamp files (and
their placements) whose key no longer appears in the table, so renaming a lamp
leaves no orphan behind.
