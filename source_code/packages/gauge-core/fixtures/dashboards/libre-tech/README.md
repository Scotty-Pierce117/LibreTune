# LibreTech — reference cluster fixture

A 1520 × 900 dark-theme cluster reworked against a studio photo of a wide,
low aftermarket dash: two big dials whose **printed scale is a wide yellow
band with black numerals on it**, eight side meters on moulded plates, two
in-dial readout cards, a keystone lamp recess between the dials and the
cluster wordmark. Everything visible is v2 gauge/dashboard JSON.

This is the third reference dashboard (after `libre-integrale` and
`libre-s2000`) and the only one that uses **`style.face.image`** for dial
artwork rather than painting the face.

## Reference photo

`reference/` cluster photo (800 × 533, git-ignored) — a powered demo state:
both turn arrows on, check-engine lamp lit, the dials at 4509 rpm / 110 km/h.

Measure with a grid, don't eyeball. The housing in the photo is
**x 24..776, y 105..427 = 752 × 322 px, aspect 2.335**. It is mapped to the
fixture page at a uniform **1.984×**:

```
page_x = 1.984 * photo_x - 33.6
page_y = 1.984 * photo_y - 77.8
```

so the page housing is **x 14..1506, y 130..770 (1492 × 640)**. Useful crops
(photo px):

```
x=150 y=130 w=230 h=260   left dial: band, numerals, red zone
x=395 y=130 w=250 h=260   right dial
x=282 y=265 w= 80 h= 95   RPM/FUEL readout card
x=512 y=264 w=140 h=110   SPEED/GEAR readout card
x=300 y=130 w=180 h=100   keystone lamp recess
x= 70 y=150 w=145 h=220   left meter column
x=590 y=150 w=160 h=230   right meter column
```

## Layout

Page px at 1520 × 900.

| Zone | Gauge | Box / centre |
|------|-------|--------------|
| Full page | `Cluster Shell` | 0..1520 × 0..900 (housing 14..1506 × 130..770) |
| Dials | `Tachometer` (left) | box 310,224 412×412 → centre (516, 430), r 206 |
|  | `Speedometer` (right) | box 798,226 412×412 → centre (1004, 432), r 206 |
| Left column | `MAP`, `CTS`, `IAT`, `INJ DUTY` | x 130, w 160, tops 240 / 343 / 447 / 551, h 84 |
| Right column | `IGN ANGLE`, `TPS`, `BATTERY`, `OIL PRESSURE` | x 1226, w 160, same rows |
| In-dial readouts | `RPM` (owns the card) | 544,460 176×150, divider at y 549 |
|  | `FUEL` | 544,549 176×63 (text only) |
|  | `SPEED` (owns the card) | 1024,462 178×150, divider at y 547 |
|  | `GEAR` | 1024,547 178×65 (text only) |
| Lamp recess | check / coolant / brake / battery | keystone 664..855 × 202..262 |
| Wordmark | `LibreTech` | centred (762, 706), 44 px |

The side **plates** and the in-dial **cards** are not drawn by the meters the
way they used to be:

