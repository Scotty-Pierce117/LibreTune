# LibreTune

LibreTune is a modern, open-source ECU tuning application for Speeduino, rusEFI, FOME, epicEFI, and MegaSquirt hardware. This glossary fixes the vocabulary the project uses when talking about ECU support and TunerStudio alignment.

## Language

**MS3 compatibility**:
LibreTune can drive an MS3 or MS3Pro ECU through the full tuning loop — connect and identify, load the ECU's definition, read and burn tables, stream realtime data, datalog, and AutoTune — without TunerStudio.
_Avoid_: MS3 support, MS3 parity

**TunerStudio parity**:
LibreTune covers the same tune model and tuning workflows as TunerStudio for a given ECU. Dashboards are excluded: LibreTune's dashboard and gauge engine is its own and neither reads nor writes TunerStudio dashboard files.
_Avoid_: TS parity, feature parity

**Conceptual parity**:
TunerStudio parity in concepts, tune model, and workflows, with tune and log import/export compatibility, while the interface remains LibreTune's own. Explicitly not visual parity, menu parity, or dashboard-file compatibility.
_Avoid_: visual parity, menu parity, pixel parity

**AI-friendly**:
Every ECU capability is exposed as a typed, documented command an assistant can call; explanations cite the definition constant or log channel they derive from; tuning suggestions carry the evidence that produced them.
_Avoid_: AI-powered, smart tuning

## Setup

**Guided setup**:
The zero-project first-run flow that takes a fresh install to a proven connection and a baseline tune, and the same proof gate when an existing project has no baseline. Port scanning, exact definition resolution, the verified read, and the baseline are its stages.
_Avoid_: wizard, onboarding, quick start

**Definition match**:
Exact, normalized equality between the ECU's reported signature and a definition's declared signature. Only a definition match permits writes; a near or unknown signature permits a read-only visit, never a write.
_Avoid_: compatible definition, nearest match, close enough

**Proven connection**:
A connection whose definition matches exactly and whose every declared ECU page has been read, with an ECU-side CRC matching the read bytes on every page that exposes a page CRC. A definition that declares no page CRC proves the session with a clean full read; the baseline records each page's `crc_verified` flag. It is the precondition for a baseline tune and for unlocking writes.
_Avoid_: verified connection, trusted connection

**Baseline tune**:
The immutable copy of the tune read from the ECU before LibreTune's first write to a project: the tune, the raw page bytes, and a per-page CRC manifest, stored in the project and verified on disk. It is what "backed up" means.
_Avoid_: backup (alone), restore point (the baseline is the pre-LibreTune origin; a restore point is any versioned copy)

## Connection

**Blocking factor**:
The largest payload an ECU will accept in one framed serial read or write, reported by the ECU on connect; the definition's `blockingFactor` is only the fallback when the ECU does not answer.
_Avoid_: buffer size, chunk size, page size (a page is the addressable unit; the blocking factor is the frame budget)

## Channels and outputs

**Controller output channel**:
A realtime channel the ECU publishes at a fixed byte offset in its output block. It is the only kind a **Channel selector** or an SD-card **Field selection** can bind; a formula channel is computed by the host and has no offset.
_Avoid_: output channel (alone), raw channel

**Channel selector**:
The dialog control that binds a **Load axis** or **Feedback input (PV)** to a **Controller output channel** by writing the channel's offset and byte size into two tune constants.
_Avoid_: channel picker, channel dropdown

**Load axis**:
The tunable axis of a Generic PWM table or curve, bound to a **Controller output channel** — the table's Y axis and the curve's X axis.
_Avoid_: load channel, Y axis (alone)

**Feedback input (PV)**:
The measured process variable a Generic Closed-Loop controller drives toward its target, bound to a **Controller output channel**.
_Avoid_: PV channel, feedback channel

## Logs

**Drive log**:
A datalog recorded from a running engine over the laptop link — `.ltlog` in LibreTune, `.msl` or `.mlg` in TunerStudio — as distinct from a **Diagnostic capture** and an **SD-card log**.
_Avoid_: datalog as a name for every log source

**Diagnostic capture**:
A short, high-speed recording of an ECU's trigger inputs or output pins — tooth, trigger, composite, sync-error, MAP, MAF or engine — read from a firmware logger buffer and kept for diagnosis. It is not a **Drive log**: its time base is tooth events or crank angle, not the realtime stream.
_Avoid_: diagnostic datalog, high-speed datalog, logger log

**High-speed logger**:
An ECU firmware logger that fills a fixed buffer with trigger, output-pin or MAP/MAF samples, which the host reads and resets; a **Diagnostic capture** is made from it.
_Avoid_: diagnostic logger (for the logger itself), datalog

