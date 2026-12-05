# Sync-error logger — no-event capture 01

Status: **unverifiable from this capture.** The logger was selected at idle
with no induced fault, the `0xF3` response was entirely zero, and TunerStudio
did not create a CSV because there was no data. No record layout or event
semantics can be derived from this capture.

## Session

- Date: 2026-12-05 (local)
- ECU: MS3Pro PnP, `MS3 Format 0601.16P`, firmware 1.6.2
- Firmware banner:
  `MS3 1.6.2 release      20251203 11:52GMT (c) JSM/KC *******`
- Vehicle: 2005 Mazda Miata, 36-2 crank wheel (34 crank teeth/rev)
- Port: COM6 @ 115200
- TunerStudio: 3.3.01, JRE 1.8.0_382, Windows 11
- Logger: **Sync-error Logger**, steady idle, **no induced sync loss**
- Capture: 2026-12-05 12:57:54, one `0xF3` request/response
- Raw: `raw/read-01.bin` / `raw/read-01.txt`
- Comm-debug segment: `comm-debug/sync-error-noevent-segment.txt`
- Decoded CSV: **none — TS did not create one**

## Wire traffic

Request (13 bytes, CRC-framed):

```text
00 07 72 00 F3 00 00 04 00 8D 63 F1 F5
      r  CAN=0  table=0xF3  offset=0x0000  length=0x0400
```

Response as TS logs it:

```text
READ 3 bytes    -> 04 01 00
READ 1028 bytes -> 1024-byte payload + 4-byte trailer
```

The payload is **1024 zero bytes**. The trailer is `0E 3B 57 ED`, the same
4-byte value produced by the zero buffers of the other loggers; it is a
deterministic function of the payload, but no standard CRC32 variant matched
it, so it remains opaque.

## Why this is a no-event result

- the request is answered, so table `0xF3` exists and the logger is armed
- the 1024-byte payload contains no records, only zero slots
- TS writes no logfile when the decoded buffer is empty (observed directly)
- a zero buffer is indistinguishable from "no sync error has occurred yet"
  and gives no record geometry, flag positions or event semantics

Do **not** infer the shared 3-byte / 341-slot layout for `0xF3` from this
capture. The other loggers' layout is a hypothesis for `0xF3`, not evidence.

## What would verify it

A capture containing at least one sync-loss event, with the raw `0xF3`
responses and the matching decoded CSV. Only induce a sync loss if it is safe
and explicitly agreed; no method is prescribed here.

## Verdict

| Item | Result |
|---|---|
| Table / request | `0xF3`, 1024 bytes at offset 0 — verified |
| Record length / count | **unverifiable** — payload all zero |
| Flags / event semantics | **unverifiable** — no event |
| No-event behaviour | verified: zero payload and **no CSV file** |
