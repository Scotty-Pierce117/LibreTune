# MS3 native diagnostic-logger fixtures

Raw serial responses and decoded TunerStudio logs for the firmware-native
high-speed loggers on `MS3 Format 0601.16P` (firmware 1.6.2). Issue: #48.

The layouts here are derived from the **raw** `r ... 0xf0`–`0xf3` responses,
never from the decoded CSV alone. A logger with no raw capture stays
unverified.

## Capture conditions

- ECU: MS3Pro PnP, `MS3 Format 0601.16P`, firmware 1.6.2
- Vehicle: 2005 Mazda Miata
- Port: COM6 @ 115200
- Session: read-only; no tune writes, burns or firmware flashing

## Layout

One directory per logger:

```text
tooth/
  raw/          raw response bytes, one file per read (hex or .bin)
  decoded/      TunerStudio decoded log
  comm-debug/   matching TS comm-debug segment
  notes.md      capture conditions and derivation
trigger/
composite/
sync-error/
```

Shared metadata (TS version, firmware signature, serial settings) lives in
`session.md`.
