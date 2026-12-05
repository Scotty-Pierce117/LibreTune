# Composite logger — idle capture 01

Status: **layout verified from the raw buffer**, including the 20-bit time
extension and the Sync / Trigger / SecLevel flag positions. PriLevel was not
exercised; the 10 s timeout was not reached.

## Session

- Date: 2026-12-05 (local)
- ECU: MS3Pro PnP, `MS3 Format 0601.16P`, firmware 1.6.2
- Firmware banner:
  `MS3 1.6.2 release      20251203 11:52GMT (c) JSM/KC *******`
- Vehicle: 2005 Mazda Miata, 36-2 crank wheel (34 crank teeth per revolution)
- Port: COM6 @ 115200
- TunerStudio: 3.3.01, JRE 1.8.0_382, Windows 11
- Logger: **Composite Logger**, steady idle, "Capture to Logfile"
- Capture window: 12:23:36–12:23:44 (11 requests; first response all zeros)
- Decoded log: `decoded/composite-idle-01.csv`
- Raw buffers: `raw/read-01.bin` … `read-11.bin`
- Comm-debug segment: `comm-debug/composite-segment.txt`
- Raw-derived decode: `raw/decoded-from-raw.csv`

## Wire traffic

Request (13 bytes, CRC-framed):

```text
00 07 72 00 F2 00 00 04 00 B0 03 D8 45
      r  CAN=0  table=0xF2  offset=0x0000  length=0x0400
```

Response, as TS logs it:

```text
READ 3 bytes    -> 04 01 00
READ 1028 bytes -> 1024-byte payload + 4-byte trailer
```

The first 1024 bytes are the payload; the 4-byte trailer is opaque (same
unidentified trailer as the Tooth capture). The 3-byte read is kept as
observed and not decoded.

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
| 0 | 3..0 | time high nibble | 4-bit value | 65536 | µs |
| 0 | 4 | Sync | 1-bit flag | — | — |
| 0 | 5 | Trigger | 1-bit flag | — | — |
| 0 | 6 | PriLevel | 1-bit flag | — | — |
| 0 | 7 | SecLevel | 1-bit flag | — | — |
| 1..2 | 15..0 | time low word | **big-endian u16** | 1 | µs |

Time = `(byte0 & 0x0F) << 16 | u16be(bytes1..2)`, a **20-bit microsecond
value** (max 1,048,575 µs ≈ 1.0486 s). The low nibble is not a flag.

The first record of every 1024-byte buffer is the **buffer-boundary marker**:
its time is the interval since the last event of the previous buffer (for
buffer 1, since logging started), which is large enough to need the high
nibble. All 10 markers reconstruct exactly to the CSV's first row of each
341-row block.

## Verification

- 10 data buffers × 341 records = **3,410 records**
- **3,410 / 3,410** 20-bit times match the CSV `ToothTime` exactly
- **3,410 / 3,410** high-nibble flag values match the CSV's
  PriLevel/SecLevel/Trigger/Sync columns
- without the high nibble, exactly 10 rows mismatch — the 10 buffer markers,
  each off by a multiple of 65,536 µs. That is the proof of the 20-bit time.
- decoded duration 8,557.8 ms; median interval 1,873 µs; **~942 rpm** at
  34 crank teeth/rev
- 96 real missing-tooth gaps; 43 intervals of 35 records and 43 of 36
  records. That is 34 crank teeth plus 1–2 cam events per revolution, which
  is why the Composite record spacing is not 34: **the Composite logger is
  event-based, not a fixed-rate tooth sampler.**
- all 96 gap records have SecLevel=0 and Trigger=0; the flags mark other
  events, not the gap.

### Buffer markers

| Buffer | Marker flag | High nibble | Low 16 | Reconstructed µs | CSV µs |
|---|---|---|---|---|---|
| 1 | `0x1a` | 10 | 45194 | 700554 | 700554 |
| 2 | `0x13` | 3 | 50383 | 246991 | 246991 |
| 3 | `0x14` | 4 | 226 | 262370 | 262370 |
| 4 | `0x12` | 2 | 35050 | 166122 | 166122 |
| 5 | `0x13` | 3 | 57215 | 253823 | 253823 |
| 6 | `0x93` | 3 | 54989 | 251597 | 251597 |
| 7 | `0x13` | 3 | 46358 | 242966 | 242966 |
| 8 | `0x13` | 3 | 52731 | 249339 | 249339 |
| 9 | `0x13` | 3 | 53263 | 249871 | 249871 |
| 10 | `0x12` | 2 | 53016 | 184088 | 184088 |

## Flags and observed semantics

- **bit 4 = Sync**: set in all 3,410 records; the CSV `Sync` column is 1 in
  every row. The engine was synced throughout, so **no sync loss was
  captured**.
- **bit 5 = Trigger**: set in 142 records, always as isolated one-record
  events; matches the CSV `Trigger` column in all 3,410 rows.
- **bit 7 = SecLevel**: set in 482 records, in 145 runs of length 2 or 4;
  matches the CSV `SecLevel` column in all 3,410 rows. This is the
  secondary/cam level sampled at event records.
- **bit 6 = PriLevel**: never set; the CSV `PriLevel` column is 0 in every
  row. Its position is inferred as the only remaining high bit and is
  therefore **unverified**. This capture cannot prove it; a capture with a
  primary-input event is needed.
- bits 0–3 are the time high nibble, not flags.

The Composite logger records **events** (crank/cam edges), so a level flag can
appear for one record per edge. The Tooth logger records per-tooth samples, so
the same `Trigger` bit can stay high across consecutive teeth there.

## Fetch policy

- 11 requests over 12:23:36.959 … 12:23:44.704 (**7.75 s**), about 0.83–0.90 s
  apart
- first response all zeros; the next 10 are distinct data buffers
- each buffer has 341 records; the marker interval (~166–262 ms) is the gap
  between buffers, so the read drained/reset the buffer rather than losing
  records
- the user stopped at ~7.75 s, so the 10 s per-read timeout was not exercised
  here. (The later Trigger capture ran ~18 s, confirming the 10 s value is
  per-read, not a capture cap.)

## Verdict

| Item | Result |
|---|---|
| Record length | **3 bytes**, verified |
| Records per buffer | **341**, plus 1 padding byte, verified |
| Time field | 20-bit µs: high nibble in byte 0 bits 0–3, low 16 bits big-endian, verified 3,410/3,410 |
| Buffer marker | first record of each buffer, high nibble nonzero, verified 10/10 |
| Sync flag | bit 4, verified all rows |
| Trigger flag | bit 5, verified all rows |
| SecLevel flag | bit 7, verified all rows |
| PriLevel flag | bit 6 inferred, never exercised — **unverified** |
| Sync-loss semantics | no sync loss captured — **unverified** |
| Fetch | ~0.85 s poll; read drains/resets; 10 s timeout not reached |
