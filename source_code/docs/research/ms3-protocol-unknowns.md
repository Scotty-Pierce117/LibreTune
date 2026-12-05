# MS3 protocol — remaining unknowns

**Status:** research note for issue #36 (wayfinder map #32). Date: 2026-12-04.
**Scope:** MS3Pro on `COM6` @ 115200, firmware `MS3 Format 0601.16P`,
LibreTune project `SPTuner_RevB` (21 pages × 1024 bytes, `ochBlockSize = 512`,
`messageEnvelopeFormat = msEnvelope_1.0`).

**Bottom line:** the existing TunerStudio debug log does *not* just summarise
the session — the segment from **12/1/26 7:46:56 PM to 8:11 PM** is a raw
`SENT`/`READ` capture. It answers `f` completely (version 2, table blocking
2048, write blocking 2048), confirms burn framing/ack and the post-burn `k`
check, and shows that TunerStudio writes a **single byte** inside `veTable1`
for a cell edit rather than the whole 512-byte table. It contains **no**
`retrieveConfigError` read, **no** SD-card traffic, and **no** CAN id other
than 0.

## Summary

| # | Unknown | Verdict | Settled by |
|---|---|---|---|
| 1 | `f` command (serial version + blocking factors) | **Answered by the log.** Request/response layout and values are known: version `2`, table BF `2048`, write BF `2048`. What remains is implementing it in LibreTune and proving a 512-byte single-frame write on hardware. | TS log 31948–31957, 65714–65723 |
| 2 | `retrieveConfigError` after a burn | **Open.** The command is declared and parsed but never sent. The log has no `retrieveConfigError` read and no `0x03` response flag, so neither the 255-byte text buffer nor the config-error realtime path has been captured. | INI line 440; TS log has no matching frame |
| 3 | SD-log download | **Open.** The wire protocol is fully documented in the Megasquirt serial protocol §8 (table `0x11`), but the log contains no SD-card session. TunerStudio's exact sequence, compressed-vs-sector choice, and timing are uncaptured. | Serial protocol §8; TS log has no `0x11` command |
| 4 | CAN polling | **Partly answered.** The MS3 firmware does the polling; the host reads the results from `outpc`. The log confirms local CAN id 0 only. Host-side CAN *passthrough* to a remote device is not exercised and is the only open part. | INI 5016; TS log 31957; serial protocol §4.1.1 |
| 5 | Single-cell write chunking | **Mostly answered.** TunerStudio wrote **1 byte** at `0x0C:003B`, inside `veTable1`, then burned page 7. It did not write the table or a fixed 64–82-byte chunk. Whether it sends 2 bytes when both bytes of a U16 cell change, and how it coalesces multiple cells, is still uncaptured. | TS log 38979–39005, 40849–40851, 41153–41165 |

---

## 1. `f` command — serial version and blocking factors

