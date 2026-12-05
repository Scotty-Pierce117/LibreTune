# LibreTune - Implementation Guide for AI Agents

## Project Overview
LibreTune is a modern, open-source ECU tuning software for Speeduino, epicEFI, and compatible aftermarket ECUs.
It's built with Rust core + Tauri desktop app + React frontend.

## Supported ECU Platforms
LibreTune supports multiple ECU platforms, each treated as a distinct project:

| Platform | Description | INI Pattern | Test Coverage |
|----------|-------------|-------------|---------------|
| **Speeduino** | Open-source Arduino-based ECU | `speeduino*.ini` | Full platform test |
| **rusEFI** | Open-source STM32-based ECU | `rusEFI*.ini` (not FOME/epicEFI) | Full platform test |
| **FOME** | Fork of rusEFI with enhanced features | `*FOME*.ini` | All files tested |
| **epicEFI** | rusEFI variant for epicECU boards | `*epicECU*.ini` | Sampled testing (10 files) |
| **MegaSquirt** | MS2/MS3 ECU systems | `MS2*.ini`, `MS3*.ini` | Basic parsing |

**Note**: FOME, epicEFI, and rusEFI are separate projects and should not be conflated in code or documentation.

## Architecture
```
crates/
├── libretune-core/      # Rust library (ECU communication, INI parsing, AutoTune)
└── libretune-app/       # Tauri desktop app
    ├── src/              # React frontend
    ├── src-tauri/        # Tauri backend glue
packages/
└── gauge-core/           # @libretune/gauge-core — framework-independent gauge
                          # rendering engine (no React, no Tauri; enforced by
                          # its ESLint no-restricted-imports rule). Consumed by
                          # the app via an npm `file:` dependency. This is the
                          # seam a future standalone gauge app will reuse —
                          # never import app code from it.
```

## Tuning Goals
The project aims to provide professional ECU tuning workflow and functionality while:
- Using modern UI patterns (glass-card styling, smooth animations)
- Being open-source and legally distinct
- Improving UX (better keyboard navigation, tooltips, responsive design)

## Key Features Implemented

### 1. Table Editing (2D/3D)
- Location: `crates/libretune-app/src/components/tables/`
- Files:
  - `TableEditor2D.tsx` - Main 2D table editor with toolbar
  - `TableEditor3D.tsx` - 3D visualization (canvas-based)
- Backend: `crates/libretune-core/src/table_ops.rs`
- Features: Set Equal, Increase/Decrease, Scale, Interpolate, Smooth, Re-bin, Copy/Paste, History Trail, Follow Mode, per-table `.table` file import/export (TunerStudio-compatible; core reader/writer in `crates/libretune-core/src/table_file.rs`, commands in `commands/table_file_io.rs`)

### 2. AutoTune
- Location: `crates/libretune-app/src/components/tuner-ui/AutoTune.tsx`
- Backend: `crates/libretune-core/src/autotune/` (mod.rs, anomaly.rs, predictor.rs, health.rs, delay_measure.rs)
- Features: Auto-tuning with recommendations, heat maps, cell locking, filters, authority limits, lambda-delay compensation (fixed / flow-scaled / per-cell), fuel-cut and railed-sensor exclusion, AFR Delay Test (Tools menu; `delay_measure.rs` + `commands/afr_delay_test.rs`)
- **Documentation** (Feb 3, 2026):
  - Created comprehensive usage guide: `docs/src/features/autotune/usage-guide.md`
  - Added step-by-step workflow (Setup → Driving → Review → Apply)
  - Included real-world scenarios (NA, turbo, E85 engines)
  - Troubleshooting section with common issues and solutions
  - Keyboard shortcuts and best practices
  - Multi-location documentation: docs/src and public/manual (kept in sync)

### 3. Dashboard System (v2 format, gauge overhaul)
- Frontend: `crates/libretune-app/src/components/dashboard/` —
  `DashboardView.tsx` (pages/tabs, dashboard selector, save, minimal
  layout designer: select/drag/delete) and `GaugeCanvas.tsx` (rAF loop,
  ResizeObserver, refresh cap, `ChannelSource` store adapter).
- Engine: `packages/gauge-core/src/host/gaugeHost.ts` — cascade
  resolution, per-element motion, peak hold, spike flash, history, and
  the static-layer cache (24-gauge budget).
- Backend: `crates/libretune-core/src/dash/v2/` (JSON `.ltgauge` /
  `.ltdash`, `schema_version: 2`) and the `lt_*` commands in
  `commands/lt_files.rs`; `lt_library` materializes the defaults on first
  run and returns every file.
- Storage: `<app_data>/dashboards/*.ltdash` + `dashboards/gauges/*.ltgauge`.
- The old TunerStudio-derived XML dashboard model and its UI were deleted;
  `.ltdash.xml` files are intentionally not read.

