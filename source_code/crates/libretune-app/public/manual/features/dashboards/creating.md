# Creating Dashboards (Clusters)

A **cluster** is a dashboard plus the gauges it uses: one `.ltdash` file and
the `.ltgauge` files its placements point at. The reference clusters
(Integrale, S2000, LibreTech) are exactly this — a shell, some dials, a lamp
strip — so creating or copying one is the normal way to start a design.

## Creating a cluster

1. Click **New cluster…** next to the cluster selector.
2. Give it a name.
3. Choose a starting point:
   - **Blank cluster** — one empty page with a dark backdrop.
   - **An existing cluster** — copies that cluster and every gauge it uses as
     an independent starting point.
4. Click **Create**. The new cluster is selected and its files are written
   straight away.

## Duplicating a cluster

1. Select the cluster you want to copy.
2. Click **Duplicate**.
3. Accept or edit the suggested name ("My cluster copy", "My cluster copy 2", …).

The copy gets fresh ids for the dashboard, its pages and every gauge, so
editing the copy never changes the original. Two things are deliberately kept
verbatim:

- **Gauge names**, because the name is the on-gauge title — appending "copy"
  would print "TACHOMETER COPY" on the dial.
- **Embedded artwork, painter code, thresholds, layouts and per-placement
  overrides**, so the copy looks and behaves identically.

Only the gauges the cluster actually references are copied; the rest of the
library is left alone.

If the source cluster points at a gauge file that is not in the library (an
undefined reference), the copy keeps that placement and a warning names how
many references could not be resolved. Delete the missing placements and drop
a gauge in their place.

## Deleting a cluster

**Delete cluster…** removes the selected cluster's `.ltdash` file. Its gauges
stay in the library, because another cluster may share them.

## Designing

Click **Design** to open the designer sidebar:

- **Gauges** lists every gauge in the library. Drag one onto the canvas, or
  select it and use the inspector.
- Pick a renderer and click **New** to create a gauge, **Duplicate** to copy
  the selected one, **Delete** to remove it (with a warning if a dashboard
  still uses it).

Selecting a gauge opens the inspector with five tabs:

| Tab | Edits |
|-----|-------|
| **Data** | channel, units, range, thresholds, lamp rule |
| **Look** | palette, face, bezel, ticks, needle, readout, title, zones, lamp artwork, embedded assets |
| **Motion** | feel preset, response model, spike flash, blink, per-element timing |
| **Code** | a custom `ltgauge-draw/1` renderer, sandbox-validated |
| **Layout** | the selected placement's rectangle and anchor, plus instance overrides |

Selecting a *placement* rather than the gauge switches the inspector to the
instance's own overrides, so one gauge can look different on two pages.

## Saving

**Save** writes every modified gauge and dashboard. The toolbar shows a dot
while there are unsaved changes. Creating, duplicating or deleting a cluster
writes its files immediately, so a change to the cluster list is never lost to
an unmount — and, for the same reason, those three actions are **not**
undoable (use **Delete cluster…** to undo a mistaken create).

Undo/redo (**Ctrl+Z** / **Ctrl+Shift+Z**) restores edits to the open cluster
and its gauges.

## Files

Dashboards and gauges are JSON:

- `<app_data>/dashboards/*.ltdash`
- `<app_data>/dashboards/gauges/*.ltgauge`

A gauge embeds its own images and fonts, so each file is portable on its own.

## Sharing

- **Export…** writes a `.ltdashbundle`: one JSON document carrying the
  dashboard plus every gauge it references.
- **Import…** reads a bundle (or a single `.ltgauge`) and, if a channel in the
  bundle is missing from the connected ECU definition, offers a remap step
  before adding it.

Imported gauges keep their ids when they do not collide; colliding ones get
fresh ids and the imported dashboard's references are rewritten to match.
