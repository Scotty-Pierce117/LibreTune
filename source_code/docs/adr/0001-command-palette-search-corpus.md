# Findability: one command palette over a definition-scoped search corpus

LibreTune needs one way to find a tune entity, an app setting, a help topic, or a command without knowing which menu, dialog, or settings tab hides it. We decided on a single `Ctrl/Cmd+K` **command palette** backed by a read-only **search corpus** built in Rust when an ECU definition loads; the frontend merges the static app catalogue (settings sections, manual headings, commands) and does matching and ranking locally. Tune results are scoped to the loaded definition, so search can never offer a constant, table, or dialog the connected ECU does not define.

## Considered Options

- **One row per dialog location instead of per entity.** Rejected: a constant such as `reqFuel` appears in many dialogs, and repeating it once per location floods the list. A canonical row carries its primary breadcrumb and an `N locations` picker.
- **Frontend-assembled corpus through many small IPC calls.** Rejected: the frontend cannot read INI structs, and per-keystroke calls are slow. The corpus ships once per definition.
- **Persisted, cross-definition index.** Rejected for v1: it invites results that do not exist in the loaded tune, adds staleness and migration work, and the map keeps search conceptual-parity scoped.
- **A separate global-search page plus a command palette.** Rejected: two engines, two rankings, and the sidebar already demonstrates how the second one drifts.

## Consequences

- A command registry with stable ids is required; app menu items are currently closures with no lookup, and Settings and the manual are local modal state with no deep-link entry point.
- `get_search_corpus` becomes a contract: one serializable entry per canonical entity, with locations, aliases, target kind, and category path, rebuilt only when the definition changes.
- Settings sections gain stable ids and a static frontend catalogue; the DOM `textContent` scan is removed so palette and inline settings filter share one source.
- The sidebar's `Ctrl+K` and deep `searchIndex` behaviour move into the palette; the sidebar input becomes a label filter.
- Manual body text and contextual table/dialog operations are deliberately not searchable in v1.
- Acceptance is a fixed set of representative queries backed by unit tests; the full decision record is [issue #38](https://github.com/Scotty-Pierce117/LibreTune/issues/38).