| Field | Finding |
|---|---|
| **What it is** | A framed, read-only command that returns, for the selected CAN id: serial protocol version, table blocking factor, and write blocking factor. `F` (uppercase, unframed) is the legacy ASCII version probe. |
| **Current evidence** | The INI comments say TunerStudio "could use the `F` command" for the envelope and "the `f` command" for blocking factors (`definition.ini:443,445`). The active `#if CAN_COMMANDS` branch declares `blockingFactor = 256` (`definition.ini:447`); LibreTune parses that value, not the ECU's. The separate `[ReferenceTables] tableBlockingFactor` is also 256 and is parsed but not used for runtime chunking (`ini/types.rs:1136-1137`). The probe currently prints `blocking=256` and never sends `f` (`examples/ms3_probe.rs:127-132, 159-197`). |
| **What the log shows** | On connect, TS sends bare `F` and gets ASCII `002`; then sends framed `f 00` and gets a 6-byte payload `00 02 08 00 08 00` — flag `0x00`, version `0x02`, table BF `0x0800` = 2048, write BF `0x0800` = 2048. It immediately logs `Local on CAN ID:0, blockingFactor: 2048, tableBlockingFactor: 2048`. The same exchange repeats on the next connect. |
| **What still needs a live capture** | 1. Add an `f` query to `ms3_probe`/`Connection` and run it on `COM6`; confirm the ECU still returns `2 / 2048 / 2048` to LibreTune's framing. 2. With the tune unchanged, send one **512-byte** write in a single frame and read it back, to prove a frame near the reported limit is safe before using 2040-byte chunks. 3. Send one 1024-byte page read in a single frame (TS does this) and compare with LibreTune's current 4 × 256 reads. 4. Decide the `table` vs `write` mapping: use `min(table, write)` for every chunk until a target with different values is captured. |
| **Risk if wrong** | **Ignoring `f` is safe but slow:** LibreTune reads each 1024-byte page as four 256-byte reads and writes each 512-byte table as 248+248+16, while TS reads 1024 in one frame and wrote one byte for the cell edit. **Trusting a wrong factor is unsafe:** an oversized write frame overruns the ECU's serial RX buffer, its tail is dropped, and the following bytes are consumed as table data — the same failure mode already seen on Speeduino when a 263-byte frame went out unchunked (`connection.rs:2159-2170`). A remote CAN target may report 256 even when the local ECU reports 2048. |

### Exact frames

TS log, `12/1/26 7:46:56 PM` (lines 31948–31957):

```text
SENT 8 bytes
00 02 66 00 72 7E DE DE
│     │  │  └─ CRC32("66 00") = 0x727edede
│     │  └──── CAN id 0
│     └─────── 'f'
└───────────── payload size = 2

READ 3 bytes  -> 00 06 00
READ 9 bytes  -> 02 08 00 08 00 C6 6F 50 24
combined response:
00 06 00 02 08 00 08 00 C6 6F 50 24
│     │  │  │     │     └─ CRC32(payload) = 0xc66f5024
│     │  │  │     └─────── write blocking factor = 0x0800 = 2048
│     │  │  └───────────── table blocking factor = 0x0800 = 2048
│     │  └──────────────── serial version = 0x02
│     └─────────────────── flag 0x00 = OK
└───────────────────────── payload size = 6
```

The log split the response across two `READ` calls (3 + 9 bytes); the
combined frame is unambiguous. CRC32 values were re-computed with zlib to
confirm the field boundaries.

Legacy `F` probe, same connect (lines 31933–31937):

```text
SENT 1 byte   -> 46                    ('F')
READ 3 bytes  -> 30 30 32              ("002")
```

Immediately after `f`, TS logs (line 31957):

```text
Local on CAN ID:0, blockingFactor: 2048, tableBlockingFactor: 2048
```

The same `f` exchange appears again at lines 65714–65723, so it is part of
every connect, not a one-off. Because the INI's active branch declares 256 but
TunerStudio logs 2048 on every connect (including the summary-only sessions at
line 313), the 2048 value must come from the ECU's `f` response, not the INI.

### Note on the bring-up report

`ms3-bringup-report.md:7-9` says the INI has `blockingFactor = 2048` and
"writes chunk at 248 data bytes". Those two statements describe different
values. The INI's live `#if CAN_COMMANDS` branch is **256**; LibreTune parses
256 and therefore writes 248 data bytes. The ECU's `f` response is **2048**;
that is what TunerStudio logs and uses. The report's 2048 is the ECU-reported
value, not the parsed INI value. This note records the distinction; the
report itself is not edited here.

---

## 2. `retrieveConfigError` after a burn