- The eight meter plates are part of `Cluster Shell`, because each one is
  **cut by its dial well** (the photo's moulding ends on the chrome ring).
  A meter gauge cannot see where the neighbouring dial is, so the shell draws
  the plates with the wells clipped out, and each meter prints into a
  160 × 84 content box inside its plate.
- The two big readout cards are drawn by the gauge that owns the upper cell
  (`RPM`, `SPEED`); `FUEL` and `GEAR` print into the lower cell and draw no
  plate. Each card is a rounded panel with a 1 px light border on a dark
  gradient face, mounted **under the dial's chrome bezel**: the painter clips
  the card to that ring and redraws the ring's arc over it.
- Ink roles come from the reference: number yellow, label white, unit yellow,
  on both the cards and the eight meter plates.

## What is live and what is static

| Feature | Live? |
|---------|-------|
| Needles (tach, speed) | yes — `drawDynamic` |
| Meter values, meter bar stacks | yes |
| In-dial values, gear text | yes |
| Dial face (dark machined disc, rings, sheen, vignette) | static — inline SVG in `assets.images`, referenced by `style.face.image` |
| Yellow scale band, black numerals, ticks, red zone, silver bezel | static painter |
| Housing, wells, meter plates, lamp recess, screws, wordmark | static painter (`Cluster Shell`) |
| In-dial script wordmark (tach only) | static painter (`Tachometer`) |
| Readout cards | static painter (`RPM`, `SPEED`) |
| **All seven tell-tales** | **`led` lamp gauges** |

## Lamps

Built by `tools/build-lamps.mjs`; positions are page px, measured off the
photo. Every lamp is bound to a real channel and ships two embedded SVG
states (lit / unlit). The turn arrows are the only blinking lamps (2 Hz).

| Lamp | File suffix | Channel (fallbacks) | Lit when | Centre | Box |
|------|-------------|--------------------|----------|--------|-----|
| Check engine | `-engine` | `checkEngine` (`mil`, `engineWarning`) | truthy | 703, 228 | 20 |
| Coolant | `-coolant` | `coolant` (`clt`, `CLT`) | ≥ 110 °C | 741, 228 | 20 |
| Brake | `-brake` | `brakeSwitch` (`brake`) | truthy | 779, 228 | 20 |
| Battery | `-battery` | `batteryVolt` (`batteryVoltage`, `batt`) | < 12.5 V | 817, 228 | 20 |
| Oil | `-oil` | `oilPressure` (`oilPress`, `sensor04`) | < 10 psi | 762, 586 | 20 |
| Turn left | `-turn-left` | `turnLeft` (`turnSignalLeft`) | truthy, 2 Hz | 309, 214 | 44 |
| Turn right | `-turn-right` | `turnRight` (`turnSignalRight`) | truthy, 2 Hz | 1210, 213 | 44 |

The four lamps in the keystone recess and the oil lamp in the V below the
dials are bare pictograms (no lens) — the reference prints them straight on
the recess. Note that the photo is a lamp-test state: its oil lamp is lit while
`OIL PRESSURE` still reads 30 psi, which the live binding cannot reproduce.

## Scale and needle geometry

- Band annulus **0.70..0.955 R**, numerals centred at **0.826 R**, upright
  and horizontally condensed to 0.62 the font advance — the reference's
  numerals sit inside the band (`numPx = R * 0.165`, about 31 page px cap).
  A **silver machined bezel** fills 0.955..0.985 R with a thin pale arc on the
  band's inner edge.
- Tach: 0..8000 with `data.crit = 6800`; the 7 and 8 print white on the red
  zone.
- Speed: 0..240; the scale stops at 0.955 of the sweep so the `240` numeral
  lands on yellow, and the red **end block** covers the last 2.8 % of the
  band. Numerals stay black over it.
- Needles: 0.72 R blades with a 0.104 R hub; the dial sweep is
  `start_deg 180`, `sweep_deg 270` (as before). The printed band is padded
  by a few degrees at each end so the `0` and the last numeral print fully
  on yellow, while the needle still uses the exact scale.

## Meter columns

The reference puts the seven-segment bar stack on the **outboard** edge of
each plate: left column on the left, right column on the right. The meter
painter keys that off the gauge name (`IGN ANGLE`, `TPS`, `BATTERY`,
`OIL PRESSURE` mirror), because a gauge cannot know its page column.
The bars are a live fill of the declared range, so cells with a value near
the bottom of their range (MAP at idle) light few bars, unlike the photo's
demo state where most stacks are full.

## Notes for the next editor

- The painters read `ctx.style.palette` in **camelCase** (`faceAccent`, not
  `face_accent`) — the resolved style is camelCase even though the file
  format is snake_case.
- `Cluster Shell` deliberately ignores `style.palette`: its colours are
  literal so the panel reads the same under any theme.
- The dial face artwork is embedded base64 SVG (1024² viewBox, r 500). The
  painter draws the palette band and numerals on top of it; the host draws
  the image from `style.face.image`.
- The row meters and readouts read only `ctx.values.value`; `motion.preset:
  "responsive"` has no visible effect on the numbers beyond their element
  motion.
- `GEAR` declares a 0..8 range but its painter maps `0` → `N`, `1..6` →
  digits, `7..8` → `D`.

## Known deviations

- The band numerals use the host's condensed face; the photo's is slightly
  narrower.
- Readout cards use rounded corners; the photo's have a chamfered edge.
- Meter-plate borders are slightly brighter than the photo's.

## Renders

`renders/libre-tech.png` (reference state: 4509 rpm, 110 km/h, check-engine
and both arrows lit) and `renders/libre-tech-driving.png` (5200 rpm,
138 km/h, 4th gear), both at 2×. They are presentation aids rendered from
the JSON, not gate inputs.

## Rebuilding the lamps

```
node packages/gauge-core/fixtures/dashboards/tools/build-lamps.mjs
```

The generator is idempotent and rewrites only each cluster's lamp gauges and
dashboard placements. See
[Indicators and Lamps](../../../../../docs/src/features/dashboards/indicators.md).