### 4. Gauge Rendering (v2, every gauge is code)
- Built-in renderers: `packages/gauge-core/src/render/` — the curated
  twelve (`analog-dial`, `tach`, `arc-sweep`, `round`, `fuel-meter`,
  `h-bar`, `v-bar`, `segmented-bar`, `digital-readout`, `trend`,
  `histogram`, `led`), each two-phase (`drawStatic`/`drawDynamic`)
  through `DrawSink` and reading only `ResolvedStyle`/`ResolvedMotion`.
- Golden op-stream snapshots: `packages/gauge-core/src/render/__tests__/`
  (`vitest run -u` to regenerate deliberately).
- `GaugeLiveReadout` (`components/gauges/`) is the small text readout used
  by INI dialogs and the curve editor — not a renderer.

### 5. Default Dashboards & Gauge Library
- Location: `crates/libretune-core/src/dash/v2/defaults.rs` (v2 source of
  truth; `lt_library` writes them on first run)
- Eight default gauges (RPM dial, AFR/battery/advance readouts, MAP bar,
  coolant/intake bars, lambda trend) with deterministic ULIDs so
  regeneration is idempotent.
- Three dashboards: **Basic** (glanceable cluster), **Tuning**
  (monitoring-heavy), **Racing** (one giant tach) — dark palette, warning/
  critical zones, per-family motion defaults.

### 6. Dialog System
- Location: `crates/libretune-app/src/components/dialogs/`
- Files:
  - `SaveLoadBurnDialogs.tsx` - Save/Load/Burn tunes
  - `PerformanceFieldsDialog.tsx` - Vehicle specs for HP/Torque calculations
  - `NewProjectDialog.tsx` - Project creation wizard
  - `BrowseProjectsDialog.tsx` - Project selection
  - `RebinDialog.tsx` - Table re-binning with interpolation
  - `CellEditDialog.tsx` - Cell value editing dialog

### 7. Menu & Navigation
- Top menu bar: `crates/libretune-app/src/menus/buildMenuItems.ts` (builds the
  hierarchical menu tree from both static app menus and INI `[Menu]` sections),
  rendered by `crates/libretune-app/src/components/tuner-ui/MenuBar.tsx`.
- Toolbar: `crates/libretune-app/src/menus/buildToolbarItems.tsx`.
- Global keyboard shortcuts: `HotkeyManager.ts` (see it for the complete list).
- **Menu-bar layout (Jul 2026)** — three zones separated by vertical dividers:
  `File Edit View Tools │ <ECU/INI menus> │ Help`. The top-level menubar render
  loop branches on `item.separator`; ArrowRight/Left compute next/prev over a
  focusable-filtered list so keyboard focus hops over dividers. A user setting
  `show_ecu_menus_in_menubar` (Appearance → Layout, default on) hides the INI
  tuning menus from the bar (they remain in the sidebar).
- **Internationalization (i18n)** — `crates/libretune-app/src/i18n/` (init in
  `index.ts`, language list in `languages.ts`, locale JSON under `locales/`).
  Namespaces: `common`, `menu`, `dialog`, `errors`. English is the source/fallback.
  All app-menu labels and toolbar tooltips go through `t()`; the `&` access-key
  mnemonic and `\tCtrl+X` shortcut are embedded in the locale *values* because
  `MenuBar.tsx` parses them from the label string. INI-derived menu items and
  channel names are passed through verbatim (they are ECU content, not chrome).

### 8. Action Management
- Location: `crates/libretune-app/src/components/ActionManagement.tsx`
- Features: Action list, queue system, recording/playback

### 9. Pop-out Windows (Multi-Monitor)
- Location: `crates/libretune-app/src/PopOutWindow.tsx` - Standalone pop-out window renderer
- Location: `crates/libretune-app/src/PopOutWindow.css` - Pop-out window styles
- Features:
  - Pop any tab to its own window (External Link button in tab bar)
  - Dock-back button to return tab to main window
  - Bidirectional sync for realtime data and table edits
  - Window state persistence via `tauri-plugin-window-state`
- Implementation:
  - Hash-based routing: `#/popout?tabId=...&type=...&title=...`
  - localStorage for initial data transfer (`popout-{tabId}` key)
  - Tauri events for sync: `tab:dock`, `table:updated`, `realtime:update`
  - WebviewWindow API for creating new windows

### 10. Git-Based Tune Versioning
- Location: `crates/libretune-core/src/project/version_control.rs`
- Features:
  - Initialize Git repo for project (`git_init_project`)
  - Manual and auto-commit on save (user preference: "always"/"never"/"ask")
  - View commit history with timeline (`git_history`)
  - Diff between commits showing changed files (`git_diff`)
  - Checkout specific commits to restore tune state (`git_checkout`)
  - Branch management (create, switch, list branches)
  - Commit message format with placeholders: `{date}`, `{time}`, `{table}`
