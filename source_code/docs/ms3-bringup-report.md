# MS3 support — status and next session plan

Working engineering note, not part of the published manual (that is `docs/src/`).
Last updated: 2026-12-01, branch `fix/ms3-serial-protocol`.

Target hardware: MS3Pro, firmware `MS3 Format 0601.16P`, serial on COM6 @ 115200,
project `SPTuner_RevB`, INI with 21 pages of 1024 bytes, `ochBlockSize = 512`,
`messageEnvelopeFormat = msEnvelope_1.0`, `blockingFactor = 2048` (writes chunk
at 248 data bytes to stay under the 256-byte legacy limit).

**The car is running.** Nothing in this plan writes or burns without an explicit
go-ahead, and burn tests happen with the engine off.

## 1. What is verified on the car

| Path | Result |
|---|---|
| Handshake + signature | OK — `"MS3 Format 0601.16P"`, NUL padding stripped |
| All 21 page reads | OK, 1024 bytes each |
| ECU-side CRC per page (`k` command) | 21/21 match our CRC32 of the read data |
| Page contents vs TunerStudio capture | Byte-identical (page 6 = TS page 7, CRC `6945d26a`) |
| Realtime block | 512 bytes, ~6.9 kB/s, zero CAN errors (was 137/138/145) |
| Write framing | `w` + id + offset + count + data, 248-byte chunks |
| **Zero-change write** (`veTable1`) | OK — 512 bytes written as 248+248+16, every frame acked, page re-read identical |
| Burn framing | Verified against the TunerStudio log and on hardware: `b 00 04 …` → ack flag `0x04` |
| **Burn from LibreTune** | **OK (2026-12-04)** — page 6 burned, `7f7d4f43` before and after a power cycle; restored to `6945d26a` and power-cycled again. See `docs/research/ms3-burn-session-2026-12-04.md`. |

Baseline page CRCs recorded so far (pages 0–9; the ECU was disconnected before
the full set was captured):

```
0 70977339   1 932822db   2 4b2d2376   3 0e734fbf   4 d060c49f
5 e15490d3   6 6945d26a   7 0e9bb8e6   8 12a7b69f   9 b339cb94
```

Any page whose CRC differs from this list next session means the tune in the ECU
changed since this snapshot (or something wrote it).

The 2026-12-04 session captured all 21 pages. Page 0 was `9d4b128e`
(the Dec 1 value was `70977339`); pages 1–9 matched. Page 15 has an empty
`burnCommand` and is RAM-only, so its CRC changes across power cycles.
The complete baseline and the burn result are in
`docs/research/ms3-burn-session-2026-12-04.md`.

## 2. What this branch fixed

```
0a91b3f test(protocol): add a zero-change write check to the MS3 probe
4b52e5e fix(protocol): verify page CRC over the framed protocol
dc7e641 fix(app): stop the pre-burn pin check crying wolf on unexposed selectors
c6e4a6d fix(protocol): address MS2/MS3 pages by the INI's pageIdentifier bytes
dc278dc style: apply rustfmt to the agent orchestrator and DeepSeek provider
```

- **Page addressing (c6e4a6d)** — the identifier byte was swapped on big-endian
  INIs. This was the cause of the 21 page-read failures and of the CAN error
  storm (137/138/145).
- **Reply flag classification** — `0x00/0x01/0x02/0x04/0x06` are success
  (`0x04` = burn ok), `0x03` and `0x80+` are refusals. Previously any non-zero
  flag was an error.
- **Burn ack** — a framed link waits for the `0x04` ack instead of a blind 2 s
  sleep, so a refused burn is reported instead of silently "succeeding".
- **Framed CRC (4b52e5e)** — `write_page`'s page verification sent a bare `k`,
  which MS3 ignores, so bulk writes were verified only by a warning. It is now
  framed and decoded as `status || crc32(page)`.
- **Probe write test (0a91b3f)** — `ms3_probe --write-test` is the zero-change
  write check used above.

## 3. Next session, in priority order

### P0 — Burn, and prove it stuck

**Done 2026-12-04 — the burn survived a power cycle.** See
`docs/research/ms3-burn-session-2026-12-04.md`. Recipe:

1. Start the app, connect, capture the page CRC baseline (read-only).
2. Change **one** VE cell to a clearly identifiable value.
3. Confirm the edit reads back.
4. Burn with the engine off.
5. Re-read the page and compare CRCs; then power-cycle the ECU and read again.
   A burn that reports `0x04` but does not survive the power cycle is the
   failure mode this test exists to catch.

**Result:** page 6 was `6945d26a` (68) at baseline, `7f7d4f43` (103) after the
LibreTune burn, and still `7f7d4f43` after a power cycle. The restore burn
returned it to `6945d26a`, which also survived a power cycle. The app logged
`burn: committing every page written since the last burn pages=[6]` and its
post-burn CRC audit passed.

**Safe now:** `send_burn_command` refuses with `NothingToBurn` instead of
burning page 0 (§5), and auto-burn-on-page-change defaults off (§5.1). Still
burn immediately after the edit so the dirty set is the page you meant.

### P0 — Decisions and fixes that make burning safe

1. **Auto-burn on page change — resolved.** It is off by default and exposed in
   Settings → General; bulk writes restore the user's value instead of forcing
   it on (§5.1).
2. **`send_burn_command` with nothing dirty — resolved.** It refuses with
   `NothingToBurn` instead of burning page 0 (§5). A page with no declared
   `burnCommand` still falls back to the legacy `B%2i`; this INI declares all
   21 entries (index 15 is the intentional `""`, correctly skipped), so it is
   latent rather than live.
3. **Post-burn verification — done.** `burn_to_ecu` now re-reads and CRC-checks
   every burned page, the same audit TunerStudio performs. It passed on both
   burns in the 2026-12-04 session.

### P1 — Correctness gaps found in the audit

1. **`write_memory_verified` read-back — resolved.** Every write is read back,
   framed or not, as TunerStudio does (§5.2). The 2026-12-04 single-frame write
   test confirmed the read-back on hardware.
2. **"Write full tune to ECU" writes calibration pages — resolved: keep it.**
   `write_project_tune_to_ecu` writes every page in `CurrentTune.msq` that has
   content, including pages 0-3 (CLT/MAT/EGO/MAF calibration). That is what
   TunerStudio's "Write Tune" does, and skipping them would leave the ECU's
   sensor curves out of step with the tune on disk. If MS3 refuses a locked
   calibration table (`0x86 flash locked`), the write loop aborts before the
   burn, so RAM keeps the partial image and a power cycle reverts it — the
   failure is loud, not silent.
3. **Sensor calibration dialog speaks Speeduino's `t` protocol.** Done: the
   Thermistor/AFR dialogs and their `std_ms2gentherm` / `std_ms2geno2` menu
   targets are now refused unless the ECU type is Speeduino, with a message
   explaining the MS3 path. `std_tpscal` is now routed to the INI-driven TPS
   dialog, which works on MS3 because it writes `tpsMin`/`tpsMax` through the
   normal constant path rather than sending `t` commands.
   To implement MS3 calibration properly, see "MS3 sensor calibration" below.
4. **`retrieveConfigError` is parsed but never used.** The INI declares
   `r$tsCanId\x07\x04\x00\x00\xff`. After a burn MS3 can enter a
   settings-error state; querying this string would report the actual cause
   instead of a generic failure.
5. **The realtime stream never gives up.** When the ECU stops answering,
   `realtime_stream.rs:1095` logs the error, emits `realtime:error`, and retries
   forever. That kept the COM port held after the ECU was unplugged and made the
   app look connected while every read timed out. Needs an error budget: after N
   consecutive failures, tear down the connection, release the port, and put the
   UI in a disconnected state.

### P2 — Cleanup

1. **Per-cell edits write the whole table** (`update_table_data` sends all 512
   bytes). Safe with `blockingFactor` 2048, but more traffic than TunerStudio,
   which sends 64–82 byte chunks. Narrow to the edited range once burning is
   trusted.
2. **INI sections `[RunTime]` and `[Tuning]` are dropped** with a warning on
   every load of this INI. Check whether anything in them is needed (they are
   legacy TunerStudio metadata for MS2) or silence the warning for them.