| Field | Finding |
|---|---|
| **What it is** | The INI-declared command to read the ECU's configuration-error text after the `status1` "Config Error" bit is set. It is a normal framed read, not a special command byte. |
| **Current evidence** | The INI declares `retrieveConfigError = "r$tsCanId\x07\x04\x00\x00\xff"` (`definition.ini:440`). After `$tsCanId` substitution that is `r 00 07 04 00 00 FF`: table `0x07` (`outpc`/`datax`), offset `0x0400`, length `0x00FF` (255 bytes). The "Config Error" indicator is `status1 & 4` (`definition.ini:14075`), and `status1` is a U08 at `outpc` offset 78 (`definition.ini:14459`). `ProtocolSettings::retrieve_config_error` is parsed (`ini/types.rs:1099-1100`, `ini/parser.rs:1119`) but no code sends it. The protocol's `0x03` response code does carry a user message, and LibreTune already surfaces that text when it sees `0x03` (`connection.rs:90-111`; test at `connection.rs:3494-3504`). |
| **What the log shows** | Nothing for this path. There is no `r 00 07 04 00 00 FF` frame anywhere in the log, and a scan of every `READ 3 bytes` response header in the raw capture found no `0x03` flag. After a burn TS sends `b` → ack `0x04` → `k` (page CRC) → `g` (scattered `outpc`); it does **not** read the config-error string. The first data byte of a `g` response is a rolling sequence number (1–87 in this capture), not `status1`, so the log cannot prove whether the config-error bit was ever set — only that TS never fetched the text. |
| **What still needs a live capture** | On the bench, engine off: 1. Induce a known configuration error (the INI's own help says WUE below 100% with `wue_lpg` off raises one — `definition.ini:4385`), or another documented invalid setting. 2. Capture `status1` bit 2 and whether the realtime response is a normal `0x02` frame or a `0x03` frame with text. 3. Send `r 00 07 04 00 00 FF` and record the 255-byte payload: ASCII vs NUL-padded, terminator, and whether the ECU rejects the offset with `0x84`. 4. Burn the invalid page and confirm whether the error persists across the burn and a power cycle. 5. Clear the setting and confirm the bit clears. 6. Capture a refused write/burn to see whether the refusal itself is `0x03` with text or only `0x80+`. |
| **Risk if wrong** | A real configuration error can go unreported: the app can say "burn ok" (`0x04`) while the ECU is in a config-error state. If LibreTune's realtime stream receives `0x03`, `strip_status_byte` turns it into an error, and the current stream retries forever (`realtime_stream.rs:1095`); the user may see a dead/stale stream instead of the actual cause. Reading 255 bytes is read-only and safe; the risk is UX and missed diagnostics, not direct engine damage. |

### The declared read, decoded

```text
INI:  retrieveConfigError = "r$tsCanId\x07\x04\x00\x00\xff"
Wire: 72 00 07 04 00 00 FF
      │  │  │  │     └─ count = 0x00FF = 255 bytes
      │  │  │  └─────── offset = 0x0400
      │  │  └────────── table 7 = outpc / datax
      │  └───────────── CAN id 0
      └──────────────── 'r'
```

The normal `r` response would be `flag 0x02 || 255 bytes`, but that is an
inference from the protocol, not a capture. The live test above must confirm
it.

### Why "after a burn" is not the real trigger

A burn ack (`0x04`) says only that flash committed. Configuration validity is
a separate firmware state exposed through `status1 & 4` (and, on some paths,
through `0x03`). A burn can persist an invalid setting, but the error bit can
appear as soon as the invalid value is written to RAM. Capture the state after
the write *and* after the burn so the two are not conflated.

---

## 3. SD-log download

| Field | Finding |
|---|---|
| **What it is** | Reading the MS3's internal SD-card datalogs over the serial link using the special table `0x11` commands. This is separate from laptop datalogging to `.mlg`. |
| **Current evidence** | The INI exposes the SD logging settings (`definition.ini:1016`, `4752-4768`, `3985`) but declares no protocol commands for download. The wire protocol is fully specified in the **Megasquirt serial protocol, §8 "SDcard serial protocol (MS3)"**: table `0x11`; `w ... 0x11 0x0000 0x0001 XX` control (00 reset, 01 reset+wait, 02 stop logging, 03 start logging, 04 put status in buffer, 05 re-init); `r ... 0x11 0x0000 XXXX` fetch buffer; status read (`w ... 0x04`, then `r ... 0x0010`, 16 bytes); directory chunk (`w ... 0x0001 0x0002 chunk`, then `r ... 0x0202`, 514 bytes); sector read (`w ... 0x0002 0x0004 U32 sector`, then `r ... 0x0204`, 512 + 4 bytes); compressed file read (`w ... 0x0005 0x0008 U32 sector U32 sector-count`, then repeated `r ... block 0x0800`, 2048 bytes). The same section also defines destructive commands: write sector (`0x0003`) and erase file (`0x0006`) — a read/download path must never send those. The MS3Pro manual chapter 8 (pages 262–264) describes only the TunerStudio UI ("Browse / Import SD Card", download arrow, delete), not the wire sequence. |
| **What the log shows** | No SD session at all. There is no `w 00 11 ...` or `r 00 11 ...` frame; searching the raw capture for table `0x11` in a command position returns nothing. The log's datalogging is the laptop `.mlg` path (`Started Data Log to file: ...DataLogs\2026-05-29_09.51.50.mlg`), not SD. |
| **What still needs a live capture** | On the bench, with a **sacrificial** SD card containing at least one log: 1. Start TunerStudio's "Browse / Import SD Card" and capture the whole exchange while the file list loads. 2. Download one log and record whether TS uses the compressed-file path (`0x0005` + repeated `0x0800` reads) or sector reads (`0x0002`/`0x0204`). 3. Record status polling, busy-bit waits, timeouts/retries, and whether logging must be stopped first. 4. Record file naming and directory-chunk iteration. 5. Verify every command sent is read-only; mark `0x0003`/`0x0006` as forbidden in any implementation. |
| **Risk if wrong** | Wrong table/offset can hang the ECU or return garbage; the SD protocol contains genuinely destructive commands (write sector, erase file), so a mistaken opcode can erase logs or corrupt the card. The manual also warns not to insert/remove the card while powered. Implement read-only and capture TS first; do not guess. |

### Minimum command set to verify

```text
Status:          w 00 11 0000 0001 04   ->  r 00 11 0000 0010   (16 bytes)
Directory:       w 00 11 0001 0002 <chunk> ->  r 00 11 0000 0202 (514 bytes)
Sector read:     w 00 11 0002 0004 <u32 sector> -> r 00 11 0000 0204 (516 bytes)
Compressed read: w 00 11 0005 0008 <u32 sector> <u32 count>
                 r 00 11 <block> 0800    (2048 bytes, repeated)
```

The exact framing/CRC follows the normal `w`/`r` envelope; the table is
`0x11`, not an INI page. The compressed read returns 2048 bytes, exactly the
`f`-reported blocking factor, so capture the actual response frame size
(whether the flag/CRC are inside that budget) before assuming it fits.

---

## 4. CAN polling

| Field | Finding |
|---|---|
| **What it is** | Two different things share the name. **ECU-side CAN polling** is the MS3 firmware fetching data from expansion boards and placing it in `outpc` (e.g. `CANADCxx`). **Host-side CAN passthrough** is TunerStudio addressing a remote CAN device through the MS3, using the CAN id byte in every read/write/burn payload. |
| **Current evidence** | The INI's own help says `can_enable_on` is the "Master enable/disable for all CAN polling and broadcasting" and that turning it off "still allows CAN-passthrough for tuning" (`definition.ini:5016`). The TunerStudio MS Lite Reference §17.1/§17.1.3 describes the same split: the MS3 polls expansion boards and stores results in `CANADCxx`; "CAN pass-through" is TunerStudio talking to an expansion board through the MS3. The serial protocol (§4.1.1, §5.4) makes the CAN id part of every payload and lets `f` query the selected CAN id. In LibreTune, `$tsCanId` is substituted at INI parse time to the default 0 (`ini/parser.rs:1492-1493, 2033-2037`), and the `can_id` fields on the params structs are not used when building commands (`connection.rs:1738-1784`; `commands.rs:17,41,61`). All page identifiers in this project are `00 xx`. |
| **What the log shows** | `Local on CAN ID:0, blockingFactor: 2048, tableBlockingFactor: 2048` (line 31957; repeated on every connect). Every captured `f`, `r`, `w`, `b`, and `k` frame carries CAN id `00`; `g` is a bare TS-specific command. There is no target/CAN-device line, no nonzero `f`, and no remote page traffic. A scan of the 51 framed `f`/`r`/`w`/`b`/`k` commands in the raw section found no CAN id other than 0. Apart from the connect-time `Local on CAN ID` line and the `canPcVariables.ini` loads, the other CAN mentions are dialog changes (`mycan_id changed and requires a PowerCycle`), not traffic. |
| **What still needs a live capture** | Only if expansion-board support is planned: 1. Connect a known board (TinyIOx, IO-x, etc.) and configure MS3 CAN polling. 2. Capture TS's connect with a CAN device added to the project: `f` per CAN id, remote page reads, and whether TS starts any polling itself. 3. Confirm the polled values appear in local `outpc` without a host command. 4. Record the remote device's `f` blocking factors (it may report 256, not 2048). |
| **Risk if wrong** | Host-side writes addressed to the wrong CAN id can modify another device's table — potentially engine-affecting, and the most serious risk in this list. Using the local 2048 factor for a remote 256-byte device can overrun its buffer. For the current single-ECU, local-only use, none of this applies: the app reads `outpc` and the MS3 does the polling. Do not implement remote writes without a capture. |

### What is already settled

- The host does **not** have to poll expansion boards to see their data in the
  MS3's `outpc`; the MS3 firmware does the polling when `can_enable_on` is on.
- CAN passthrough is just normal serial commands whose payload's CAN-id byte
  is nonzero. The `f` command is per-CAN-id for exactly this reason.
- This project and this log are local-only (`CAN ID:0`); no remote device was
  present.

---

## 5. Single-cell write chunking

| Field | Finding |
|---|---|
| **What it is** | How TunerStudio writes a single table-cell edit: one cell, a changed range, or the whole table; and what maximum chunk size it uses. |
| **Current evidence** | LibreTune's `update_table_data` rebuilds the **entire** constant and calls `write_memory_verified` (`commands/table_update.rs:53-97`). For `veTable1` that is 512 bytes. With the parsed `blockingFactor = 256`, `effective_write_chunk` is 248 (`connection.rs:1896-1916`), so the write goes out as 248 + 248 + 16 — exactly the bring-up report's zero-change write. This is safe and read-back verified, but it is much more traffic than TunerStudio uses. |
| **What the log shows** | A `Write Chunk, Page: 7` instruction produces a **1-byte** `w` at table `0x0C`, offset `0x003B`, value `0xB2` (line 39005). The same offset is written again with `0xA8` (line 40851). Table `0x0C` is internal page 6 = TS page 7; `veTable1` is a 16×16 U16 array at offset 0, 512 bytes (`definition.ini:2517-2519`). Offset `0x3B` (59) is the **low byte of cell 29** (bytes 58–59). The high byte at offset 58 was not written. After the second write, TS burns page 7 (`b 00 0C`), gets ack `0x04`, then reads the page CRC `69 45 D2 6A` — the same page-6 baseline CRC recorded in the bring-up report. The raw section contains only five `w` frames: 82 bytes to page `0x1A`, 64 bytes to page `0x10` (twice), and the two 1-byte `0x0C:003B` writes. The 82-byte write goes to a RAM-only page (page 16; its `burnCommand` is `""`) and the 64-byte writes go to page `0x10` (`buf2`, special use). None is a full-table write. |
| **What still needs a live capture** | 1. Edit one VE cell by a large enough step that **both** bytes of the U16 change; record whether TS sends one 2-byte `w`, two 1-byte `w`s, or a larger range. 2. Paste/scale several adjacent cells in one operation; record whether TS coalesces them and what the maximum range is. 3. Burn, read back, power-cycle, and re-read. 4. Compare the resulting frames with a LibreTune single-cell write before narrowing `update_table_data`. |
| **Risk if wrong** | Writing only one byte when both changed leaves a stale high byte and a wrong cell value. Coalescing the wrong range can overwrite adjacent cells. An unaligned or too-small write may be accepted but assemble into a different value. The current full-table write plus read-back is the safe option; narrowing is a performance optimization, not a correctness requirement. |

### The VE-table write, decoded

```text
TS log line 39004-39005, 12/1/26 7:47:22 PM:
00 08 77 00 0C 00 3B 00 01 B2 AF 2B 1B DA
│     │  │  │  │     │     │  └─ CRC32(payload) = 0xaf2b1bda
│     │  │  │  │     │     └──── 1 data byte
│     │  │  │  │     └────────── offset 0x003B (59)
│     │  │  │  └──────────────── table 0x0C (internal page 6 = TS page 7)
│     │  │  └─────────────────── CAN id 0
│     │  └────────────────────── 'w'
│     └───────────────────────── payload size = 8
└─────────────────────────────── payload size field = 8
```

`0x0C` page layout (`definition.ini:2517-2519`):

```text
page 7 ; 12
  veTable1 = array, U16, 000, [16x16]  ; 512 bytes, offsets 0..511
  veTable2 = array, U16, 512, [16x16]  ; 512 bytes, offsets 512..1023
```

Offset `0x003B` is inside `veTable1`. Cell 29 spans bytes 58–59; the write
touched byte 59 only.

The burn that follows, with the page CRC check (lines 41153–41165):

```text
b 00 0C                 -> 00 01 04          (burn ok)
k 00 0C 00 00 00 04     -> ... 69 45 D2 6A   (CRC matches local)
```

The `k` CRC is the same `6945d26a` the bring-up report records for page 6.

---

## Exact log lines relied on

The raw capture begins around line 31933 and continues through line 65730+
(two connects on 12/1/26). The surrounding file is mostly TunerStudio summary
logging and realtime CRC summaries; the blocks below are the raw frames.

| Log line(s) | What it proves |
|---|---|
| 31933–31937 | `F` (bare, legacy) → ASCII `002`. |
| 31948–31957 | `f 00` → `00 02 08 00 08 00`; TS logs local CAN id 0, blocking 2048/2048. |
| 31984–32002 | `k` page 0 CRC, then `r 00 04 0000 0400` — a **1024-byte page read in one frame**. |
| 33196–33202 | 82-byte `w` to page `0x1A` (RAM-only page 16), not a tuning table. |
| 33961–33967 | 64-byte `w` to page `0x10` (`buf2`), not a tuning table. |
| 35493–35500 | `b 00 0C` → `00 01 04`; burn time 64 ms; immediately followed by `k` page 7. |
| 38979–39005 | `Write Chunk, Page: 7` → 1-byte `w` at `0x0C:003B` value `B2`; burn page 10 first. |
| 40849–40851 | Second 1-byte `w` at `0x0C:003B` value `A8`. |
| 41153–41165 | Burn page 7 → `00 01 04`; `k` page 7 → CRC `6945d26a`. |
| 65714–65723 | Second connect repeats `f` → 2048/2048. |
| no match | `r 00 07 04 00 00 FF` (`retrieveConfigError`), any `0x11` SD command, any CAN id ≠ 0. |

### What the log already answers

- [x] `f` request/response layout and values on this ECU: `2 / 2048 / 2048`.
- [x] `F` returns ASCII `002`.
- [x] The ECU accepts a 1024-byte page read in one `r` frame.
- [x] Burn is `b <canid> <table>`; success is flag `0x04`; the ECU answers in
      ~50–90 ms; TS immediately follows with a `k` page-CRC check.
- [x] TunerStudio writes a **1-byte** partial write inside `veTable1` for a
      cell edit; it does not write the whole table.
- [x] The 64/82-byte writes in the log are to `buf2`/RAM pages, not tuning
      tables.
- [x] This setup is local CAN id 0; no SD traffic and no config-error retrieval
      occurred.

### What still needs a live capture

- [ ] `f` from LibreTune itself, plus a 512-byte single-frame write and a
      1024-byte single-frame read.
- [ ] A VE-cell edit that changes both bytes of a U16, and a multi-cell
      paste/scale, to settle `w` size/coalescing.
- [ ] An induced configuration error: `status1 & 4`, `0x03` vs `0x02` on the
      realtime path, and the 255-byte `retrieveConfigError` payload.
- [ ] A TunerStudio SD-card browse/download session with a sacrificial card.
- [ ] A CAN expansion board session, only if remote CAN support is planned.

---

## Recommended capture order

1. **`f`** — read-only, no tune change, ~10 minutes. Send `f 00`, confirm
   `2 / 2048 / 2048`; then one 512-byte single-frame zero-change write and one
   1024-byte page read. This settles the blocking-factor question and whether
   the reported limit is usable in practice.
2. **Single-cell write** — piggyback on the P0 burn test, engine off. Edit one
   VE cell so both bytes change; capture the `w` frame(s); edit/paste several
   cells; burn, `k`, power-cycle, re-read. This is the highest-value correction
   to the current full-table write.
3. **`retrieveConfigError`** — bench, engine off. Induce a known configuration
   error (e.g. WUE < 100% with `wue_lpg` off), capture the status bit, the
   realtime response, and the 255-byte text read; burn and power-cycle to see
   persistence.
4. **SD-log download** — independent bench session with a sacrificial SD card.
   Capture TS's browse/download, identify compressed-vs-sector path and
   timeouts. Never send the write-sector/erase-file commands.
5. **CAN polling** — only when an expansion board is available. Capture `f`
   per CAN id and remote reads; verify polled values appear in local `outpc`.
   Do not implement remote writes before this capture.

The first three can share one bench session; SD is independent; CAN is last
because it needs extra hardware and is not required for the current
single-ECU support.

---

## Sources

- `source_code/docs/ms3-bringup-report.md` — verified state, P2 list, page
  IDs, frames, zero-change write.
- `source_code/crates/libretune-core/src/protocol/connection.rs` —
  `read_page`, `effective_write_chunk`, `write_memory`,
  `write_memory_verified`, `burn`, `send_burn_command`,
  `verify_page_crc`, `ecu_status_error`.
- `source_code/crates/libretune-core/src/protocol/command_builder.rs` —
  command/format placeholders.
- `source_code/crates/libretune-core/src/protocol/response_code.rs` —
  `0x03` settings error, `0x04` burn ok.
- `source_code/crates/libretune-core/src/ini/types.rs`,
  `ini/parser.rs` — `retrieve_config_error`, `table_blocking_factor`,
  `$tsCanId` substitution.
- `source_code/crates/libretune-app/src-tauri/src/commands/table_update.rs`
  — full-table write path.
- `C:\Users\SPTuner\Documents\LibreTuneProjects\SPTuner_RevB\projectCfg\definition.ini`
  (read-only) — lines 25–31, 397–449, 1016, 2517–2519, 4385, 5016–5053,
  14075, 14459.
- `C:\Users\SPTuner\Documents\TunerStudioProjects\TunerStudioAppDebug.txt`
  — raw frames at lines 31933–31957, 32002, 33197, 33963, 35494–35500,
  38982–39005, 40851, 41154–41165, 65715–65723.
- Megasquirt serial protocol, 2014-10-28:
  <http://www.msextra.com/doc/pdf/Megasquirt_Serial_Protocol-2014-10-28.pdf>
  — §3 response flags, §4.1 terms, §5.4 `f`, §5.5 `F`, §5.14 `w`, §8 SDcard
  serial protocol.
- MS3Pro user manual, chapter 8 (pages 262–264), SD datalogging UI.
- TunerStudio MS Lite Reference §17.1/§17.1.3 — CAN parameters, ECU-side
  polling, CAN pass-through.
- TunerStudio, "Capturing Comm Debug Log":
  <https://www.tunerstudio.com/index.php/support/manuals/130-capturing-comm-debug-log>
  — how to enable the raw `SENT`/`READ` capture used above.
