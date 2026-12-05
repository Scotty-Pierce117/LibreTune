# Session — MS3 native diagnostic loggers, 2026-12-05

Read-only session: no tune writes, burns or firmware flashing.

## Hardware and software

| Item | Value |
|---|---|
| ECU | MS3Pro PnP, `MS3 Format 0601.16P`, firmware 1.6.2 |
| Firmware banner | `MS3 1.6.2 release      20251203 11:52GMT (c) JSM/KC *******` |
| Vehicle | 2005 Mazda Miata, 36-2 crank wheel (34 crank teeth/rev) |
| Port | COM6 @ 115200 |
| TunerStudio | 3.3.01 (JRE 1.8.0_382, Windows 11) |
| TS install | `C:\Program Files (x86)\EFIAnalytics\TunerStudioMS` |
| TS project | `C:\Users\SPTuner\Documents\TunerStudioProjects\SPTuner_RevB` |
| Comm-debug log | `C:\Users\SPTuner\Documents\TunerStudioProjects\TunerStudioAppDebug.txt` (2,659,904 bytes at close) |

Only one program held COM6 at a time: LibreTune was closed while TunerStudio
captured.

## Captures

| Logger | Table | Capture window | Reads | Records | Raw | Decoded | Verdict |
|---|---|---|---|---|---|---|---|
| Tooth | `0xF0` | 11:41:11–11:41:22 | 12 (1 zero + 11 data) | 3,751 | `tooth/raw/` | `tooth/decoded/tooth-idle-01.csv` | layout verified; bit 4 Sync, bit 5 Trigger |
| Composite | `0xF2` | 12:23:36–12:23:44 | 11 (1 zero + 10 data) | 3,410 | `composite/raw/` | `composite/decoded/composite-idle-01.csv` | layout verified; 20-bit time; Sync/Trigger/SecLevel positions verified; PriLevel unexercised |
| Trigger | `0xF1` | 12:36:21–12:36:39 | 19 (1 zero + 18 data) | 6,138 slots / 486 events | `trigger/raw/` | `trigger/decoded/trigger-idle-01.csv` | layout verified; flag byte `0x00`; zero tail written as `0.0` |
| Sync-error | `0xF3` | 12:57:54 | 1 | 0 (payload all zero) | `sync-error/raw/` | none — TS writes no CSV for empty data | **no-event capture; layout unverifiable** |

The 0x1A reads at 11:43:25 and 11:43:33 are kept separately under
`other/table-1a-2026-12-05/`; they are not part of the Tooth capture.

## Read-only note

TunerStudio itself saved `CurrentTune.msq` at 11:41:12 and again on close at
11:51:33 (normal TS autosave). No write, burn or flash was issued by
LibreTune or the capture tooling.

The Composite capture confirmed the shared status byte: bit 4 Sync, bit 5
Trigger, bit 6 PriLevel (never set), bit 7 SecLevel. Bits 0–3 are the high
nibble of a 20-bit microsecond time; the first record of each Composite
buffer is a boundary marker that uses it.

The `dataReadTimeout = 10000` is a per-read timeout, not a capture cap:
the Trigger capture ran ~18 s without a timeout.

## Next capture

Sync-error (`0xF3`) needs a capture containing an actual sync-loss event to
verify its layout. The 2026-12-05 12:57:54 attempt is a documented no-event
capture: the `0xF3` payload was all zero and TS wrote no CSV. Induce a sync
loss only if it is safe and explicitly agreed; otherwise #48 closes with this
logger recorded as unverifiable.
