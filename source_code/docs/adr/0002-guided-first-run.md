# Guided first-run: exact definition, proven read, immutable baseline

A new MS3 user with no project must reach a verified connection and a backed-up tune without knowing what an INI is, which port to pick, or what a page CRC proves. We decided the zero-project launch opens one **guided setup** — reworked from `ConnectEcuWizard` and replacing the informational onboarding on a true first run. It scans serial ports for a signature, resolves the definition by **exact signature** (project → app-data library → bundled 1.6.2 → explicit file import), reads every declared page and matches each one against the ECU-side CRC, then creates the project and writes an immutable **baseline tune** (tune, raw pages, CRC manifest) before any write unlocks. A near or unknown signature stops the happy path: the user may visit read-only, never write. MS3 is the only platform with a bundled definition in v1; the mechanism is signature-generic and leaves the Speeduino/rusEFI online paths unchanged.

## Considered Options

- **Auto-download MS3 definitions online.** Rejected: the existing online sources are Speeduino, rusEFI, epicEFI, and FOME only. No MS3 host exists to query, so a "search" would be theatre and a failed one would look like a bug.
- **A partial signature match unlocks writes.** Rejected: the page map is firmware-specific, so a wrong definition makes both the read and the baseline untrustworthy. A partial match may open a read-only visit, never a writable project.
- **A zero-change write test as proof.** Rejected: it writes RAM on a car that may be running. A full read plus per-page ECU CRC proves the link without touching the ECU.
- **Backup as the in-memory read.** Rejected: reading all pages is not a backup until it is on disk and read back; the destination names a backed-up tune.
- **Backup as `.msq` alone.** Rejected: a `.msq` is a decoded tune. Keeping the raw page bytes and their CRCs lets a restore be proven byte-identical for roughly 21 KB.
- **Remember or guess the port.** Rejected: a true first run has no history, and a second responder must send the user to the picker rather than pick one.
- **Leave the gate to the first write.** Rejected: the map's hard constraint is read-only until proven; gating at the first write is too late.

## Consequences

- `ConnectEcuWizard` becomes the shell of the guided flow; the seven-step `OnboardingDialog` is suppressed on a true first run and moves behind Help.
- The bundled `MS3 Format 0601.16P` definition becomes a shipped resource. It is a prerequisite of this decision, not current state.
- A persisted per-project baseline record is required: verified flag, per-page CRCs, raw-dump path. Projects without one show a persistent "not yet verified" banner and run the gate on connect.
- Every ECU write path — table, constant, curve, table-internal, AutoTune send, whole-tune write, and burn — must consult one read-only gate. Today only table writes verify their read-back and no gate exists.
- The mismatch dialog's "Save Current ECU Tune First" is replaced by the baseline path; its current arguments never reach `save_tune`.
- Acceptance is the ten scenarios recorded in [issue #39](https://github.com/Scotty-Pierce117/LibreTune/issues/39). No UI prototype is required for the spec.
