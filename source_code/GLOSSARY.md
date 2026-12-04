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
