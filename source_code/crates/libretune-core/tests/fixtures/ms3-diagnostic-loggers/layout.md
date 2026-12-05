# Shared native-logger record layout (MS3 1.6.2)

Derived from the raw `0xF0` (Tooth), `0xF1` (Trigger) and `0xF2` (Composite)
captures on 2026-12-05. Sync-error (`0xF3`) is still to be captured; do not
assume it shares this layout until its fixture says so.

| Table | Logger | Fixture | Layout |
|---|---|---|---|
| `0xF0` | Tooth | `tooth/` | verified |
| `0xF1` | Trigger | `trigger/` | verified; flag byte `0x00`; buffer partially filled |
| `0xF2` | Composite | `composite/` | verified |
| `0xF3` | Sync-error | `sync-error/` | **unverified**: no-event capture only (all-zero payload, no CSV) |

## Buffer

```text
payload   = 1024 bytes
record    = 3 bytes
count     = 341 records (3 x 341 = 1023 bytes)
padding   = 1 byte at payload offset 1023, 0x00
```

No header or footer inside the payload. A zero-filled payload means "nothing
logged" and must be discarded. The first read after Start is zero-filled.

## Record

| Byte | Bits | Field | Encoding | Scale | Unit |
|---|---|---|---|---|---|
| 0 | 3..0 | time high nibble | 4-bit value | 65536 | µs |
| 0 | 4 | Sync | flag | — | — |
| 0 | 5 | Trigger | flag | — | — |
| 0 | 6 | PriLevel | flag | — | — |
| 0 | 7 | SecLevel | flag | — | — |
| 1..2 | 15..0 | time low word | **big-endian u16** | 1 | µs |

```text
time_us = ((byte0 & 0x0F) << 16) | u16be(bytes[1..3])
```

The time is a **20-bit microsecond value**, maximum 1,048,575 µs (~1.0486 s).
Bits 0–3 are not flags; they are the high nibble of the time. The low nibble is
zero on ordinary tooth records because a tooth interval is far below 65.536 ms.

## Buffer-boundary marker

In the Composite stream the first record of every buffer carries the interval
since the last event of the previous buffer (buffer 1: since logging started).
That interval can exceed 65.535 ms (the poll gap), so the high nibble is
nonzero and the record is the anchor for the buffer's 20-bit time. All ten
Composite markers reconstruct exactly to the CSV's first row of each 341-row
block.

The Tooth capture's low nibble was zero in every record, so its decoded times
are just the 16-bit value; the Composite capture is what proves the high-nibble
rule.

## Flags

| Bit | Name | Evidence |
|---|---|---|
| 4 | Sync | set in every Tooth and Composite row; matches the CSV `Sync` column in all 3,410 Composite rows |
| 5 | Trigger | matches the CSV `Trigger` column in all 3,410 Composite rows; in Tooth it is high for the 11/15-tooth window ending at each gap, so it is a level sampled per tooth |
| 6 | PriLevel | **unverified**: never set in either capture; the CSV `PriLevel` column is 0 in all rows. Position inferred as the remaining high bit. |
| 7 | SecLevel | matches the CSV `SecLevel` column in all 3,410 Composite rows; runs of 2 or 4 records. Never set in the Tooth capture. |

The Composite logger is **event-based**: it records crank and cam edges, not a
fixed-rate tooth sample. That is why its missing-tooth gaps are 35/36 records
apart (34 crank teeth plus 1–2 cam events), while the Tooth logger's are 34.
A level flag can therefore appear for a single event record in Composite and
across several consecutive teeth in Tooth.

## Fetch policy

- poll interval observed: ~1 s (Tooth) and ~0.83–0.90 s (Composite)
- each read returns a full 341-record buffer
- the first read after Start is all zeros
- consecutive data buffers are distinct and continuous; the read drains/resets
  the buffer rather than returning it again
- captures are not capped at 10 s: Trigger ran ~18 s. `dataReadTimeout =
  10000` is the **per-read timeout**, and no read timed out in any capture.
- zero-filled payloads must be discarded

## Wire framing (observed, not fully decoded)

Request (13 bytes, CRC-framed):

```text
00 07 72 <can> <table> 00 00 04 00 <crc32>
```

Response as TS logs it:

```text
READ 3 bytes    -> 04 01 00
READ 1028 bytes -> 1024-byte payload + 4-byte trailer
```

The first 1024 bytes of the 1028 are the payload (proven by decoding all
records). The 4-byte trailer is **opaque**: zlib CRC32 over the payload did not
match it, so its algorithm is not established. The 3-byte read is kept as
observed and not decoded.

## Open / unverified

- `PriLevel` (bit 6): no positive record in either capture.
- Sync-loss semantics: no sync loss was induced; Sync was 1 throughout.
- The 4-byte trailer and the 3-byte status read.
- Trigger flag semantics: `0xF1` returned flag byte `0x00` throughout.
- Sync-error (`0xF3`) layout: the only capture so far is a no-event (all-zero
  payload) capture; do not assume the shared layout.
- The 4-byte trailer: deterministic (zero payload → `0E 3B 57 ED`) but no
  standard CRC32 variant matched; treated as opaque.
