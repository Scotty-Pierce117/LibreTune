# MS3 INI audit — the real 1.6.2 definition through LibreTune's parser

**Status:** research note for issue #35 (wayfinder map #32). Date: 2026-12-04.
**Input:** `C:\Users\SPTuner\Documents\LibreTuneProjects\SPTuner_RevB\projectCfg\definition.ini`
(signature `MS3 Format 0601.16P`, 1,082,947 bytes, 21 × 1024-byte pages,
`ochBlockSize = 512`). Read-only evidence; the file was not copied into the repo.
**Scope:** the INI parser (`source_code/crates/libretune-core/src/ini/`), its expression
engine, and the dialog/menu/table consumers in `libretune-app`. This complements
`docs/research/ts-gap-inventory.md` (issue #34: TunerStudio → LibreTune surface gaps) and
`docs/research/ms3-protocol-unknowns.md` (issue #36: protocol facts). Dashboard design and
firmware flashing are out of scope, matching #32/#34.

## 1. Method

A temporary parse-only example was added at
`source_code/crates/libretune-core/examples/ini_audit_tmp.rs`, run against the real INI, and
then deleted. It used only the public `libretune_core::ini` API: `EcuDefinition::from_file`,
plus walks of constants, output channels, tables, curves, gauges, menus, dialogs, indicator
panels and help topics. It also re-parsed every condition/expression with
`ini::expression::Parser`, collected identifiers from the AST, and compared declarations in
the raw text with the parsed maps.

Exact command (PowerShell, from `source_code/`):

```powershell
$ini = 'C:\Users\SPTuner\Documents\LibreTuneProjects\SPTuner_RevB\projectCfg\definition.ini'
cargo run -q -p libretune-core --example ini_audit_tmp -- $ini `
  1> "$env:TEMP\ms3_ini_audit.txt" 2> "$env:TEMP\ms3_ini_audit.err"
```

The example was removed after the run. `git status` shows no tracked change from this audit;
this note is the only file the audit added.

**Limits.** This is a parse-time audit. It does not load `CurrentTune.msq`, so it does not
claim that any particular menu condition is true or false for the current tune. It also does
not exercise serial I/O; protocol claims are cross-checked against #36.

## 2. What loads

| Item | Count | Notes |
|---|---:|---|
| `[Constants]` constants | 2,468 | zero declared active constants dropped |
| `[PcVariables]` constants | 30 | stored in the same `constants` map, `is_pc_variable = true` |
| Output channels | 559 | 157 computed; 8 computed channels fail evaluation (see E2) |
| Tables | 97 | all map/axis constants resolve except `fp_dutyTbl` (K1) |
| Curves | 135 | all `xBins`/`yBins` constants resolve |
| Gauges | 290 | 289 real + one phantom `gaugeCategory` (K5) |
| Menus / menu items | 14 / 299 | 158 items carry a condition or an unimplemented `std_*` target; 0 unresolved targets |
| Dialogs | 648 | every active `dialog =` parsed |
| Indicator / readout panels | 7 / 0 | 92 indicators in the panels |
| Help topics | 1 | `helpGeneral` |
| Reference tables | 1 | `std_ms2gentherm`, 15 thermistor presets, 2 generators, 2 solutions |
| Controller commands | 194 | all 287 dialog command buttons resolve |
| Datalog entries | 417 | one channel name is invalid (K7) |
| `requiresPowerCycle` entries | 337 | consumed as a badge (`constants_read.rs:70`) |
| Burning | 21 commands, 20 non-empty | index 15 (TS page 16) is intentionally empty (RAM-only); handled |
| Constants crossing a page boundary | 0 | no `CONST_OVERFLOW` / `CONST_PAGE_OUT_OF_RANGE` |
| Output channels past `ochBlockSize` | 0 | no `CHANNEL_OVERFLOW` |

Protocol facts read by the parser:

- `endianness = big` (line 429), `nPages = 21`, 21 page identifiers, `ochBlockSize = 512`.
- `messageEnvelopeFormat = msEnvelope_1.0` (line 443).
- `blockingFactor = 256`, not 2048: `#set CAN_COMMANDS` (line 14) selects the 256 arm at
  line 447. This matches #36 §1 and contradicts the 2048 in the 2026-12-01 bring-up note.
- `retrieveConfigError` is present (line 440); `forceBigEndianProtocol` is **absent**.

## 3. Diagnostic inventory

Only two parser warnings are emitted, both from `warn_unknown_section`
(`parser.rs:757-768`), once per process (not once per load, because the seen-set is a
process-wide `OnceLock`):

```
[WARN] ini: unknown section [RunTime] — entries dropped ...
[WARN] ini: unknown section [Tuning] — entries dropped ...
```

| Category | Count | Detail |
|---|---:|---|
| Parser warnings | 2 | `[RunTime]`, `[Tuning]` |
| Unknown sections | 2 | above |
| Known-passive sections silently ignored | 3 | `[TurboBaud]`, `[AccelerationWizard]`, `[VerbiageOverride]` |
| Entire section lost to a guard | 1 | `[PortEditor]` (inside `#if INI_VERSION_2`) |
| Dialog widgets lost to the same guard | 2 | both `settingSelector` blocks in `sensorCal` |
| Unsupported dialog directives | 2 kinds | `channelSelector` ×10, `logFieldSelector` ×1 |
| `displayOnlyField` expression forms | 163 | expression used as a condition; value never displayed |
| `displayOnlyField` array-index names | 52 | stuck at “Loading …” |
| `field` names that are not constants | 27 | `{0}`, empty, or space-containing names |
| Conditions checked | 2,371 | menu + dialog + indicators + channels + datalog |
| Condition parse failures | 213 | almost all `name[index]`, plus one `=` |
| Condition eval failures | 8 | `getChannelValueByOffset(...)` |
| Deferred constant expressions | 88 constants / 195 fields | 20 constants / 80 fields fail on six `getChannel*ByOffset` functions |
| Unresolved dialog references | 82 | 27 fields + 52 display names + 3 panels |
| Unresolved menu targets | 0 | every leaf resolves to a dialog/table/curve/help/std |
| Unimplemented `std_*` targets | 2 | `std_trigwiz`, `std_ms3SdConsole` |
| Unresolved table axes | 1 | `fp_dutyTbl` |
| Unresolved curve axes | 0 | — |
| Unresolved gauge channels | 3 | 2 × `veTuneValue`, 1 phantom gauge |
| Ignored constant flags | 33 | `noMsqSave` ×28, `controllerPriority` ×5 |
| Ignored output-channel metadata | 2 | `scatteredOffsetArray`, `scatteredOchGetCommand` |

## 4. Per-item findings

Severity is relative to “MS3 usable as a first-class ECU”: **High** breaks a feature or shows
wrong values in a normal workflow; **Medium** is a dead menu/dialog or a wrong field; **Low**
is cosmetic, latent, or documentation-only.

### 4.1 Preprocessor and sections

| ID | INI section / line | Symptom | Code path | Sev |
|---|---|---|---|---|
| P1 | `[RunTime]` 14247-14273; `[Tuning]` 14276-14316 | Every key/value entry in both sections is dropped (17 active `[RunTime]` entries after the `#if/#else` branches; 11 active `[Tuning]` entries). `[RunTime]` holds gauge/bar ranges (`coolantBar`, `barHysteresis`, …); `[Tuning]` holds the tuning-screen `spotDepth`, `cursorDepth`, `gaugeColumns`, `pageButtons`, `gauge1..6`, `egoLEDs`. No reader exists. | `parser.rs:738-768` excludes both from the known-passive list; the dispatch catch-all `parser.rs:453-478` warns and drops. | Low (presentation; no tuning-value impact) |
| P2 | `#elif` at 13878, 13925, 13949, 14030, 14050, 14256, 14279, 14309, 14390, 14904, 15129, 15236 | `#elif` is not implemented; any subsequent `#else` toggles the false `#if` to true. If a project declares `LAMBDA`, the parser still takes the AFR `#else` arm instead of the Lambda `#elif` arm (gauges, front page, output channels, RunTime/Tuning). Currently latent because this project's `ecuSettings` is empty. | `parser.rs:234-258` handles only `#if`/`#else`/`#endif`; `parser.rs:314-318` skips every other `#` line. | Medium (latent wrong units/gauges) |
| P3 | `[PortEditor]` 11665-11701, guarded by `#if INI_VERSION_2` 11664; `#unset INI_VERSION_2` line 15 | Whole section skipped, so `def.port_editors` is empty. Menus 5855-5856 open dialogs 7167-7172 that embed `ms3_port_edit1/2`; those panels fail to resolve and render “Panel could not be loaded”. | `app_settings.rs:463-483` seeds symbols only from project `ecuSettings`/`CELSIUS`; no default `INI_VERSION_2`. Even if seeded, `parser.rs:3225-3250` reads only the name and label and ignores `enabledPorts`, `outputOffset`, `operators`, `threshold`, `hysteresis`, `conditionRelationship`, `activateOption`. Panel error: `PanelComponents.tsx:146-240,398-404`. | High for programmable outputs / menu parity |
| P4 | `settingSelector` 11401-11409, 11416-11424 inside `#if INI_VERSION_2` 11400/11415 | Both “Common MAP Sensors” and “Common Baro Sensors” preset dropdowns disappear; only the raw `map0`/`mapmax` fields remain. 16 `settingOption` lines are dropped. | Same `INI_VERSION_2` gap; the parser's `settingSelector`/`settingOption` arms (`parser.rs:3043-3111`) would otherwise handle them. The four targets `map0`, `mapmax`, `baro0`, `baromax` exist. | Medium |
| P5 | `[TurboBaud]` 342-350; `[AccelerationWizard]` 14320-14322; `[VerbiageOverride]` 5957-5960 | Accepted as known-passive and never consumed: turbo-baud on/off commands and speed, accel-wizard `tpsDotBar`/`mapDotBar`, and the “Engine Stroke/Rotary” / “No. Cylinders/Rotors” label overrides have no reader. The last one leaves the synthesized `std_injection` panel using the generic labels. | `is_known_passive_section` `parser.rs:738-752`; no consumers found. | Low |
| P6 | `[FrontPage]` 14027-14246 (8 gauges, 96 indicators, `egoLEDs` 14029-14033) | FrontPage is parsed, but the frontend never calls `get_frontpage`; only `get_status_bar_defaults` reads the first four gauge names. `egoLEDs` has no parser arm (the FrontPage parser handles only `gaugeN` and `indicator`). The MS3 front page and its 96 status lamps never reach the dashboard. | `parser.rs:1637-1678`; `ini_meta.rs:145-157`; no `get_frontpage` call anywhere in `libretune-app/src`; `channels.rs:173-186`; dashboard defaults are hard-coded in `dash/v2/defaults.rs`. | Medium for dashboard/indicator parity; Low if dashboards stay out of scope |
| P7 | `#error` line 42 | Silently skipped with every other `#...` line, so a parse can never fail on an authoring error. Not harmful in this INI. | `parser.rs:314-318`. | Low / informational |

### 4.2 Expression engine

| ID | INI section / line | Symptom | Code path | Sev |
|---|---|---|---|---|
| E1 | dialog conditions throughout; examples 7484, 7697, 10153 | `name[index]` is not a token. 213 conditions fail to parse; the dialog wrapper defaults every failure to visible/enabled `true`. `psEnabled[3]`, `portusage_a[0]`, `portusage_t[1]` etc. therefore show every row and enable every control. | `expression.rs:117-147` token set has no brackets; error at `expression.rs:615`; `ini_dialogs.rs:43-46` returns `Err`; `PanelComponents.tsx:444-473` `.catch(...) -> true`. | High |
| E2 | `[Constants]` 2607-2608, 2980 etc.; computed channels 14924-15000 | Six TS math functions are missing: `getChannelValueByOffset`, `getChannelScaleByOffset`, `getChannelTranslateByOffset`, `getChannelMinByOffset`, `getChannelMaxByOffset`, `getChannelDigitsByOffset`. 8 computed channels (`pwma_load`…`generic_pid_load_b`) fail evaluation; 20 constants (80 deferred fields) cannot resolve scale/translate/min/max, so Generic PWM A-F and Generic Closed-Loop A/B axes, targets and limits are wrong. | `expression.rs:776-1153` (`evaluate_function`); `mod.rs:630-706` (`resolve_dynamic_scales`); no implementation anywhere. | High |
| E3 | same constants (e.g. 2607) | `getChannelDigitsByOffset(...)` is the tenth constant field; the parser tries `parse::<u8>()`, fails, and stores `0` digits. No `digits_expr` is captured. | `constants.rs:355-357`. | Medium |
| E4 | `[Datalog]` 15478 | `{launch_opt_on = 3}` uses single `=`; the lexer rejects assignments. Independently, datalog entry conditions are never evaluated when choosing log columns. | `expression.rs:474-480`; `data_logging.rs:110-120` filters only `e.enabled` (always true). | Low |
| E5 | `[OutputChannels]` 14884 (`time`), 14343 (`scatteredGetEnabled`); `[Menu]` 5948 | `timeNow` and `tsLocalCanId` are undefined identifiers. The evaluator silently substitutes `0`. `time` computes 0; `scatteredGetEnabled` becomes true whenever `tsCanId == 0`; the SD-console menu gate can be wrong for a CAN-addressed setup. | `expression.rs:1173-1179`. | Low / Medium |
| E6 | all expressions | Unknown variables default to `0` instead of producing a diagnostic. This is why E5 does not appear as a parse/eval failure and is a general diagnosability hazard. | `expression.rs:1173-1179`. | Medium |
| E7 | `[Menu]` 5948 and any PC-variable gate | PC variables are declared into `def.constants`, but `collect_scalar_constant_values` reads only `tune.constants`/cache, never `TuneFile.pc_variables`. A PC variable such as `tsCanId` therefore evaluates as 0 in menu/dialog conditions (the gauge context gets its defaults separately, the menu context does not). | `constant_values.rs:36-54,58-97`; `App.tsx:1262-1266` passes `get_all_constant_values` as `filter_context`; no `pc_variables` merge. | Medium |

### 4.3 Dialog components

| ID | INI section / line | Symptom | Code path | Sev |
|---|---|---|---|---|
| D1 | `channelSelector` 8478, 8504, 8530, 8556, 8582, 8608, 11595, 11596, 11624, 11625 | The directive has no parser arm and no `DialogComponent` variant. Ten selectors disappear from six Generic PWM dialogs and the two Generic Closed-Loop dialogs, so the load/feedback offset and size constants cannot be chosen. | `parse_user_defined_entry` catch-all `parser.rs:3131`; enum `types.rs:628-744`; renderer `PanelComponents.tsx:674-770`. | High |
| D2 | `logFieldSelector` 9103; `sdcard_datalog` 9105-9107 | The directive is dropped, but `sdcard_datalog` references the synthetic panel `dataLogFieldSelector`; panel resolution fails and the dialog shows “Panel could not be loaded”. The SD-card logging menu therefore opens a broken settings screen. | Same parser gap; `PanelComponents.tsx:146-240`; error UI `398-404`. | High for SD logging |
| D3 | `displayOnlyField` 163 lines, e.g. 7697-7710, 7901-7941 | `displayOnlyField = "Injector A", { bitStringValue(portLabels, portusage_a[0]) }` is parsed as a text row; the expression is shoved into `enabled_condition`, and the row renders as the bare label only. The dynamic value is never displayed, and most expressions then fail on `[]`. | `parser.rs:2909-2942` (the `field_name` filter drops brace tokens, then `parse_brace_conditions` treats the brace as enable); `DisplayOnlyField.tsx:41-89`; `PanelComponents.tsx:706-709`. | High |
| D4 | `displayOnlyField` 52 lines, e.g. 7484-7490 | `displayOnlyField = "Programmable On/Off Output: Stepper Out 2", psEnabled[3], {psEnabled[3]}` stores the literal constant name `psEnabled[3]`. `get_constant` does exact-name lookup and fails; the row is stuck at “Loading …” forever. Its visibility condition also fails (E1). | `parser.rs:2920-2924`; `DisplayOnlyField.tsx:41-70,91`; `constants_read.rs:27-30`. | High |
| D5 | `field` 25 lines, e.g. 9389, 10999-11021 | `field = "label", {0}, {1}, {cond}` yields the constant name `{0}`, which does not exist. 27 field names in total are not constants (`{0}`, empty, or space-containing). Rows show “Loading $stringValue(…) …”. The intended `$stringValue(…)` label is not evaluated because it has no braces. | `parser.rs:2817-2841`; `DialogField.tsx:37-88,148`. | Medium |
| D6 | `field` 8096; trailing comma 10999 | `field = "Speed difference retard table", tc_opt3_vssdiff {tc_opt_on}` (missing comma) becomes a constant name with a space. The trailing comma at 10999 gives an empty name. Both are dead rows. | Same `field` arm. | Low |
| D7 | `liveGraph` ×5 (`liveGraph` 2761; graph lines 2776) | Parsed, but the renderer emits a static “Live Graph: title” placeholder; `graphLine` channels are not drawn. | `parser.rs:2761-2785`; `PanelComponents.tsx:749-755`. | Low |
| D8 | `topicHelp` 133 dialog + 33 table + 60 curve lines, e.g. 10732 | All 226 are `file://$getProjectsDirPath()/docs/...`. The parser stores the string verbatim; `$getProjectsDirPath()` is never substituted. Dialog help buttons open a bad URL; table/curve help strings are not rendered at all. | `parser.rs:2542-2551`; `DialogRenderer.tsx:103-114`; no `getProjectsDirPath` implementation. | Medium (help only) |
| D9 | `dialog` layout hints: 250 `yAxis`, 47 `border`, 17 `card` | Captured but only `xAxis` is acted on; the other hints silently fall back to the default stack. | `parser.rs:2562-2576`; `types.rs:610-615`. | Low |
| D10 | `settingSelector` (P4), `gauge` ×51, `table` components ×0 | The 51 embedded dialog gauges resolve; no dialog `table` components in this INI. Positive. | `DialogComponentRenderer` 760-762. | None |

### 4.4 Menus

| ID | INI section / line | Symptom | Code path | Sev |
|---|---|---|---|---|
| M1 | `[Menu]` single-brace conditions, e.g. 5627, 5694; two-brace 5727-5728 | The parser puts the only brace into `enabled_condition`; `visible` stays true. The menu bar hides only `visible == false`, so ~156 MS3 conditions grey items instead of hiding them. Only the two cranktaper rows with a second brace can hide. The sidebar likewise shows them disabled rather than absent. | `parser.rs:2317-2328,2390-2391`; `menu.rs:158-174`; `buildMenuItems.ts:194-199`; `buildSidebarItems.ts:18-31`. | Medium/low (UX fidelity) |
| M2 | `std_trigwiz` 5694; `std_ms3SdConsole` 5948 | No `handleStdTarget` case. The default path tries table/curve/dialog/port editor against the literal `std_*` name and fails with a warning toast. | `App.tsx:1952-1955`; `openTarget.ts:244-267`. | Medium |
| M3 | `std_ms2gentherm` 5627, 5943; `std_ms2geno2` 5628, 5944 | These are active menu items. The 2026-12-01 bring-up note's “definition.ini lines 5600-5601” are only the documentation comments; the actual entries are at 5627/5628 and 5943/5944. On MS3 the handler refuses them (`supportsSpeeduinoCalibration` is Speeduino/Unknown only). | `App.tsx:1935-1951`. | Medium (correct the record; calibration is deferred by #32) |
| M4 | `std_tpscal` 5623; `std_realtime` 5647 | Work: TPS opens the INI-driven TPS dialog; realtime opens the dashboard. | `App.tsx:1893-1934`. | None |
| M5 | `std_separator` ×43 | Parsed as `MenuItem::Separator` but filtered out of both the menu bar and the sidebar, so all 43 dividers vanish. | `buildMenuItems.ts:195`; `buildSidebarItems.ts:18`. | Low |
| M6 | all menu leaves | Every leaf target resolves; 14 menus / 299 items. Positive. | Harness `target_status=MISSING` count 0. | None |

### 4.5 Constants, tables and channels

| ID | INI section / line | Symptom | Code path | Sev |
|---|---|---|---|---|
| K1 | `[TableEditor]` 12894-12896 | `xBins = fpd_rpm rpm` has no comma. The parser stores the constant name as `fpd_rpm rpm`; `get_table_data_internal` errors “Constant fpd_rpm rpm not found”. The Fuel Pump Duty Table cannot open, and the panel at 7201 shows the panel error. | `parser.rs:1809-1814`; `table_internals.rs:218-221`; panel use 7201. | Medium |
| K2 | `[PcVariables]` 153-168; `[ConstantsExtensions]` 3903-3918 | 16 `string, ASCII, 20` aliases are parsed by the scalar branch: units becomes `"20"`, shape `Scalar`, size 1 byte instead of 20. 18 non-numeric `defaultValue` lines (16 aliases + `tsCanId` + `wue_lpg`) are dropped, so reset/CSV defaults miss them. | `constants.rs:365-424` (no `string` branch); `parser.rs:3772-3789` (parses only `f64`). | Low/medium |
| K3 | `[Constants]` 2896-2924 | `noMsqSave` (28) and `controllerPriority` (5) trailing flags are ignored. LibreTune has no way to know these arrays are runtime-owned and should not be saved/tuned. | `constants.rs:245-325` reads fixed columns and ignores trailing tokens. | Low |
| K4 | `[OutputChannels]` 14341-14342 | `scatteredOffsetArray` and `scatteredOchGetCommand` have no parser arm; only `ochBlockSize` and `ochGetCommand` are handled. The scattered-runtime path is not implemented. | `parser.rs:1361-1379`. | Low |
| K5 | `[GaugeConfigurations]` 13597-13998 (18 `gaugeCategory` lines) | `gaugeCategory` is fed to `parse_gauge_line` as if it were a gauge; `def.gauges` contains a phantom `gaugeCategory` with channel `X-Code dev`. | `parser.rs:1401-1406`; `gauges.rs:132-170`. | Low |
| K6 | `[GaugeConfigurations]` 14017-14018 | `advBucketGauge` and `veBucketGauge` use channel `veTuneValue`, which is neither a constant nor an output channel. Those gauges show 0/blank. | Gauge channel lookup; no `veTuneValue` definition in the INI. | Low |
| K7 | `[Datalog]` 15511 | `entry = vssLaunchL/oActive, ...` is not an output channel (the valid channel at 15060 is `vssLaunchOnOff`). Datalog will write a dead column. | `parser.rs:1580-1628`; `data_logging.rs:110-120`. | Low |
| K8 | `[SettingGroups]` 123-129 | Two groups parse; no runtime consumer. The `lambdaSensor`/`lambdaDisplay` choice is not surfaced in LibreTune. | `parser.rs:1409-1453`; no `setting_groups` reader outside `IniCapabilities`. | Low |
| K9 | `[Constants]`, `[TableEditor]`, `[CurveEditor]` | All declared active constants (2,468 + 30 PC vars), 97 tables, 135 curves and 648 dialogs parse. All curve bin references and all but one table axis resolve. Positive. | Harness `SECTION … missing=0`. | None |

### 4.6 Declared protocol keys with no consumer

| ID | INI section / line | Symptom | Code path | Sev |
|---|---|---|---|---|
| F1 | `[Constants]` 440 `retrieveConfigError` | Parsed into `ProtocolSettings.retrieve_config_error`, never sent. It still contains literal `\$tsCanId` and `\x07` (the post-process variable substitution skips it). After a burn that leaves MS3 in a settings-error state, LibreTune cannot fetch the 255-byte text. | `parser.rs:1118-1121`; `types.rs:1100`; no consumer. `connection.rs:3490-3503` only surfaces a received `0x03` status, not this query. | Medium |
| F2 | absent from this INI | `forceBigEndianProtocol` is not declared. The parser arm and `ProtocolSettings` field have no consumer. With `endianness = big` there is no impact today; a future little-endian INI using the flag would be silently ignored. | `parser.rs:1209-1212`; `types.rs:1153`. | Low (latent) |
| F3 | `[ReferenceTables]` 71, 73-75 | `tableWriteCommand` and `tableBlockingFactor` land on `EcuDefinition` (`Some("w\$tsCanId%2i%2o%2c%v")`, `Some(256)`), while the `ProtocolSettings` copies remain `None`. No runtime write path consumes either; MS3 calibration writes still go through the Speeduino `t` path. | `parser.rs:3326-3336`; `connection.rs:2517-2582`; #36 §1/§5; #34 deferred calibration row. | Medium (known/deferred) |
| F4 | `[Constants]` 439 `tableCrcCommand`, 452 `validateArrayBounds` | Parsed, no consumer. `tableCrcCommand` also keeps the raw `$tsCanId` placeholder. | `parser.rs:1170-1177,1222-1225`. | Low |
| F5 | `[Constants]` 447 | Parsed `blockingFactor = 256` because `#set CAN_COMMANDS` (line 14) selects that arm. Reads chunk at 256; writes at 248 (`blockingFactor - 8`). The ECU's `f` reply reports 2048, but LibreTune never sends `f`. The 2026-12-01 note's “blockingFactor = 2048” is wrong for the parsed definition. | `parser.rs:1126-1130`; `connection.rs:1851-1876,1908-1916`; #36 §1. | Informational/correction |
| F6 | `[Constants]` 433 | 21 burn commands; index 15 (TS page 16) intentionally empty; `non_burnable_pages` handles it. Positive. | `mod.rs:263-271`. | None |

## 5. What this means for M3

**The parser is structurally ready; the semantic layer is not.** LibreTune ingests the whole
real definition — 2,468 constants, 30 PC variables, 97 tables, 135 curves, 648 dialogs, 559
channels, 194 controller commands, 14 menus — with zero declared constants/tables/curves/
dialogs dropped and only the two `[RunTime]`/`[Tuning]` warnings. That should be the
starting point for M3, not a concern.

**The M3 gap is concentrated in a small number of MS3-specific dialects.** In priority order:

1. **Array indexing in expressions (`thing[index]`)** — one lexer feature unlocks the largest
   block: 213 failing conditions and 163 dropped dynamic readouts. Without it the I/O pin
   usage lists, output tests, and the EGO firing-order panel are effectively unreadable.
2. **The offset-addressed channel functions** (`getChannel*ByOffset`) — 8 derived channels
   and 20 constants (80 deferred fields), i.e. the whole Generic PWM / Generic Closed-Loop
   family. This is the same finding as #34's M3 row, now with counts.
3. **Seed `INI_VERSION_2` before parsing MS3 definitions** — recovers `[PortEditor]` and the
   two MAP/Baro `settingSelector` presets, and makes the two “Programmable On/Off Outputs”
   menu dialogs stop showing a panel error. The INI itself says (line 15) that TunerStudio
   sets this symbol. If MS3 port editing is out of scope, at least silence the dead path.
4. **Support value-producing `displayOnlyField`** — 163 `{ expression }` forms and 52
   `name[index]` forms. This is the difference between “the output-test dialogs render” and
   “their rows show the actual pin/function.”
5. **`channelSelector` and `logFieldSelector`** — 10 + 1 widgets; the former is required for
   Generic PWM/PID, the latter makes the SD-card settings dialog usable.
6. **Built-ins** — `std_trigwiz` and `std_ms3SdConsole` are still unhandled; the four
   `std_ms2gentherm`/`std_ms2geno2` entries are active but refused on MS3 (correct until the
   calibration path exists). `topicHelp` links (226) need `$getProjectsDirPath()` substitution
   before they will open.

**For #34's verdict:** “Partial, mostly strong” holds for the core tuning screens (Fuel,
Ignition, Startup, Boost, Advanced Engine), which are ordinary `field`/`panel`/`commandButton`
dialogs and parse cleanly. It is too generous for the hardware/diagnostic screens: the pin
usage lists, output tests, SD logging and Generic PWM/PID are substantially non-functional.
If M3 is scoped to tuning breadth only, items 1–5 can be scheduled after M3; if it includes
hardware setup and diagnostics, items 1–3 are milestone blockers.

**Corrections to older notes:**
- `blockingFactor` is parsed as **256**, not 2048 (F5; #36 §1 already has the protocol fact).
- `std_ms2gentherm`/`std_ms2geno2` are **active menu entries** at 5627/5628 and 5943/5944;
  the “commented out” lines 5600-5601 are the documentation block.
- `[RunTime]`/`[Tuning]` are not “legacy MS2 metadata”; they are the MS3 tuning-screen and
  gauge-bar configuration. Dropping them is harmless for tune values but is a real
  presentation gap if M3 wants an INI-shaped dashboard.
- The unknown-section warning is emitted **once per process**, not on every load.

**Suggested regression fixture:** a small sanitized INI fragment (not the real file) that
captures the patterns found here: `{ name[index] }`, `field = "Label", {0}, {1}, {cond}`,
`displayOnlyField = "Label", { expression }`, `xBins = const label` without a comma,
`#elif`, and an `INI_VERSION_2`-guarded section. That would keep the parser honest without
redistributing the proprietary definition.

## 6. Sources

- Real INI: `C:\Users\SPTuner\Documents\LibreTuneProjects\SPTuner_RevB\projectCfg\definition.ini`
  (`MS3 Format 0601.16P`); line numbers above are from this file.
- Parser: `source_code/crates/libretune-core/src/ini/{parser.rs,types.rs,expression.rs,constants.rs,tables.rs,gauges.rs,mod.rs}`;
  output channels `output_channels.rs`.
- App consumers: `source_code/crates/libretune-app/src-tauri/src/commands/{menu.rs,ini_dialogs.rs,constants_read.rs,table_internals.rs,data_logging.rs,app_settings.rs,channels.rs}`;
  frontend `components/dialogs/{DialogRenderer.tsx,PanelComponents.tsx,fields/DisplayOnlyField.tsx,fields/DialogField.tsx}`, `menus/buildMenuItems.ts`, `utils/buildSidebarItems.ts`, `App.tsx`, `services/openTarget.ts`.
- Prior notes: `source_code/docs/ms3-bringup-report.md`; `source_code/docs/research/ts-gap-inventory.md` (#34);
  `source_code/docs/research/ms3-protocol-unknowns.md` (#36).
- Harness output: captured in the session as `%TEMP%\ms3_ini_audit_final2.txt` (+ `.err`);
  the temporary example was deleted. The two warnings were the only `[WARN]` lines on stderr.