- Frontend: `TuneHistoryPanel.tsx` - Timeline view with diff modal, branch selector
- Settings: Version Control section in SettingsDialog

### 11. Project Templates
- Location: `crates/libretune-core/src/project/templates.rs`
- Built-in templates:
  - **Speeduino 4-cyl NA**: Basic naturally aspirated 4-cylinder gasoline engine
  - **rusEFI Proteus F4**: Advanced tuning for Proteus F4 board
  - **epicEFI Standard**: Standard configuration for epicEFI boards
- Template structure: name, description, ECU type, INI pattern, default connection settings
- Frontend: Template picker in NewProjectDialog with 3-mode flow (select template → configure or scratch)

### 12. AI Assistant (Bring-Your-Own-LLM)
- Core: `crates/libretune-core/src/agent/` (orchestrator, tools, context, summarize, safety, tiers, apply)
- LLM providers: `crates/libretune-core/src/llm/` (Provider trait + native OpenAI/Anthropic/Google impls over reqwest, plus DeepSeek on the OpenAI-compatible transport)
- Backend commands: `crates/libretune-app/src-tauri/src/commands/agent.rs` (agent_status, agent_send_message, agent_apply_proposals)
- Frontend: `crates/libretune-app/src/components/agent/` (AgentSidePanel, ChatPanel, ProposalQueue)
- Features: docked side panel (resizable, pop-out-able), multi-turn read loop (ReadToolExecutor), per-item review queue with safety-tier badges, authority clamping, INI validation
- Read tools (12): list_tables, read_table, read_constant, list_features, summarize_tune_context, tune_health_check, get_realtime_snapshot, query_datalog, list_gauges, read_gauge, read_dashboard, describe_renderer — all live-wired in `LiveReadExecutor` (agent.rs)
- Apply path (Aug 2026): `agent_apply_proposals` VALIDATES then APPLIES — table edits coalesced per table through `update_table_z_values_internal`, constants through `update_constant_internal`; pure grid math in core `agent::apply` (`apply_table_actions_to_grid`). Never burns; ECU RAM write only (same as manual edits).
- Capability tiers: `ai_capability_tier` read ⊂ {ui, tune} ⊂ config — filters the tool catalogue AND hard-rejects out-of-tier calls in `map_tool_call` (`CapabilityTier` in core tools.rs). `ui` (gauges) and `tune` are siblings.
- Gauge/dashboard tools (Phase 6): read `list_gauges` / `read_gauge` / `read_dashboard` / `describe_renderer` live in `LiveReadExecutor`; propose `propose_gauge` / `propose_painter_code` / `propose_dashboard_layout` map to `GaugeProposal` (`crates/libretune-core/src/agent/gauge.rs`) and arrive beside tune actions in `Proposal.gauge_proposed`. Applying is `agent_apply_gauge_proposal`, which re-validates, writes into the dashboards library and emits `gauge:library_changed` (the designer reloads). The prompt appendix in `AgentDock.tsx` carries the gauge schema, style/motion vocabulary and the `ltgauge-draw/1` API reference.
- Trust & traceability: pre-apply restore point; git commit per `auto_commit_on_save` ("always" saves+commits, "ask" returns a prepared message); API key in the OS keychain (`ai_keychain.rs`, graceful plaintext fallback)
- Proposals: pin-conflict warnings (post-processed in the command layer), batch drift warnings (>10% mean shift per table), unit-aware read results (per-request `unit_prefs`)
- UX: `agent:progress` events (TurnObserver in core) drive live "reading X…" activity; "Ask AI" toolbar button on table editors (`agent:ask` event opens the panel with context + prefilled input); per-chat token counter; provider presets incl. local Ollama/LM Studio
- Safety: the model only ever PROPOSES; nothing burns automatically. Gated by an "at your own risk" enablement (RiskAcknowledgement shared primitive). Settings reset risk-ack on provider/key change. `SendCommand`/`ExecuteLuaScript` remain unreachable by the model.
- Gap closures motivated by this feature: extended validate_action_set (min/max, cell bounds, DataType range, bits enum); TableRole enum + infer_table_roles(); summarize_tune_context(); constant safety tiering.

