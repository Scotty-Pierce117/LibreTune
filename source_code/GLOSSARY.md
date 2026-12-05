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
