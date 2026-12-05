# Trigger logger — idle capture 01

Status: **layout verified from the raw buffer**. The buffer is only partially
filled (24–30 of 341 slots), and TS writes the zero tail as `0.0` rows. The
flag byte is `0x00` throughout, so no flag semantics are established here.

## Session

- Date: 2026-12-05 (local)
- ECU: MS3Pro PnP, `MS3 Format 0601.16P`, firmware 1.6.2
- Firmware banner:
  `MS3 1.6.2 release      20251203 11:52GMT (c) JSM/KC *******`
- Vehicle: 2005 Mazda Miata, 36-2 crank wheel (34 crank teeth/rev)
- Port: COM6 @ 115200
- TunerStudio: 3.3.01, JRE 1.8.0_382, Windows 11
- Logger: **Trigger Logger**, steady idle, "Capture to Logfile"
- Capture window: 12:36:21–12:36:39 (19 requests; first response all zeros)
- Decoded log: `decoded/trigger-idle-01.csv`
- Raw buffers: `raw/read-01.bin` … `read-19.bin`
- Comm-debug segment: `comm-debug/trigger-segment.txt`
- Raw-derived decode: `raw/decoded-from-raw.csv`

## Wire traffic

Request (13 bytes, CRC-framed):

```text
00 07 72 00 F1 00 00 04 00 <crc32>
      r  CAN=0  table=0xF1  offset=0x0000  length=0x0400
```

Response:

```text
READ 3 bytes    -> 04 01 00
READ 1028 bytes -> 1024-byte payload + 4-byte trailer
```

The trailer is the same unidentified 4-byte value as the other loggers.

## Record layout (verified)

```text
payload = 1024 bytes
record  = 3 bytes
count   = 341 slots (3 x 341 = 1023 bytes)
padding = 1 byte at payload offset 1023, always 0x00
```

One record:

| Byte | Bits | Field | Encoding | Scale | Unit |
|---|---|---|---|---|---|
| 0 | 3..0 | time high nibble | 4-bit value | 65536 | µs |
| 0 | 4 | Sync | flag | — | — |
| 0 | 5 | Trigger | flag | — | — |
| 0 | 6 | PriLevel | flag | — | — |
| 0 | 7 | SecLevel | flag | — | — |
| 1..2 | 15..0 | time low word | **big-endian u16** | 1 | µs |

Time = `(byte0 & 0x0F) << 16 | u16be(bytes1..2)`. In this capture the flag
byte is `0x00` in every record (so the high nibble is 0), and the time is
simply the 16-bit value.

**The buffer is not full.** Only 24–30 slots per buffer contain a non-zero
time; the rest are zero-filled slots. TS writes every slot, so the CSV contains
24–30 real rows per buffer followed by 315–317 `0.0` rows. The zero rows are
**empty slots, not padding**; the single padding byte is at payload offset
1023.

## Verification

- 18 data buffers × 341 = **6,138 records**
- **6,138 / 6,138** decoded times match the CSV exactly, including the zero
  rows
- non-zero records: **486** (24–30 per buffer), matching the CSV's non-zero
  rows exactly
- median non-zero trigger interval **33,551 µs**
- 29.8 events/s; on a 4-cylinder this is one event per **180° crank**, which
  gives **~894 rpm** at idle — consistent with the recorded idle
- the CSV `Time` column is the cumulative sum; zero rows do not advance it

The event source is not established by the layout. `TriggerTime` is the
interval between trigger events; the capture is consistent with an ignition or
injection trigger every 180° on a 4-cylinder, but the layout does not name it.

## Flags

The flag byte is `0x00` in all 6,138 records, including the zero slots. No
Sync, Trigger, PriLevel or SecLevel bits are set, even though the engine was
synced. The Trigger logger therefore either does not populate the shared status
byte or does not expose those states on this table. **No flag semantics can be
claimed for `0xF1`.**

## Fetch policy and timeout

- 19 requests over 12:36:21.3 … 12:36:39.5 (**18.2 s**), about 1 s apart
- the first response is entirely zeros; the following 18 are data buffers
- each buffer is distinct; the read drains/resets it
- this capture ran **longer than 10 s**, so the logger's `dataReadTimeout =
  10000` is a **per-read timeout, not a capture-duration cap**. No read timed
  out, so the timeout path itself is unexercised.
- the buffer carries only the events since the previous read; it is not a
  fixed 341-event capture, which is why the tail is zero

## Verdict

| Item | Result |
|---|---|
| Record length | **3 bytes**, verified |
| Records per buffer | **341 slots**, 24–30 filled, 1 padding byte, verified |
| Time field | bytes 1–2, big-endian u16; 20-bit extension via byte 0 bits 0–3; verified 6,138/6,138 |
| Zero-fill | **empty slots**, written as `0.0` rows; discard for analysis |
| Flags | byte `0x00` throughout; no flag semantics |
| Fetch | ~1 s poll; read drains/resets; capture ran 18 s, so the 10 s value is per-read |
| Event | ~33.4 ms between events, ~894 rpm at 180°/event; source not established |