### 13. MCP Server (local, read-only + staged gauge proposals)
- Backend: `crates/libretune-app/src-tauri/src/mcp/` — `handler.rs` (rmcp `ServerHandler`), `server.rs` (axum loopback + bearer auth + start/stop/reconcile), `token.rs` (per-install token file), `proposals.rs` (staged-proposal store), `commands.rs` (Tauri surface), `tests.rs`
- Frontend: `crates/libretune-app/src/components/tuner-ui/dialogs/McpServerSection.tsx` (Settings → AI Assistant → MCP server) + the *External agent proposals* list in `components/agent/AgentDock.tsx`
- Ported from OpenTune's `ai_mcp.rs` / `ai_mcp_server.rs`, retargeted onto LibreTune's `agent::tools` catalogue
- Exposes the 12 read tools (8 tune + 4 gauge/dashboard), dispatched through the same `LiveReadExecutor` the in-app assistant uses (so the two surfaces cannot drift). Tune `propose_*` are withheld from `tools/list` AND refused by name — those need the in-app chat's review queue
- Gauge/dashboard `propose_*` (`propose_gauge` / `propose_painter_code` / `propose_dashboard_layout`) ARE advertised, but only when a `ProposalSink` is wired — and the sink exists only when `ai_capability_tier` permits gauge design (`ui` / `config`; `tune` does not). A call validates the proposal in core and **stages** it (in-memory `StagedProposalStore` on `AppState`, cap 32, id + `source: "mcp"`, `gauge:proposals_staged` event) — never a file write. The tier is re-checked at stage time, so lowering it mid-session stops staging. The AI dock lists staged proposals with Apply/Discard; Apply goes through the same `apply_gauge_proposal_impl` as the in-app path (which re-validates) and only then drops the entry, so a failed apply stays retryable. `mcp_status.pending_proposals` feeds the Settings note
- Handler takes an `ExecutorFactory` (`Arc<dyn Fn() -> Arc<dyn ReadToolExecutor>>`) and an optional sink, not an `AppHandle`, so the whole module is testable with a stub executor and no `tauri::App`
- Security: binds 127.0.0.1 only; constant-time bearer compare (`tokens_match`); rmcp Host AND Origin allow-lists pinned to loopback (rmcp's Origin default is an empty list = validation OFF); token file is 0600 on unix and never in `settings.json`
- Settings: `mcp_enabled` / `mcp_port` (default 8765), off by default. NOT routed through `update_setting` — the toggle reconciles a real socket, which the batch settings path cannot await; `mcp::commands` are called directly
- Docs: `docs/src/features/mcp-server.md` (synced to `public/manual`)
- Deferred: tune proposals over MCP — the store and review path now exist, but tune actions still need the in-app apply pipeline's restore-point and git traceability wiring before they are safe to expose

## Development Commands

### Backend (Rust)
```bash
# from the repository root
cargo build -p libretune-core
cargo test -p libretune-core
cargo clippy -p libretune-core
```

### Frontend (React/Tauri)
```bash
cd crates/libretune-app
npm install
npm run dev        # Development mode (Vite only)
npm run tauri dev  # Full Tauri app
npm run build       # Production build
npm run test:run    # Vitest (frontend tests)
npm run typecheck  # TypeScript checking
```

### Gauge engine (packages/gauge-core)
```bash
cd packages/gauge-core
npm install
npm run test:run    # Vitest — includes the golden painter op-stream snapshots
npm run typecheck  # TypeScript checking
npm run lint       # ESLint (incl. the React/Tauri import boundary)
# Regenerate goldens deliberately after an intended renderer change:
# npx vitest run -u
```

The v2 gauge/dashboard model (`GaugeFile`, `DashFile`, style + motion
tokens) is **defined in Rust** (`crates/libretune-core/src/dash/v2/`).
TypeScript bindings in `packages/gauge-core/src/generated/` are generated
from it — after changing the Rust model, run
`cargo test -p libretune-core dash::v2::model::export_bindings` and commit
the regenerated files (CI fails the diff otherwise). The constants file is
hand-mirrored and gated by the `generated_constants_ts_in_sync` test.

The **TS engine owns presentation defaults and behavior**, not the schema:
`style/families.ts` (renderer → family, built-in style defaults),
`motion/presets.ts` (the six feel presets), `style/resolve.ts` (cascade +
per-field provenance), `motion/step.ts` (the integrator). Renderers should
draw from `ResolvedStyle`/`ResolvedMotion` only — never re-implement a
fallback or read raw `StyleTokens` fields.

## INI File Format
LibreTune uses standard ECU INI definition files. Structure:
- `[MegaTune]` - Version info, signature, query command
- `[Menu]` - Menu structure with sub-menus
- `[TableEditor]` - Table definitions
- Dialog sections - Define settings dialogs

## Backend Command Pattern
All Tauri commands follow:
```rust
#[tauri::command]
async fn command_name(param: Type) -> Result<ReturnType, String> {
    // Implementation
}
```

## Component State Management
- Use React hooks (useState, useEffect, useMemo)
- Realtime data via event-based streaming: backend emits `realtime:update` events → `useRealtimeStream` → Zustand store (`stores/realtimeStore.ts`); components subscribe per-channel (`useChannelValue` / `useChannels`)
- Table data fetched on-demand via `get_table_data()`

## Tuning Best Practices (for AI agents)
1. **Backend First**: Always implement Rust backend commands before UI
2. **Type Safety**: All TypeScript interfaces should match Rust structs
3. **Error Handling**: All commands return Result<T, String>
4. **Performance**: Use useMemo for expensive computations, debounce user input
5. **Keyboard Navigation**: Follow standard ECU tuning hotkey patterns
6. **Legal Distinction**: All code must be original, never copied from proprietary software
7. **Git Workflow**: Commit changes but **NEVER push to remote** unless explicitly instructed by the user

## ECU Tuning Software Reference Analysis
Based on analysis of common ECU tuning software patterns:

### Menu Structure
- Main menu: Basic/Load, Fuel, Ignition, Tools, Diagnostics
- Sub-menus can be conditional based on ECU settings
- Special item: `std_realtime` opens dashboard

### Table Editor (2D)
- Toolbar: Set Equal (=), Increase (>), Decrease (<), Scale (*), Interpolate (/), Smooth (s)
- Right-click: Set Equal, Scale, Interpolate, Smooth, Lock/Unlock cells
- Re-binning: Change X/Y bins with automatic Z interpolation

### AutoTune
- Primary controls: Update Controller (checkbox), Send button, Burn button, Start/Stop
- Recommended table: Color coding (blue=richer, red=leaner)
- Tooltips: Beginning Value, Hit Count, Hit Weighting, Target AFR, Hit %
- Heat maps: Cell Weighting (data coverage), Cell Change (magnitude)
- Advanced: Authority limits, Filters, Reference tables

### Dashboard
- Gauge types: Analog dial, Digital readout, Bar gauge, Sweep gauge, LED
- Gauge properties: Channel, Min/Max, Units, Colors, Show history, Positioning
- Full-screen mode: Double-click gauge or background

### Dialogs
- Multi-panel layout: North, Center, East panels
- Field types: scalar (number), bits (dropdown/checkbox), array (table reference)

## Remaining Tasks for Future Agents
[x] Fix smooth_table bug (weight array indexing issue in table_ops.rs) - FIXED, all 10 tests pass
[x] Add more AutoTune algorithms (lambda compensation, transient filtering) - COMPLETED Jan 11, 2026
[x] Implement 3D table with react-three-fiber for better visualization - Enhanced with live cursor, trail line, cell grid overlay
[x] Add data logging/playback features - Implemented DataLogView with CSV import, playback controls
[x] All gauge types implemented (13/13) - RoundGauge, RoundDashedGauge, FuelMeter, Tachometer added
[x] Implement action scripting engine - COMPLETED Sprint 3 (Feb 4, 2026)
[x] Add plugin system for extensibility - COMPLETED Sprint 3 (WASM plugins with wasmtime)
[ ] **DEPRECATED**: Java/JVM plugin system (disabled Feb 4, 2026, see DEPRECATION_NOTICE.md)
[x] Add user manual/help system - COMPLETED: mdBook user manual, UserManualViewer component
[x] Implement project templates - COMPLETED Jan 12, 2026 (3 built-in templates: Speeduino, rusEFI, epicEFI)
[x] Add tune comparison/diff view - Implemented compare_tables command
[x] Implement Git integration for tune versioning - COMPLETED Jan 12, 2026 (local git, auto-commit settings, history panel)
[x] Add unit conversion layer (°C↔°F, kPa↔PSI, AFR↔Lambda) with user preferences - UnitPreferencesProvider implemented
[x] Add user-configurable status bar channel selection - COMPLETED Jan 11, 2026
[x] Create comprehensive test suite (CI + 46 unit tests added)
[x] Fix table map_name lookup (veTable1Map → veTable1Tbl)
[x] Remove hardcoded ECU channel names from status bar
[x] Remove hardcoded gauge configurations from dashboard
[x] Handle lastOffset keyword in constant parsing (afrTable, lambdaTable, etc.)
[x] Fix std_separator duplicate key warning in MenuBar
[x] Implement TunerStudio dashboard format (.dash/.gauge XML files)
[x] INI signature mismatch detection with user notification dialog
[x] Online INI repository search and download from GitHub (Speeduino, rusEFI)
[x] Resilient ECU sync with partial failure handling and status bar indicator
[x] TunerStudio project import (project.properties, restore points, pcVariables)
[x] Java properties file parser for TunerStudio compatibility
[x] PC variables persistence (pcVariableValues.msq)
[x] Restore points system (create, list, load, delete, prune)
[x] INI version tracking in tune files - COMPLETED Jan 11, 2026
[x] User-driven tune migration between INI versions - COMPLETED Jan 11, 2026
[x] Fix table operations integration (scale, smooth, interpolate, set equal, rebin) - All Tauri commands now wired to core library
[x] Frontend dialogs for restore points and project import
[x] Pop-out windows for multi-monitor support (dock-back, bidirectional sync)
[x] CSV export/import for tune data - Implemented with file dialogs
[x] Reset tune to defaults - Implemented reset_tune_to_defaults command
[x] Tooth logger (Speeduino/rusEFI/MS2) - Backend + ToothLoggerView.tsx
[x] Composite logger (Speeduino/rusEFI/MS2) - Backend + CompositeLoggerView.tsx
[x] Action Engine Enforcement (validation against INI) - COMPLETED Feb 8, 2026
[x] Math Channels / Expression Engine - Backend COMPLETED Feb 8, 2026
[x] rusEFI console support (text-based command interface) - COMPLETED Feb 1-2, 2026
  - [x] ECU type detection (Speeduino, RusEFI, FOME, epicEFI, MS2, MS3)
  - [x] Console command pass-through protocol (Step 3 - connection.rs)
  - [x] FOME fast comms with intelligent fallback (Step 5 - settings)
  - [x] Console UI component (Step 6 - EcuConsole.tsx + CSS)
  - [x] Tauri commands: send_console_command, get_ecu_type (Step 4 - lib.rs)
  - [x] App integration and menu items (Step 7 - App.tsx)

## Recent Changes

Detailed session-by-session history has moved to [CHANGELOG.md](CHANGELOG.md).
What follows is a high-level pointer to the most recent cleanup pass.

### Indicator lamps are stateful elements (Dec 2026)

- **A lamp is an on state and an off state, each possibly artwork.** A
  `.ltgauge` with `renderer.id: "led"` plus `style.lamp.on_image` /
  `off_image` (asset ids into its own `assets.images`, PNG/GIF/inline SVG),
  `data.on_when` and optional `motion.blink`. Never bake a tell-tale into a
  painter or a face image — it then cannot go out, which is exactly the bug
  this replaced in all three clusters.
- **Lens policy is per cluster.** S2000 and LibreTech print bare pictograms
  straight on the panel, so their artwork has no lens disc; the Integrale
  tell-tales really are glass lenses and carry a gasket and tint, and the
  S2000 park-brake lamp is a single lens. A printed word (`BRAKE`,
  `MAINT REQ'D`, `CRUISE CONTROL`) sets `style.lamp.text_only`, which draws
  the gauge name in `palette.label`, dims it when off and splits a two-word
  name over two lines. It wins over any `on_image`/`off_image` (the validator
  warns), so toggling it does not discard artwork the author already imported.
- **The host owns lamp state.** `GaugeHost.updateLamp` evaluates the rule
  against the **raw** channel value (motion never delays a warning light),
  with `motion.jitter` as hysteresis, then derives blink phase from `nowMs`.
  Renderers read `frame.lamp` and painters read `ctx.lamp` — never re-derive.
  An unbound channel is **off**, never lit.
- **Images travel as asset ids.** `DrawSink.drawImageAsset(id, …)` /
  `drawImageAssetRect(…)` are the only painter-facing image calls; the op
  carries the id and is resolved on the main thread by `AssetCache`
  (`host/assets.ts`). `drawImage(CanvasImageSource, …)` is in-process only.
  Every asset decodes at cache construction and again when its bytes change
  under the same id; `render()` returns true while a decode is pending or a
  lamp is blinking.
- **Asset references are maintained.** Renaming or removing an embedded image
  rewrites/clears `style.lamp.on_image` / `off_image`, `style.face.image` and
  `style.needle.image`; **Save** and cluster commit validate dirty documents
  first and refuse to write on errors (warnings do not block).
- **Exporter/authoring surfaces**: Inspector → Assets (import via
  `lt_read_image_asset`, rename, remove) then Lamp / Indicator / Blink; the
  assistant/MCP `propose_gauge` schema documents `on_when`, `style.lamp`,
  `motion.blink` and embedded assets.
- **Budgets**: an embedded image warns above 256 KiB and errors above 2 MiB
  (`validate.rs`, `MAX_IMAGE_BYTES`); SVG carrying scripts, event handlers,
  `<foreignObject>`, entities or external references is rejected.
- Docs: `docs/src/features/dashboards/indicators.md`.

### Libre Integrale, Libre S2000 & LibreTech cluster fixtures (Dec 2026)

- **Example dashboards are fixtures, not defaults.** Three high-fidelity
  reference clusters live in `packages/gauge-core/fixtures/dashboards/`:
  `libre-integrale/` (analog dials, seven painters), `libre-s2000/`
  (segmented tach band + seven-segment speedo + arcs, five painters) and
  `libre-tech/` (SVG dial faces + row meters + in-dial readouts, four painter
  sources). Each is one `<name>.ltdash` plus `<name>/gauges/*.ltgauge` and a
  spec README. They are *not* seeded into the user library — copy a
  directory's files into `<app_data>/dashboards/` to use it. New reference
  clusters belong there.
- **Their tell-tales are lamp gauges, not shell code.** The shells keep only
  static decoration (housing, moulding, bezels, dial wells, vents, screws,
  printed scale, wordmarks); every warning lamp and turn arrow is its own
  `led` gauge with lit/unlit art. Regenerate with
  `node packages/gauge-core/fixtures/dashboards/tools/build-lamps.mjs` and
  `…/strip-shell-lamps.mjs` after editing the lamp table.
- **Two gates keep fixtures honest.** `crates/libretune-core/tests/dashboard_fixtures.rs`
  parses/validates every fixture document (errors *and* warnings) and resolves
  each `gauge_ref`; `packages/gauge-core/src/fixtures/__tests__/dashboardFixtures.test.ts`
  compiles each painter through the sandbox gate, executes both phases against
  `RecordingSink`, asserts the op budget and then checks the gauge's family:
  needle angle at start/centre/end for dials, monotonic lit-segment counts for
  segmented gauges, distinct op streams for digital ones. Built-in lamp gauges
  get their own suite: bound channel, both states embedded, and a **different
  asset drawn in each state**. A painter that throws, exceeds 2000 ops, sweeps
  backwards, lights the wrong segments, or a lamp that regressed to a static
  picture fails CI.
- **`GaugeData.fallbacks` binds.** `GaugeHost.readRaw` tries the primary
  channel then each fallback in order; an instance `channel_override` stays
  authoritative. Authored gauges should list the names other ECU definitions
  publish the same quantity under (`coolant` → `clt`, `batteryVolt` → `batt`),
  not treat the field as documentation.
- **Painters read camelCase resolved style.** `ctx.style.palette` is
  `faceAccent`, not `face_accent` — the *file format* is snake_case, the
  resolved style is not. Every LibreTech painter had this bug and silently
  used a hardcoded accent.
- **Reference photos stay out of the tree.** `reference/` is git-ignored
  (`/reference/` in `.gitignore`); fixture READMEs cite the path, and shipped
  JSON/painters carry no OEM wordmarks, logos or traced artwork. The dashboard
  name is the single nominative reference.

### AutoTune second-table picker & table trace line (Aug 2026)

- **Numbered-sibling role inference** — `EcuDefinition::infer_table_roles`
  extends Ve/AfrTarget roles to digit-siblings of the `[VeAnalyze]`-labelled
  table (`veTable1Tbl` → `veTable2Tbl`), so dual-fuel Speeduino tunes can pick
  the second VE table in AutoTune again. The fuel-tune guard
  (`fuel_tune_refusal`) is unchanged and stays authoritative for both the
  picker list and `start_autotune`. See `is_digit_sibling` in
  `crates/libretune-core/src/ini/mod.rs` (issue #132 follow-up).
- **Trace line in the tab-view table editor** — `tuner-ui/TableEditor.tsx` now
  draws the SVG trail overlay (measured grid geometry, `yAxisBottom`-aware,
  layered under sticky headers) that the dialog-embedded `TableGrid` always
  had; the dialog trail was bumped to 3 px stroke / 4 px dots with a
  current-position halo.
- **AutoTune current-cell highlight wired** — derived live from the table's
  axis channels via `useChannels` (was dead state); tab-view tables fall back
  to `rpm`/`map` when the INI declares no axis channels; the secondary-table
  selector shows a "No other fuel tables" placeholder instead of echoing the
  primary.
- See the `2026-08-28` CHANGELOG block for details.

### AI Assistant enhancement pass (Aug 2026)

Four phases; see the `2026-08-26` "AI Assistant" CHANGELOG block for the
full list. Headline: the apply path was a silent no-op (validate + flag
modified, never write) and now really applies through the internal write
paths; the two analysis read tools are live; the capability tier is
enforced in core; proposals get pin-conflict + batch-drift warnings,
applies get a pre-apply restore point and git traceability; the API key
moved to the OS keychain; plus realtime/datalog read tools, live progress
events, an "Ask AI" table button, token counter, and provider presets.

### Dialog fidelity, `.table` IO, pin gating & AutoTune sampling (Aug 2026)

- **Per-table `.table` import/export** — TunerStudio-compatible
  single-table save/load (`table_file.rs` + `commands/table_file_io.rs`,
  toolbar buttons in both table editors). Import requires exact dimension
  match (no silent resampling).
- **Auto online INI search on signature mismatch** — the mismatch dialog
  searches online sources (Speeduino/rusEFI/FOME) automatically; downloads
  remain explicit.
- **AutoTune sample integrity** — match window follows stream cadence
  (was dropping ⅓–½ of samples on real hardware); overrun fuel-cut and
  railed wideband readings excluded with named rejection reasons.
- **AFR delay test measures half-excursion (median) delay** — plus
  settle-window sampling, an in-progress guard, and recovery traces drawn.
- **Pin lint gating** — switched-off features don't claim pins, 'Board
  Default' is not a pin, loading a tune isn't blocked by pin lint
  (`commands/pin_conflicts.rs`).
- **Dialog rendering fidelity** — enable-condition fields disabled not
  hidden; command-button / indicatorPanel labels and dynamic units
  evaluated; indicatorPanel without `columns` renders; xAxis layout hint
  respected.
- **CI modernized** — lean gated flow with reusable composite actions.
- See the `2026-08-20` CHANGELOG block for details.

### std_* panel synthesis & offline constant reads (Aug 2026)

- **`std_injection` panel now synthesized (Issue #152)** — built-in
  `std_*` panels referenced via `panel = std_*` are no longer stubbed with a
  placeholder; `EcuDefinition::std_panel_definition` rebuilds them from the
  constants present in the loaded INI (`std_injection` → injection constants
  incl. `reqFuel`; `std_ms3Rtc` → `rtc_trim`). Validated against a 687-file
  ECU corpus.
- **Offline constant reads now fall back to the cache** — `get_constant_value`
  returned `0` for `<pageData>`-format MSQs; now falls back to the
  `TuneCache` (decoded page bytes) like the canonical helper does.
- See the `2026-08-13` CHANGELOG block for details.

### UI / menu pass (Jul 2026)

- **Menu i18n (Issue #72)** — all File/Edit/View/Tools menu items and toolbar
  tooltips now route through `t()` (previously hardcoded English); mnemonics and
  shortcuts baked into locale values.
- **Menu-bar grouping** — three zones with dividers
  (`File Edit View Tools │ ECU │ Help`); Tools pulled left.
- **Settings search** — title-bar search filters settings across all tabs.
- See the `2026-07-31 — Menu i18n fix, menu-bar grouping, settings search`
  CHANGELOG block for details.

### Phase 1–8 cleanup pass (Apr 2026)

The codebase has just completed an eight-phase cleanup pass focused on
removing vestigial code, deduplicating architecture, and unifying the UI
language. See `CHANGELOG.md` for full per-phase details.

- **Phase 1–3**: Dead-code deletions, layout-duplication removal, full Java
  plugin removal (WASM is now the only plugin system).
- **Phase 4**: UI consistency pass — shared `Dialog` / `Button` /
  `FormField` / `EmptyState` primitives in `components/common/`; 20+
  dialogs migrated; CSS hex sweep tokenized; lucide-react adopted; pop-out
  window theme parity.
- **Phase 5**: `lib.rs` reduced from 14,475 → 419 lines; 72 command modules
  under `crates/libretune-app/src-tauri/src/commands/` (the count has since
  grown to ~80).
- **Phase 6**: Folder reorg (`src/contexts/` for cross-cutting providers);
  `DialogRenderer.tsx` split into `dialogs/types.ts` and `dialogs/fields/`.
- **Phase 7**: `dashboard.rs` centralized under `dash/layout.rs`; default
  dashboards become Rust source of truth; deleted vestigial
  `LibreTuneDefaultDashboard.ts` and `AutoTuneLive.tsx`; `realtime/evaluator.rs`
  documented; `smooth_table` confirmed fixed (13/13 tests, 0 ignored).
- **Phase 8**: Documentation hygiene — `CHANGELOG.md` created in Keep a
  Changelog format; this section trimmed; `docs/architecture.md` added.

## Notes
- The project is a git repository — commit incrementally on a feature branch.
- **Cross-platform directories** (resolved at runtime):
  - Projects: `~/Documents/LibreTuneProjects/` (or platform equivalent)
  - App Data: `~/.local/share/LibreTune/` (Linux), `~/Library/Application Support/LibreTune/` (macOS), `%APPDATA%\LibreTune\` (Windows)
  - Definitions: `<app_data_dir>/definitions/`
- Reference ECU software files are in `TunerStudioMS/` (for understanding INI format patterns only)
- **IMPORTANT**: Always use "AutoTune" not "VE Analyze", and avoid TunerStudio trademark terminology

## Agent skills

### Issue tracker

Issues live in GitHub Issues on `Scotty-Pierce117/LibreTune`, via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Five canonical triage states, each label string equal to its role name (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the project root. See `docs/agents/domain.md`.
