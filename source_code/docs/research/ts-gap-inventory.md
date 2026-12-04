# TunerStudio → LibreTune gap inventory (MS3)

**Status:** research note for issue #34 (wayfinder map #32). Date: 2026-12-04.
**Scope:** MS3Pro PnP, `MS3 Format 0601.16P` (firmware 1.6.2), the real bring-up project
`SPTuner_RevB`, and LibreTune at HEAD `bdf134e`. Dashboards are deliberately excluded
(issue #34; map #32). Firmware flashing and MS3 thermistor/AFR calibration are listed only
in the deferred table because map #32 puts both out of v1.

**State key**

| State | Meaning |
|---|---|
| **Missing** | No equivalent surface in LibreTune. |
| **Partial** | A surface exists but a documented TS capability on that surface does not. |
| **Present-but-different** | The capability exists, but the workflow, format, or behaviour differs materially from TS. |

## Method

- Extracted both reference PDFs with the existing Node.js + zlib text extractor under
  `%TEMP%\opencode` (the PDFs have a real text layer; no OCR). Page numbers below are the
  printed page footers, which match the PDF page markers in `ms3ref.txt` / `ms3pro.txt`.
- Read the two reference PDFs end-to-end by chapter, plus the TunerStudio manuals site:
  the developer-manual index, the INI-spec landing page, the command-button page, the math
  parser page, and the comm-debug-log page (URLs inline).
- Inspected the loaded MS3 definition in the real project and the LibreTune code paths named
  in each row. “MS3 INI” below means
  `C:\Users\SPTuner\Documents\LibreTuneProjects\SPTuner_RevB\projectCfg\definition.ini`
  (`MS3 Format 0601.16P`, 21 pages × 1024 bytes). It is read-only evidence, not a repo file.
- Cross-checked hardware claims against `source_code/docs/ms3-bringup-report.md` and the
  concurrent protocol note `source_code/docs/research/ms3-protocol-unknowns.md` (issue #36),
  which decodes the captured TunerStudio comm log.
- **Not** re-tested on hardware. “Present” below means the code and documentation support
  the claim; it does not mean the path was exercised on the car in this session.

**Source aliases**

| Alias | Source |
|---|---|
| **TS ref** | `reference_docs/Megasquirt3_TunerStudio_MS_Lite_Reference-1.5.pdf` (TS 3.x / MS3 1.5.x) |
| **MS3Pro** | `reference_docs/MS3Pro_User_Manual_Firmware_1.6.1_MSPNP.pdf` (firmware 1.6.1) |
| **MS3 INI** | The real `MS3 Format 0601.16P` definition above |
| **#32** | <https://github.com/Scotty-Pierce117/LibreTune/issues/32> |
| **#33** | <https://github.com/Scotty-Pierce117/LibreTune/issues/33> |
| **#34** | <https://github.com/Scotty-Pierce117/LibreTune/issues/34> |
| **#36** | `source_code/docs/research/ms3-protocol-unknowns.md` |
| **#37** | <https://github.com/Scotty-Pierce117/LibreTune/issues/37> |

**Scope note on settings screens.** The MS3 INI declares ~2,271 `field` rows, 652
`panel` rows, 135 `curve` references, 100 table references, and 287 `commandButton`s. Almost
all of Basic/Load, Fuel, Ignition, Startup/Idle, Accel, Boost/VVT, Table Choices, and Advanced
Engine are ordinary `[UserDefined]` dialogs. They are covered once by the generic-dialog rows
below; I did not list each of the roughly 200 settings screens a second time.

---

## Milestone verdict

| Milestone | Verdict | Why |
|---|---|---|
| **M1 — MS3 out of the box** | **Partial** | Connection, page reads, live data and the tune/burn code exist and are hardware-verified up to a zero-change write. Still missing: a bundled/downloadable MS3 definition, a proven burn (#33), and an AutoTune that knows which MS3 table is fuel and which is AFR target. |
| **M2 — logs that leave the app** | **Partial** | Built-in trace/explore/offline-VE analysis is strong, but a normal drive log cannot be exported to CSV or MLV, and MS3's high-speed/SD loggers are absent. |
| **M3 — TS breadth** | **Partial, mostly strong** | Menus, curves, table operations and most dialog widgets are implemented. The concrete holes are `channelSelector`, offset-addressed channel functions, stop-on-close for output tests, and the built-in Trigger Wizard/SD/RTC panels. |
| **M4 — AI-grounded tuning** | **Present-but-different (ahead of TS)** | TS has no assistant; LibreTune has a real read/propose/apply loop. It is not yet grounded in logs beyond summary/tail, and it has no manual/citation layer. |

---

## M1 — MS3 out of the box

| Surface | TunerStudio behaviour (MS3) | LibreTune state | Evidence |
|---|---|---|---|
| **Project definition acquisition** | New Project detects the firmware and, if it lacks the definition, prompts and downloads the matching standard-release INI automatically (MS3Pro p.19; TS ref p.27–34). | **Partial.** Manual INI import works, but MS3 is not an online source: the online-source list is Speeduino/rusEFI/epicEFI/FOME only, and the only bundled definition in the tree is `demo.ini` (a rusEFI epicECU signature). The map’s “bundle the real 1.6.2 definition” decision is not implemented. | `source_code/crates/libretune-core/src/project/online_repository.rs:56–83`; `source_code/crates/libretune-app/src-tauri/resources/demo.ini:41`; `source_code/docs/src/reference/supported-ecus.md:78–81`; MS3Pro p.19 |
| **Connect / read the real definition** | Project communications test, Detect, then normal page reads (TS ref p.68). | **Present-but-different.** Handshake, signature, 21/21 page reads, per-page CRC and byte-identical page contents vs the TS capture are verified on the car. Realtime is a 512-byte block at ~6.9 kB/s. | `source_code/docs/ms3-bringup-report.md` §1 |
| **Edit / burn** | Edits go to RAM; Burn commits every pending screen; a burn is ~0.02 s and flash is rated ~100k burns (TS ref p.17, p.21). | **Present-but-different.** Table writes use read-back verification, and burns commit every dirty page then re-check each burned page’s CRC. A captured TS cell edit wrote **one byte**; LibreTune rewrites the whole table. A burn from LibreTune has still not been run on the car. | `source_code/crates/libretune-core/src/protocol/connection.rs:2276–2329,2494–2509`; `source_code/crates/libretune-app/src-tauri/src/commands/tune_io.rs:60–123`; `source_code/crates/libretune-app/src-tauri/src/commands/table_update.rs:83–97`; #36 summary row 5; `source_code/docs/ms3-bringup-report.md` §1; #33 |
| **Burn on dialog close** | “If you have not already clicked Burn any changes … will be burned automatically whenever a screen (or TunerStudio) is closed” (TS ref p.17). | **Present-but-different.** `auto_burn_on_close_dialog` is parsed and defaults true, but its own comment says “Nothing acts on this yet.” LibreTune requires an explicit Burn; `auto_burn_on_page_change` is off by default. This is arguably safer, but it is not TS behaviour. | `source_code/crates/libretune-core/src/protocol/connection.rs:417–430`; TS ref p.17 |
| **Realtime rate control** | Data Rate offers a reads-per-second setting (15/s recommended) and High Speed Runtime on/off (TS ref p.68–71). | **Present-but-different.** The stream is a fixed high-rate OCH/burst path; the only transport control is “Default Runtime Packet Mode” (Auto/Force Burst/Force OCH). No reads/s or high-speed-runtime knob. | `source_code/docs/ms3-bringup-report.md` §1; `source_code/crates/libretune-app/src/components/tuner-ui/dialogs/SettingsDialog.tsx:860–874`; `source_code/docs/src/getting-started/connecting.md:66–82`; TS ref p.68–71 |
| **Datalog capture** | Start prompts for an `.msl` filename, logs the ECU’s declared fields, Stop closes it (TS ref p.46). | **Present-but-different.** Streams a native `.ltlog` into the project’s `datalogs/` folder; channels come from `[Datalog]` plus aliases. There is no start-time channel picker, and a `[Datalog]` entry’s `condition` is parsed but not evaluated when choosing columns. | `source_code/crates/libretune-app/src-tauri/src/commands/data_logging.rs:94–206`; `source_code/crates/libretune-core/src/ini/types.rs:757–775`; `source_code/docs/src/features/datalog.md:13–42`; TS ref p.46 |
| **AutoTune: which table is fuel / which is target** | Tune Analyze Live tunes VE, secondary/switched VE, per-cylinder trim, and warm-up enrichment from the wideband (MS3Pro p.22); it is the Upgrade feature called Tune Analyze Live (TS ref p.344). | **Partial.** The AutoTune engine is capable, but the MS3 INI declares no `[VeAnalyze]`/`[WueAnalyze]`. Role inference therefore leaves VE and AFR tables as `Other`, and `fuel_tunable_tables` admits every 3D table whenever no table has the `Ve` role — including `afrTable1Tbl` and boost/VVT tables. AFR auto-discovery’s candidate list does not include `afrTable1Tbl`, so it falls back to a flat `settings.target_afr` unless the user explicitly picks the target. | `source_code/crates/libretune-core/src/autotune/mod.rs:49–115`; `source_code/crates/libretune-app/src-tauri/src/commands/start_autotune.rs:663–682,712–733`; `source_code/crates/libretune-core/src/ini/mod.rs:342–401`; MS3 INI has no `[VeAnalyze]`/`[WueAnalyze]`; MS3Pro p.22; TS ref p.344 |
| **AutoTune: warm-up enrichment** | Tune Analyze Live explicitly tunes warm-up enrichment (MS3Pro p.22). | **Missing.** `[WueAnalyze]` is parsed into `WueAnalyzeConfig`, but no AutoTune UI or command exposes a WUE analysis; the assistant/AutoTune surface is table-only. | `source_code/crates/libretune-core/src/ini/types.rs:1679–1704`; `source_code/crates/libretune-app/src/components/tuner-ui/AutoTune.tsx` (table picker only); MS3Pro p.22 |
| **MS3 definition metadata** | `[RunTime]` supplies gauge/indicator bar ranges and `[Tuning]` the tuning-screen spot/cursor metadata (MS3 INI lines 14247–14329). | **Partial.** Both sections are dropped with a warning on load. This affects gauge/indicator presentation, not tune values; dashboards are out of scope for this inventory. | `source_code/docs/ms3-bringup-report.md` §3 P2.3; MS3 INI 14247–14329 |

**M1 bottom line:** the transport/read/edit layer is no longer the main gap. The two
out-of-the-box blockers are definition delivery and AutoTune’s MS3 table semantics; the
hardware gate for burn remains #33.

---

## M2 — logs that leave the app

| Surface | TunerStudio behaviour (MS3) | LibreTune state | Evidence |
|---|---|---|---|
| **Export a normal datalog / open it in MLV** | TS writes `.msl`, and Data Logging → View with MegaLogViewer launches the installed MLV on it (TS ref p.46–49). The MS3Pro manual assumes MLV for playback (MS3Pro p.298). | **Missing (outbound).** LibreTune records only `.ltlog`; `.mlg` is read-only and there is no `.mlg` writer. `write_csv` exists but is `#[allow(dead_code)]` and wired to nothing. The “Save Log” command is a byte copy of the `.ltlog` under a `.ltlog` filter. Inbound `.msl`/`.csv`/`.mlg` opens fine, so the interoperability is one-way. | `source_code/crates/libretune-core/src/datalog/format.rs:13–20,82–110`; `source_code/crates/libretune-core/src/datalog/mlg.rs:1–4`; `source_code/crates/libretune-app/src-tauri/src/commands/data_logging.rs:286–301`; `source_code/crates/libretune-app/src/components/tuner-ui/DataLogView.tsx:483–501`; TS ref p.46–49; MS3Pro p.298; #37 |
| **Built-in log analysis** | MLV supplies graphs, scatter plots, and can modify a tune from log evidence (MS3Pro p.18; TS ref p.48–49). | **Present-but-different.** LibreTune has traces/playback, an Explore tab (histogram, scatter, expression filter), and an offline VE replay that shows per-sample refusal reasons, coverage, a train/holdout validation score, and can apply the proposal. This is not full MLV feature parity, but it is a real analysis surface. | `source_code/crates/libretune-app/src/components/tuner-ui/DatalogViewer.tsx:1–20,100`; `source_code/crates/libretune-app/src-tauri/src/commands/analyse_log.rs:1–16`; `source_code/crates/libretune-app/src-tauri/src/commands/log_analysis.rs:1–11`; MS3Pro p.18; TS ref p.48–49 |
| **Log-grounded diagnostics** | MS3Pro’s troubleshooting chapter uses logs to spot resets (`SecL` drop), lost-sync count/reason, and CEL bitfields (MS3Pro p.298, p.303–311); TS’ diagnostics loggers are the companion (TS ref p.339–343). | **Partial.** The assistant’s `query_datalog` returns per-channel min/max/mean/last or the last rows, and the Explore tab can filter/inspect. There is no automated fault/anomaly detector over a drive log (the existing anomaly detector is table-only), and no CEL/lost-sync decoder in the log view. | `source_code/crates/libretune-core/src/agent/tools.rs:113–128`; `source_code/crates/libretune-core/src/autotune/anomaly.rs:1–7`; `source_code/crates/libretune-app/src/components/tuner-ui/LogExplore.tsx`; MS3Pro p.298, p.303–311 |
| **MS3 high-speed diagnostic loggers** | TS offers a Diagnostics tab with tooth, trigger, composite, sync-error, and (registered) MAP/MAF/engine loggers; Start/Stop/Clear, fetch interval, and Capture to Logfile (TS ref p.339–343). MS3Pro documents tooth/trigger/composite/sync-error/engine (MS3Pro p.312–316). | **Partial.** LibreTune exposes only loggers declared in `[LoggerDefinition]`: the tooth view falls back to the **first** logger even if it is not a tooth logger; the composite view filters `kind == "composite"`; the trigger-scope view filters `kind == "csv"`. The MS3 1.6.2 definition declares five `csv` loggers (MAP/MAF/Engine/Engine+MAP/Engine+MAF), with the last four sharing the internal name `mafLogger`, and no tooth/composite/trigger logger. TriggerScope keys selection by name, so the four `mafLogger` entries collapse to one; only `MAP Logger` and the first `mafLogger` are reachable. `calcField` and field `updateCondition` are not parsed. | `source_code/crates/libretune-app/src-tauri/src/commands/tooth_logger.rs:87–96,133–140`; `source_code/crates/libretune-app/src/components/diagnostics/CompositeLoggerView.tsx:109–112`; `source_code/crates/libretune-app/src/components/diagnostics/TriggerScopeView.tsx:126–149`; `source_code/crates/libretune-core/src/ini/diagnostic_logger.rs:215–225`; MS3 INI 182–302; TS ref p.339–343; MS3Pro p.312–316 |
| **SD-card datalogging / Browse-Import** | TS configures SD logging (disabled/always/button/trigger, field selection, interval, max duration), browses/downloads/deletes files over the live link, and converts `.MS3` binary logs to `.MSL` (TS ref p.47–48, p.64–67; MS3Pro p.299–301). | **Missing.** No SD-card code exists; the MS3 menu’s `std_ms3SdConsole` is not handled and falls through to “open as dialog”, which fails. The serial protocol is documented in #36 §3 but unimplemented. | `source_code/crates/libretune-app/src/App.tsx:1952–1955`; MS3 INI 5948; `source_code/docs/research/ms3-protocol-unknowns.md` §3; TS ref p.47–48, p.64–67; MS3Pro p.299–301 |
| **Automatic logging / profiles / GPS** | TS has logging profiles and automatic logging (Upgrade; TS ref p.46); MS3Pro describes expression-triggered automatic logging and GPS-tagged logs (MS3Pro p.298–299; TS ref p.69). | **Partial.** LibreTune has auto-start on connect, max duration and auto-stop, but no user-selectable channel profile and no expression trigger. There is no GPS support (`discovery` only uses `$GP` to reject a GPS receiver as an ECU). | `source_code/docs/src/features/datalog.md:106–112`; `source_code/crates/libretune-app/src-tauri/src/commands/data_logging.rs:94–120`; `source_code/crates/libretune-core/src/protocol/discovery.rs:201–205`; TS ref p.46, p.69; MS3Pro p.298–299 |

**M2 bottom line:** the built-in analysis is ahead of a minimal viewer, but the milestone
promise — logs that leave the app — is unmet. This is the decision input for #37: CSV,
MLV `.mlg`, and native `.ltlog` are the three formats on the table; only native exists today.

---

## M3 — TunerStudio breadth

| Surface | TunerStudio behaviour (MS3) | LibreTune state | Evidence |
|---|---|---|---|
| **Generic INI dialog widgets** | `[UserDefined]` dialogs support field, checkbox, slider, displayOnlyField, runtimeValue, liveGraph, table, curve, gauge, indicator/indicatorPanel, commandButton, settingSelector, and `channelSelector`; layout positions North/South/East/West/Center, `xAxis`, `border`, `card`; `topicHelp` links (INI spec and command-button pages below; TS ref p.16–20). | **Partial.** The `DialogComponent` enum covers everything except `channelSelector`. MS3 uses `channelSelector` 10 times: six Generic PWM load axes and four Generic Closed-Loop load/feedback selectors. Those lines are simply absent from the parsed dialog, so the offset/size pair cannot be chosen. `layout_hint` other than `xAxis` is captured but not interpreted; `topicHelp` is rendered as a header link. | `source_code/crates/libretune-core/src/ini/types.rs:601–744`; `source_code/crates/libretune-core/src/ini/parser.rs:2944–3059`; `source_code/crates/libretune-app/src/components/dialogs/DialogRenderer.tsx:103–111`; MS3 INI 8478–8608,11595–11625; MS3Pro p.273–274; <https://www.tunerstudio.com/index.php/support/manuals/tsdevmanuals/137-ecu-definition-specification-aka-the-ini-document> |
| **MS3 offset-addressed generic I/O** | TS’ math parser has `getChannelValueByOffset`, `getChannelScaleByOffset`, `getChannelTranslateByOffset`, `getChannelMinByOffset`, `getChannelMaxByOffset`, `getChannelDigitsByOffset` specifically so channel offset/size constants can drive Generic PWM and Generic Closed-Loop (`getChannelValueByOffset(...)` etc.). | **Partial / broken for those features.** None of those functions exists in LibreTune’s expression engine. The MS3 INI uses them both in `[Constants]` scaling expressions and in `[OutputChannels]` (`pwma_load`…`generic_pid_load_b`), so those derived channels and axis scalings cannot be evaluated correctly and the dependent tables/curves cannot be trusted. | `source_code/crates/libretune-core/src/ini/expression.rs:784–1153`; MS3 INI 2608–2628,14924–15000; <https://www.tunerstudio.com/index.php/support/manuals/88-math-parser-functions>; MS3Pro p.273–274 |
| **Built-in `std_*` panels** | TS ships special panels beyond the INI: Trigger Wizard (TS ref p.150), Browse/Import SD Card (TS ref p.66), and a real-time-clock panel with “Set MS3 Time to Now” (TS ref p.289). | **Partial.** LibreTune synthesizes only `std_injection` and a minimal `std_ms3Rtc` (RTC trim only; its own comment notes the native panel’s “set clock to PC time” action is absent). `std_trigwiz` and `std_ms3SdConsole` are not handled; the fallback tries to open them as dialogs and fails. The Trigger Wizard’s underlying trigger-angle constants are still editable in the Ignition Options dialog, so the loss is the guided workflow, not the value. | `source_code/crates/libretune-core/src/ini/mod.rs:415–451`; `source_code/crates/libretune-app/src/App.tsx:1888–1956`; MS3 INI 5694,5948,9557; TS ref p.66, p.150, p.289 |
| **Curve editors** | Curves show points, a data table, axis options (set min/max, auto-scale), selected-point info, gauge/tooltips, and show/hide table (TS ref p.18–20). | **Present-but-different.** LibreTune supports point drag (and drag anywhere in the plot), set equal, increase/decrease, scale, interpolate, smooth, multi-select, undo/redo, axis min/max/auto, a live X-axis readout, and the data table. It always shows the data table rather than offering TS’ show/hide toggle; minor. | `source_code/crates/libretune-app/src/components/curves/CurveEditor.tsx:1121–1160`; `source_code/crates/libretune-core/src/ini/tables.rs:221–265`; TS ref p.18–20 |
| **Tables and 3D maps** | TS tables support set-equal, +/- one, add/subtract/multiply, blend, copy/paste, import/export, re-bin, history trail, follow mode. 3D Maps add yaw/roll, point selection/editing by dragging Z, active engine point, follow mode, even spacing, and “increment all active cells” (TS ref p.20–26, p.270–276). | **Present-but-different.** LibreTune’s 2D editor covers the table operations, per-table `.table` import/export, copy/paste, history trail, follow mode and re-bin. Its 3D surface is a react-three-fiber **viewer** with cell selection, live cell and trail; it has no Z-value drag editing, no yaw/roll sliders, and no per-map “3D Maps” menu. 3D is a per-table toggle, not an editing surface. | `source_code/crates/libretune-app/src/components/tables/TableToolbar.tsx:90–257`; `source_code/crates/libretune-app/src/components/tables/TableEditor3D.tsx:14–64`; `source_code/crates/libretune-core/src/table_file.rs`; TS ref p.20–26, p.270–276; MS3Pro p.117–118 |
| **Output tests / IO** | Output Test Mode Inj/Spk, I/O 1–3, CAN I/O, Idle Valve, Sequential, and Inj/Spk-disable; Enable Test Mode is locked unless RPM=0; closing the test dialog stops test mode via `clickOnCloseIfEnabled` (TS ref p.299–308; MS3Pro p.112–115). | **Partial (safety-relevant).** The MS3 output-test dialogs are ordinary `[UserDefined]` dialogs using supported widgets, so they render and the command buttons can be clicked. But `on_close_behavior` is parsed into the model and never read by the renderer: four separate MS3 test dialogs (output test, idle valve, electronic throttle, inj/spk-disable) carry a stop command on `clickOnCloseIfEnabled`, and closing the dialog will not send it. Test mode can remain active until manually stopped or the ECU is power-cycled. | `source_code/crates/libretune-core/src/ini/types.rs:725–755`; `source_code/crates/libretune-core/src/ini/parser.rs:2995–3038`; `source_code/crates/libretune-app/src/components/dialogs/fields/CommandButton.tsx`; `source_code/crates/libretune-app/src/components/dialogs/types.ts:29`; MS3 INI 6251,6988,9633,10270; TS ref p.299–308; MS3Pro p.112–115; <https://www.tunerstudio.com/index.php/support/manuals/tsdevmanuals/80-command-buttons> |
| **Math / expression language** | TS/MLV math parser exposes smoothing (`smoothBasic`, `smoothFiltered`), automotive helpers (`accelHp`, `aerodynamicDragHp`, `rollingDragHp`), history (`lastValue`, `historicalValue`, `maxValue`, `minValue`), lookup (`tableLookup`), accumulators (`accumulate`, `persistentAccumulate`), selection (`selectExpression`), aggregates (`sum`), timers (`timeToExceed`, `timeTrue`, `isTrueFor`, `toggle`), plus TS-only clock/channel functions (URL). | **Partial.** LibreTune has basic math, `if`, `table`, `arrayValue`, `log10`, `recip`, `timeNow`, `isOnline`, `int`/`trunc`, `not`, `boolean`, and path functions. It lacks all of the functions named in the left cell; `pastValue` is a stub (returns the current value) and `getAuxDigital` returns 0. The offset-based `getChannel*ByOffset` family is also absent (separate row above). | `source_code/crates/libretune-core/src/ini/expression.rs:784–1153`; <https://www.tunerstudio.com/index.php/support/manuals/88-math-parser-functions> |
| **Communications diagnostics** | Mini Terminal sends raw commands (`S`, etc.) to the MS3; Protocol Stats and Debug Log Comm expose link-level diagnostics; Help can build a debug package (TS ref p.69–72; <https://www.tunerstudio.com/index.php/support/manuals/130-capturing-comm-debug-log>). | **Partial.** LibreTune has throughput metrics (Rx/Tx B/s, pkt/s) and a console only for rusEFI/FOME/epicEFI; `supports_console()` is false for MS2/MS3. There is no raw Mini Terminal for MS3, no protocol-stats screen, and no user-facing “create debug package” action. | `source_code/crates/libretune-app/src-tauri/src/commands/console.rs:22–50`; `source_code/crates/libretune-core/src/ini/types.rs:77–80`; `source_code/crates/libretune-app/src-tauri/src/commands/metrics.rs:1–90`; TS ref p.69–72 |
| **Menus / settings findability** | The MS Lite reference is menu-tree driven: settings are reached through the toolbar and `[Menu]` tree; visibility/enable expressions hide or grey items, and Help opens the manual at the section (TS ref p.14–17, p.42–43). | **Present-but-different (strong).** LibreTune builds the INI menu tree, honours visibility and enable expressions, re-evaluates them live after tune changes, and adds a sidebar search with deep indexing of dialog fields, tables and curves plus a cross-tab settings search. The MS3 menu was verified at 257 items, 144 disabled, 1 hidden, 0 expression errors. | `source_code/CHANGELOG.md:890–923`; `source_code/crates/libretune-app/src-tauri/src/commands/menu.rs:10–47,176–312`; `source_code/crates/libretune-app/src/components/tuner-ui/Sidebar.tsx:25–59,232–263`; `source_code/crates/libretune-app/src/components/tuner-ui/dialogs/SettingsDialog.tsx:131–134,585–604`; TS ref p.14–17, p.42–43 |

**M3 bottom line:** the generic renderer carries most of MS3’s settings breadth. The four
M3 holes worth scheduling are (1) `channelSelector` + offset-addressed channel functions,
(2) stop-on-close for output tests, (3) the Trigger Wizard/SD/RTC built-ins, and (4) the
missing math-parser functions. Curves, menus and table editing are not the weak spots.

### Deferred by map #32 (still TS capabilities LibreTune lacks)

| Surface | TunerStudio behaviour (MS3) | LibreTune state | Evidence |
|---|---|---|---|
| **MS3 thermistor/AFR sensor calibration** | Tools → Un/Lock calibrations, Calibrate Thermistor Tables, Calibrate AFR Table, then re-lock and Burn; the MS3Pro manual makes this part of basic configuration (TS ref p.78–84; MS3Pro p.110–111). | **Partial, deferred out of v1.** TPS is INI-driven and works; MAP/Baro, battery and Un/Lock are ordinary MS3 INI dialogs and render. The thermistor/AFR wizards are Speeduino `t`-command paths and explicitly refuse non-Speeduino ECUs, including MS3. The real fix (flashlock + calibration page writes) is documented as bench research, not implemented. | `source_code/crates/libretune-app/src/App.tsx:1880–1950`; `source_code/crates/libretune-app/src-tauri/src/commands/sensor_calibration.rs:1–14`; `source_code/docs/ms3-bringup-report.md` “MS3 sensor calibration”; #32 out-of-scope |
| **MS3 firmware flashing** | Tools → Update/Install Firmware walks the MS3 bootloader flow and attempts to reload the tune (TS ref p.72–78). | **Missing, deferred out of v1.** LibreTune’s updater is DFU/OpenBLT only (rusEFI/Speeduino-family); it has no MS3 serial-bootloader path. | `source_code/crates/libretune-app/src-tauri/src/commands/firmware_update.rs:1`; `source_code/crates/libretune-app/src/menus/buildMenuItems.ts:280–303`; TS ref p.72–78; #32 out-of-scope |

---

## M4 — AI-grounded tuning

TunerStudio has no AI equivalent: Tune Analyze Live is an algorithmic VE/trim/WUE
calculator (MS3Pro p.22; TS ref p.344). The M4 rows therefore measure LibreTune against the
milestone’s own bar, not TS parity. Map #32 fixes the safety boundary: the assistant is
propose-only; autonomous writes and burns are out of scope.

| Surface | TunerStudio / baseline | LibreTune state | Evidence |
|---|---|---|---|
| **Assistant read/propose/apply loop** | No TS equivalent. | **Present-but-different (ahead).** Read tools cover tables, constants, features, tune summaries, health, realtime snapshots, datalogs, gauges and dashboards; proposals are validated, tiered, restored before apply, and never burned automatically. | `source_code/docs/src/features/ai-assistant.md:20–44,241`; `source_code/crates/libretune-core/src/agent/tools.rs:65–149`; `source_code/AGENTS.md` §12; #32 |
| **AI log-grounded diagnosis** | TS/MLV expose the raw field list, lost-sync reasons, CEL bits and log graphs; MS3Pro ch.8 is the human diagnostic workflow (MS3Pro p.298–316). | **Partial.** `query_datalog` only offers a per-channel summary (min/max/mean/last over ≤50 channels) or the last ≤50 rows; there is no windowed time-series query, no automatic anomaly/fault detection, and no CEL/lost-sync decoder for the model to reason over. | `source_code/crates/libretune-core/src/agent/tools.rs:113–128`; `source_code/docs/src/features/ai-assistant.md:31–33`; MS3Pro p.298–316 |
| **Domain / manual grounding** | TS’ help links open the MS3 reference at the exact section (TS ref p.17); the MS3Pro manual is the canonical tuning workflow (MS3Pro p.112–134). | **Missing.** Agent context is built from the loaded definition (tables, constants, help text) and live/log data; there is no retrieval layer over the MS3/TS manuals and no citation in proposals. Map #32 explicitly lists “what evidence AI-grounded diagnostics must cite” as still unspecified. | `source_code/crates/libretune-core/src/agent/context.rs:1–80`; `source_code/docs/src/features/ai-assistant.md:20–44`; #32 “Not yet specified” |
| **Tune-analysis breadth** | Tune Analyze Live tunes VE, trim and WUE (MS3Pro p.22). | **Partial.** The AI’s `summarize_tune_context` is VE-only; `tune_health_check` is the general health tool. There is no equivalent AI analysis for ignition, boost, VVT, idle or the per-cylinder trims beyond table reads. | `source_code/crates/libretune-core/src/agent/tools.rs:82–104`; MS3Pro p.22 |
| **Evidence / validation loop** | MLV can modify a tune from a log (MS3Pro p.18); TS itself does not score a proposal. | **Partial.** Offline VE replay already scores a proposal against held-out samples and reports a loss/gain. That validation is not wired into the AI proposal queue, and there is no eval harness for assistant proposals. | `source_code/crates/libretune-app/src/components/tuner-ui/DatalogViewer.tsx:1–20`; `source_code/crates/libretune-app/src-tauri/src/commands/analyse_log.rs:1–16`; `source_code/docs/src/features/ai-assistant.md:95–118` |

**M4 bottom line:** the assistant is real and ahead of TS, but “grounded” currently means
“reads the tune and a log summary,” not “cites the MS3 manual and explains a fault from the
log.” The missing pieces are log query depth, fault/lost-sync/CEL interpretation, and a
manual/citation layer.

---

## Biggest gaps, ranked

1. **MS3 AutoTune is not MS3-aware (M1, safety).** The MS3 definition has no `[VeAnalyze]`,
   so `fuel_tunable_tables` admits every 3D table when no VE role exists (including
   `afrTable1Tbl`), and AFR auto-discovery misses `afrTable1Tbl`, falling back to a flat
   target. A wrong pick scales the wrong table by measured/target AFR.
   Evidence: `source_code/crates/libretune-core/src/autotune/mod.rs:49–115`;
   `source_code/crates/libretune-app/src-tauri/src/commands/start_autotune.rs:663–682,712–733`.
2. **Logs cannot leave the app (M2, milestone blocker).** Native `.ltlog` only; `.mlg` is
   read-only, `write_csv` is dead code, and “Save Log” copies the binary. MLV, Excel and
   CSV consumers cannot read a LibreTune drive log. This is the core input to #37.
   Evidence: `source_code/crates/libretune-core/src/datalog/format.rs:13–20,82–110`;
   `source_code/crates/libretune-app/src-tauri/src/commands/data_logging.rs:286–301`.
3. **Output tests can be left active on dialog close (M3, safety).** The MS3 test dialogs
   depend on `clickOnCloseIfEnabled` to send “Disable Test Mode”/“Stop testing”; LibreTune
   parses the flag but never executes it. A closed dialog can leave injectors/coils in test
   mode until a power cycle.
   Evidence: `source_code/crates/libretune-core/src/ini/types.rs:725–755`;
   `source_code/crates/libretune-app/src/components/dialogs/fields/CommandButton.tsx`;
   MS3 INI 6251,6988,9633,10270.
4. **Generic PWM / Generic Closed-Loop are incomplete on MS3 (M3).** `channelSelector` is
   absent from the dialog model, and the `getChannel*ByOffset` functions it feeds are absent
   from the expression engine, so the MS3 dialogs and their derived channels/tables cannot
   be configured or evaluated correctly.
   Evidence: `source_code/crates/libretune-core/src/ini/types.rs:601–744`;
   `source_code/crates/libretune-core/src/ini/expression.rs:784–1153`;
   MS3 INI 8478–8608,11595–11625,14924–15000.
5. **MS3 high-speed diagnostics and SD logs are largely missing (M2/M3).** The MS3
   definition declares no tooth/composite/trigger logger, and four of its five `csv` loggers
   share the name `mafLogger`; the tooth view falls back to the first logger, and the
   SD-card browse/download path is absent.
   Evidence: `source_code/crates/libretune-app/src-tauri/src/commands/tooth_logger.rs:87–96`;
   `source_code/crates/libretune-app/src/components/diagnostics/TriggerScopeView.tsx:126–149`;
   MS3 INI 182–302; `source_code/crates/libretune-app/src/App.tsx:1952–1955`; #36 §3.
6. **The MS3 definition is not bundled or auto-acquired (M1).** The only bundled definition
   is a rusEFI demo; MS3 requires manual import, and the map’s “bundle the real 1.6.2
   definition” decision is not done.
   Evidence: `source_code/crates/libretune-core/src/project/online_repository.rs:56–83`;
   `source_code/crates/libretune-app/src-tauri/resources/demo.ini:41`; #32.
7. **AI lacks log depth and manual grounding (M4).** `query_datalog` is summary/tail only,
   tune summaries are VE-only, and no MS3/TS manual content or citations reach the model.
   Evidence: `source_code/crates/libretune-core/src/agent/tools.rs:82–128`;
   `source_code/crates/libretune-core/src/agent/context.rs:1–80`; #32.

**Deliberately not ranked:** MS3 thermistor/AFR calibration and firmware flashing are real
gaps but were placed out of v1 by #32; dashboards are out of scope by #34/#32; autonomous AI
writes/burns are out of scope by #32.

---

## Sources

- `reference_docs/Megasquirt3_TunerStudio_MS_Lite_Reference-1.5.pdf` — TS 3.x / MS3 1.5.x
  reference; page numbers cited in the tables.
- `reference_docs/MS3Pro_User_Manual_Firmware_1.6.1_MSPNP.pdf` — MS3Pro firmware 1.6.1
  tuning workflow and logging; page numbers cited.
- `source_code/docs/ms3-bringup-report.md` — verified MS3 state on the car (2026-12-01).
- `source_code/docs/research/ms3-protocol-unknowns.md` — issue #36; TS comm-log decoding, single-cell
  write, SD protocol, `f` command.
- TunerStudio manuals:
  - <https://www.tunerstudio.com/index.php/support/manuals>
  - <https://www.tunerstudio.com/index.php/support/manuals/tsdevmanuals>
  - <https://www.tunerstudio.com/index.php/support/manuals/tsdevmanuals/137-ecu-definition-specification-aka-the-ini-document>
  - <https://www.tunerstudio.com/index.php/support/manuals/tsdevmanuals/80-command-buttons>
  - <https://www.tunerstudio.com/index.php/support/manuals/88-math-parser-functions>
  - <https://www.tunerstudio.com/index.php/support/manuals/130-capturing-comm-debug-log>
- LibreTune code and docs at HEAD `bdf134e`, paths cited inline.
- Issues #32 (map/decisions), #33 (burn power-cycle), #34 (this ticket), #36 (protocol),
  #37 (log analysis surface).
