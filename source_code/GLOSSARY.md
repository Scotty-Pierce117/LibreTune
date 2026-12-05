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

## Logs

**Drive log**:
A datalog recorded from a running engine over the laptop link — `.ltlog` in LibreTune, `.msl` or `.mlg` in TunerStudio — as distinct from a diagnostic capture (tooth, trigger, composite) and a log retrieved from the ECU's SD card.
_Avoid_: datalog as a name for every log source

**Fault review**:
The pass over a drive log that finds and locates lost-sync events, CEL faults, resets, AFR excursions, and sensor dropouts, with the rule that fired. It reports evidence; it does not propose tune changes.
_Avoid_: diagnostics, log analysis (as names for this pass)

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
