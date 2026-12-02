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
| Burn framing | Verified against the TunerStudio log only: `b 00 04 …` → ack flag `0x04` |
| **Burn from LibreTune** | **Not yet run** |

Baseline page CRCs recorded so far (pages 0–9; the ECU was disconnected before
the full set was captured):

```
0 70977339   1 932822db   2 4b2d2376   3 0e734fbf   4 d060c49f
5 e15490d3   6 6945d26a   7 0e9bb8e6   8 12a7b69f   9 b339cb94
```

Any page whose CRC differs from this list next session means the tune in the ECU
changed since this snapshot (or something wrote it).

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

The only path never exercised. Recipe:

1. Start the app, connect, capture the page CRC baseline (read-only).
2. Change **one** VE cell to a clearly identifiable value.
3. Confirm the edit reads back (see P1 item 1 — this is the read-back gap).
4. Burn with the engine off.
5. Re-read the page and compare CRCs; then power-cycle the ECU and read again.
   A burn that reports `0x04` but does not survive the power cycle is the
   failure mode this test exists to catch.

Do not run this from a freshly connected session: with no dirty pages,
`send_burn_command` falls back to burning **page 0** (`connection.rs:2432`), which
on MS3 is a real tuning table. Fix P0 item 2 first, or burn immediately after the
edit so the dirty set is the page you meant.

### P0 — Decisions and fixes that make burning safe

1. **Auto-burn on page change is on by default** (`ConnectionConfig::default()`,
   `connection.rs:440`; the burn happens in `write_memory`, `connection.rs:2174`).
   Edit a VE cell, then edit an ignition cell, and the VE page is committed to
   flash without being asked. There is no UI setting for it — `auto_burn_on_close`
   in Settings is a different, unrelated option. Recommendation: default it off
   and expose it, or keep it on only for bulk syncs (which already scope it
   themselves in `write_pages_and_burn`). **Needs your call.**
2. **`send_burn_command` with nothing dirty burns page 0.** Make it a no-op with
   a "nothing to burn" error instead of a guess. Note the same function burns
   every page in `dirty_pages`, which is right, but a page with no declared
   `burnCommand` gets the legacy default `B%2i` (`burn()` fallback at
   `connection.rs:2341`). This INI declares all 21 entries (index 15 is the
   intentional `""`, correctly skipped), so it is latent rather than live —
   still worth turning into a hard error.
3. **No post-burn verification.** `burn_to_ecu` (`commands/tune_io.rs`) sends the
   burn, clears the modified flag, and returns. It never re-reads or re-CRCs the
   burned page. Now that the framed `k` works, a post-burn CRC audit is cheap and
   would catch a burn that acked but did not stick. TunerStudio does this
   (`CRC matches fine` in its log).

### P1 — Correctness gaps found in the audit

1. **`write_memory_verified` skips the read-back on framed ECUs**
   (`connection.rs:2277`). It trusts the per-frame ack, so the comment in
   `commands/table_update.rs` ("Read the table straight back") only holds for
   legacy ECUs. The probe's explicit read-back is what proved the write actually
   landed. Either accept the ack (defensible — it is what TunerStudio relies on)
   or add one read after each table edit. Decide, then make the comment honest.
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
3. **Docs.** `README.md` and `docs/src/reference/supported-ecus.md` still imply
   limited MS3 support. Update to "MS3 1.6.2: reads, table writes and burns
   verified on hardware" once the burn test passes — not before.
4. **The probe does not send `f`.** It would report the serial protocol version
   and the ECU's own read/write blocking factors, confirming the 2048/2048 we
   assume `blockingFactor = 2048` claims.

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
