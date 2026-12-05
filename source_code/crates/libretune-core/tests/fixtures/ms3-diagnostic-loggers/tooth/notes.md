# Tooth logger — idle capture 01

Status: **layout verified from the raw buffer**; the flag byte's bit labels are
provisional until the Composite capture confirms them.

## Session

- Date: 2026-12-05 (local)
- ECU: MS3Pro PnP, `MS3 Format 0601.16P`, firmware 1.6.2
- Firmware banner in the log header:
  `MS3 1.6.2 release      20251203 11:52GMT (c) JSM/KC *******`
- Vehicle: 2005 Mazda Miata, 36-1 crank wheel (34 teeth per revolution)
- Port: COM6 @ 115200
- TunerStudio: 3.3.01, JRE 1.8.0_382, Windows 11
- Logger: **Tooth Logger**, steady idle, "Capture to Logfile"
- Decoded log: `decoded/tooth-idle-01.csv` (TS writes a `MARK 000` line
  after each buffer; there are 11 marks, at data rows 341, 682, ... 3751)
- Raw buffers: `raw/read-01.bin` … `read-12.bin`
- Comm-debug segment: `comm-debug/tooth-segment.txt`
- Raw-derived decode: `raw/decoded-from-raw.csv`

## Wire traffic

Request (13 bytes, CRC-framed — **not** the legacy `dataReadCommand` form in
the INI):

```text
00 07 72 00 F0 00 00 04 00 CA C3 8B 25
      r  CAN=0  table=0xF0  offset=0x0000  length=0x0400
```

Response, as TS logs it:

```text
READ 3 bytes    -> 04 01 00
READ 1028 bytes -> 1024-byte payload + 4-byte trailer
```

The first 1024 bytes are the logger payload: decoding them reproduces every
`ToothTime` in the CSV. The 4-byte trailer is **not identified** (zlib CRC32
over the payload did not match), so it is treated as opaque. The 3-byte read is
kept as observed; its fields are not decoded.

## Record layout (verified)

```text
payload = 1024 bytes
record  = 3 bytes
count   = 341 records (3 x 341 = 1023 bytes)
padding = 1 byte at payload offset 1023, always 0x00 in this capture
```

One record:

| Byte | Bits | Field | Encoding | Scale | Unit |
|---|---|---|---|---|---|
| 0 | 7..0 | status/flags | byte | — | — |
| 1..2 | 15..0 | tooth time | **big-endian u16** | 1 | µs |

There is no header or footer inside the payload. A zero-filled buffer means
"nothing logged"; TS discarded the first buffer, which was all zeros. Any
implementation must discard all-zero records/buffers rather than report them
as teeth.

The 16-bit time wraps at 65.535 ms. At idle the largest value is the 5.84 ms
missing-tooth gap, so no wrap occurs; at cranking speeds below roughly 15 rpm
the counter can wrap.

## Verification against the decoded CSV

- 11 data buffers × 341 records = **3,751 records**
- all **3,751 / 3,751** decoded times match the CSV `ToothTime` values
  exactly after scaling ms → µs (`raw/decoded-from-raw.csv` vs
  `decoded/tooth-idle-01.csv`)
- median tooth time 1,892 µs, with 34 teeth/rev → **933 rpm**
- 111 wider gaps (>1.8× median); 100 of 110 consecutive gaps are 34 teeth
  apart, confirming the 36-1 wheel. The irregular early intervals are the
  start of the capture, not a decoder fault.
- the CSV `Time` column is the cumulative sum of `ToothTime` (differences are
  only the CSV's ms rounding)

## Status/flags byte

Observed values only: `0x30` (1,435 records) and `0x10` (2,316 records).

- bit 4 (`0x10`) is set in **every** record of this capture
- bit 5 (`0x20`) toggles; bits 0–3 and 6–7 are zero
- the `0x30` run always ends at a missing-tooth gap (the gap record itself is
  `0x30`), and its length alternates 11 / 15 teeth
- the `0x10` runs are 19 / 23 teeth; the four-run pattern
  `0x30×11, 0x10×19, 0x30×15, 0x10×23` repeats every **68 teeth** — two crank
  revolutions, i.e. one four-stroke cycle

**Provisional reading:** bit 4 is a sync/full-sync marker and bit 5 is the
cam/secondary input level, high in a window ending at the missing tooth.
This is consistent with the 68-tooth period but is **not proven**. The
Composite capture must confirm the bit assignment before these names are used
in code. No tooth-number field is present in this record.

## Fetch policy and reset behaviour

- 12 requests over 1:54.753 … 2:05.716 (**10.96 s**), one every ~0.96–1.10 s
- the first response is entirely zeros; the next 11 contain data
- each data buffer holds 341 records, about 0.645 s of teeth at this idle
- the 11 buffers are distinct and continuous once concatenated; no duplicate
  or overlapping records
- this is consistent with the firmware filling the 341-record buffer and
  stopping, then the read draining/resetting it. A read that did not reset
  would have returned the same or overlapping records.
- the capture ended after ~11 s, consistent with the logger's 10 s
  `dataReadTimeout` and a one-second poll.

## Verdict

| Item | Result |
|---|---|
| Record length | **3 bytes**, verified |
| Records per buffer | **341**, plus 1 padding byte, verified |
| Header/footer | none in payload; 3-byte status and 4-byte opaque trailer on the wire |
| Time field | bytes 1–2, big-endian u16, **µs**, verified against 3,751 CSV rows |
| Flag positions | bit 4 always; bit 5 periodic; semantics **provisional** |
| Zero-fill | present (first buffer); discard |
| Fetch | ~1 s poll; 10 s timeout; read drains/resets buffer |