3. **Docs — done (2026-12-04).** `README.md` and
   `docs/src/reference/supported-ecus.md` now say MS3 1.6.2 reads, table writes
   and burns are verified on hardware.
4. **The probe sends `f` — done (2026-12-04).** It reports serial version 2 and
   the ECU's table/write blocking factors (2048/2048). `--blocking 2048` then
   proved a 1024-byte single-frame page read and a 512-byte single-frame write.

### MS3 sensor calibration (research, not implemented)

What the INI and the firmware define:

- MS3 keeps CLT/MAT/EGO curves in the **sensor calibration tables**, not in
  `[Constants]`. The `flashlock` bit (INI page 2, offset 21, documented as
  "Locks or unlocks the sensor calibration tables... tables 0-3") must be
  **Unlocked** before writing them and **Locked** again afterwards; the INI's
  own help text says so.
- The MS3 definition comments out the `std_ms2gentherm` / `std_ms2geno2` menu
  entries (`definition.ini` lines 5600-5601), so TunerStudio's built-in
  Thermistor/AFR dialogs are not on its MS3 menu either. `std_tpscal` *is*
  exposed (line 5623) and is constants-driven, which is why routing it to the
  INI-driven TPS dialog is enough.
- MS3 does not implement Speeduino's `t` command. The LibreTune dialogs send
  that command and then block for the ECU's own flash write, so on MS3 they
  would time out at best and write nothing at worst.

What implementing it would take:

1. Capture a TunerStudio calibration session on the bench (engine off): the
   `flashlock` write, the writes to the calibration pages (0-3), the burn, and
   the lock. The curve encoding is not declared in the INI - it has to be read
   out of a capture, not guessed.
2. Add an MS3 calibration path that reuses the thermistor/AFR wizard's curve
   math but writes the full calibration table(s) through `write_memory_verified`
   and burns those pages, with `flashlock` handled around it.
3. Verify by power-cycling and re-reading the tables, the same way the burn
   work is verified.

Until then the dialogs refuse on non-Speeduino ECUs and say why. This is a
bench task, not something to try on the car.

## 4. Reference data for next session

- Page identifiers (in `pageIdentifier` order, as sent):
  `04 05 08 09 0a 0b 0c 0d 12 13 15 16 17 18 19 1a 1b 1c 1d 1e 1f`, each prefixed
  with CAN id `00`.
- Page read frame: `00 07 72 00 04 00 00 04 00` → reply `04 01 00 | 1024 bytes`.
- Burn frame: `00 03 62 00 0C …` → ack `00 01 04` (flag `0x04`).
- `veTable1` is page 6 (table `0x0C`), offset 0, 512 bytes, U16.
- Zero-change write frames: 248 + 248 + 16 data bytes.
- MS3 error codes seen: 128 underrun, 131 unrecognised, 132 out of range,
  133 busy, 137 CAN queue full, 138 CAN timeout, 145 too many bad CAN requests.
- Probe usage (read-only unless `--write-test` is passed, and even then the
  content is unchanged):

```
cargo run -p libretune-core --example ms3_probe -- \
  "$env:USERPROFILE/Documents/LibreTuneProjects/SPTuner_RevB/projectCfg/definition.ini" COM6 115200
```

Add `--write-test` for the zero-change write check.

- Reference log: `Documents/TunerStudioProjects/TunerStudioAppDebug.txt` is the
  ground truth for frames. It still does not contain a single-cell `w` for a
  table edit — capturing one would settle whether TunerStudio writes one cell or
  a range, and with what chunk size (P2 item 1).

## 5. Decisions taken

1. Auto-burn-on-page-change: **off by default**, exposed in Settings → General,
   and bulk writes restore the user's value instead of forcing it on.
2. Write verification: **read every write back**, framed or not, as
   TunerStudio does. The page-level CRC check stays on top of it.
3. "Write full tune to ECU" writes calibration pages, **like TunerStudio**
   (see P1 item 2).

## 6. Test and build state

- `cargo test -p libretune-core --lib`: 773 passed, 4 ignored.
- Pin-conflict tests: 3 passed.
- `cargo fmt --all -- --check` and `cargo clippy` clean for `libretune-core`.
- Everything above is committed on `fix/ms3-serial-protocol` and pushed. No PR
  opened yet.