**SD-card log**:
A binary log written by the ECU to its own SD card (`.MS3` on MS3), retrieved as a file and imported for analysis. It is not a **Drive log**: the ECU writes it without a laptop, at its own interval and field selection.
_Avoid_: SD datalog, on-board log, `.MS3` log

**SD-log import**:
The read-only conversion of an **SD-card log** into a native `.ltlog`, gated on an exact definition match to the file's signature.
_Avoid_: SD download (that is the uncaptured transport), `.MS3` conversion (the file type, not the operation)

**SD logging configuration**:
The tune-side settings that control the ECU's own SD-card logger — mode, trigger, field selection, sample interval, file duration, block size, GPS interleave, and indicator/button pins. It configures the ECU that writes an **SD-card log**, and is distinct from a **Recording profile** (a host-side **Drive log**) and from **SD-log import** (retrieval).
_Avoid_: SD datalog settings, SD config, logger settings

**Field selection**:
The ordered set of output channels an ECU's SD-card logger records, stored as paired offset/length arrays, chosen from the definition's `[Datalog]` entries; a formula entry expands to the fixed-offset output channels it needs.
_Avoid_: log fields, channel list, selected channels

**Recording profile**:
A named selection of log columns, a sample rate and an optional trigger, chosen before recording; a manual recording uses the same profile with its trigger ignored.
_Avoid_: logging profile (TunerStudio's Upgrade-only channel picker), datalog view (a display layout)

**Trigger**:
A boolean rule over realtime channels that starts a drive log when it becomes true; the log ends after the rule has been false for the profile's hold time. One log file per trigger event.
_Avoid_: condition (the INI column gate), threshold

**Pre-roll**:
The seconds of samples kept before a trigger fires and written into the resulting log.
_Avoid_: lookback, lead-in

**Column gate**:
The `[Datalog]` entry condition, resolved when recording starts, that decides whether a declared channel becomes a column in the log. It is neither a trigger nor a per-sample filter.
_Avoid_: datalog condition, field condition

**Fault review**:
The pass over a drive log that finds and locates lost-sync events, CEL faults, resets, AFR excursions, and sensor dropouts, with the rule that fired. It reports evidence; it does not propose tune changes.
_Avoid_: diagnostics, log analysis (as names for this pass)

## AutoTune

**Fuel table**:
A 3-D table whose cells are fuel quantity — a VE table or a per-cylinder fuel trim. AutoTune may change a **fuel table** from measured AFR; it may not change an ignition table, an **AFR target table**, or another role.
_Avoid_: VE table (as a generic name), fuel map

**AFR target table**:
A 3-D table stating the desired AFR or lambda at each operating point. AutoTune reads it but never writes it.
_Avoid_: AFR table (alone), target map

**Live target**:
The ECU's current AFR or lambda target for the operating point, read from a realtime channel rather than looked up in an **AFR target table**. It stays correct when target tables are switched or blended.
_Avoid_: target channel, AFR target value

**Table role**:
The classification of a 3-D table as a **fuel table**, ignition table, **AFR target table**, warm-up enrichment, per-cylinder trim, or other. AutoTune may change only a **fuel table**.
_Avoid_: table type, category

**Fuel-table mode**:
The tune's arrangement of fuel tables — single, switching, blended/combined, or dual table — which decides whether a **fuel table** can be attributed from the wideband.
_Avoid_: table mode (alone)

**Fuel table switching**:
An MS3 mode that selects between fuel table families at runtime (VE1/VE3). Only the active table may be tuned, and only while it is active.
_Avoid_: dual fuel (a separate mode), table blending

## Search

**Command palette**:
The single `Ctrl/Cmd+K` surface that finds **Table**, **Curve**, **Constant**, and **Dialog** entries, **App settings**, help topics, and **Commands**, and opens or runs the selected result.
_Avoid_: global search, quick open, findability

**Search corpus**:
The read-only, definition-scoped index of **Table**, **Curve**, **Constant**, and **Dialog** entries, rebuilt when the loaded definition changes; **App settings**, help topics, and **Commands** are merged in at search time.
_Avoid_: search index, search catalog

**Constant**:
A named value in the loaded ECU definition — scalar, array, or bit field — independent of where a dialog displays it.
_Avoid_: setting, parameter, variable

**Field**:
A control inside a generated INI dialog that displays or edits a **constant**; one **constant** may have several field locations across dialogs.
_Avoid_: setting

**App setting**:
A LibreTune preference outside the tune, owned by the application rather than the ECU definition.
_Avoid_: setting (alone), constant

**Command**:
A named user action exposed by an app or INI menu that the **command palette** can run; contextual table and dialog operations are not commands.
_Avoid_: action, menu item
