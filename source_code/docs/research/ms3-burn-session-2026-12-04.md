# MS3 burn session — 2026-12-04

**Status:** hardware result for the burn gate and the `f` blocking-factor task
(wayfinder map #32). Date: 2026-12-04.

**Hardware:** MS3Pro PnP, `MS3 Format 0601.16P`, COM6 @ 115200, engine off,
ignition on. Project `SPTuner_RevB`, 21 pages × 1024 bytes.

**App:** `feature/gauge-engine` debug build. The probe-only commit
`b6d85d4` does not change app behavior; the burn path under test is the one
the bring-up branch has carried since `fix/ms3-serial-protocol`.

**Backups:** project copy at
`Documents/LibreTuneProjects/SPTuner_RevB_burn-test-backup-2026-12-04`
(created before the first write). `CurrentTune.msq` was restored and its
page 6 CRC matches the backup (`6945d26a`).

## 1. `f` blocking factors and frame limits (issue #40)

- Framed `f 00` reply: serial version **2**, table blocking factor **2048**,
  write blocking factor **2048**.
- With the override at 2048, all **21 pages** were read as **one 1024-byte
  frame** each. Every CRC matched the 4 × 256 baseline; all 21 ECU `k`
  replies matched our CRC32.
- `veTable1` (page 6, offset 0, 512 bytes, U16) was written as **one
  zero-change frame** at the 2040-byte payload budget. It was acked and read
  back byte-identical. Tune content did not change.
- `retrieveConfigError` (`r 00 07 04 00 00 ff`) returned 255 bytes. With no
  config error the payload was uninitialised/garbage and had no readable
  ASCII text; no error flag was raised.
- The INI's active `#if CAN_COMMANDS` branch declares `blockingFactor = 256`,
  so the app still reads in 4 × 256 and writes in 248-byte chunks. The ECU
  reports 2048. Using the ECU's report is a follow-up, not part of this
  proof; use `min(table, write)` and never apply a local 2048 to a remote CAN
  target that reports 256.

## 2. Burn survives a power cycle (issue #33)

`veTable1` cell at **25 kPa / 7500 RPM** was edited from **68** to a test
value, burned from LibreTune, power-cycled, and then restored to **68** and
burned again.

| Step | Page 6 CRC | Result |
|---|---|---|
| Baseline | `6945d26a` | original 68 |
| Edit 68 → 102 (unburned; app closed before burn) | `adba2c20` | edit reached ECU RAM only |
| Edit 102 → 103, burn from LibreTune | `7f7d4f43` | app reported “Burn completed successfully!” |
| Power cycle | `7f7d4f43` | **burn stuck** |
| Restore 103 → 68, burn from LibreTune | `6945d26a` | app reported success |
| Final power cycle | `6945d26a` | **restore stuck** |

The app logged only the page that was dirty:

```text
2026-12-05T00:31:23Z INFO ... burn: committing every page written since the last burn pages=[6]
2026-12-05T00:36:08Z INFO ... burn: committing every page written since the last burn pages=[6]
```

The app's post-burn page-CRC audit passed on both burns; no error was
returned.

## 3. Full 2026-12-04 page baseline

```text
 0 9d4b128e   1 932822db   2 4b2d2376   3 0e734fbf   4 d060c49f
 5 e15490d3   6 6945d26a   7 0e9bb8e6   8 12a7b69f   9 b339cb94
10 d4792bae  11 2e46c6d7  12 18643498  13 49f42ae6  14 bccaf776
15 eedf4e4f  16 5aea80d8  17 5d1823a7  18 fc08a432  19 7b4819dd
20 8de5e49a
```

Notes:

- **Page 0** was `9d4b128e`, not the Dec 1 report's `70977339`. Pages 1–9
  matched the report exactly. Page 0 is calibration; the difference predates
  the burn and was not investigated.
- **Page 15** has an empty `burnCommand` (RAM-only). Its CRC changed across
  each power cycle: `eedf4e4f` → `ee67e0dc` → `de06d79f`. This is expected
  and is not a failed burn.
- Pages 10–20 were captured here for the first time; the Dec 1 snapshot
  stopped at page 9.

## 4. Observations and follow-ups

- **Unexplained app close.** The first connected session closed itself at
  18:25:44 local, before any burn was sent: the log ends on a realtime tick,
  there is no `burn:` line, no Windows crash event and no crash dump. The
  68 → 102 edit had already reached RAM (`page 6 = adba2c20`). A fresh app
  session reproduced neither the close nor any error. Track if it recurs.
- **Mismatch handling.** On reconnect the app correctly detected page 6 as
  the only difference. `Use ECU Settings` loads the ECU tune without writing
  to the ECU; `Use LibreTune Settings` writes every page and burns, so the
  restore used `Use ECU Settings`, a single-cell edit back to 68, Save, then
  Burn.
- **Single-cell writes** still write the whole 512-byte table; the
  TunerStudio 1-byte cell-write capture remains open.
- **Docs status** was updated to “MS3 1.6.2 reads, table writes and burns
  verified on hardware” after this session.

## 5. Reproduction

```powershell
# Baseline / any read-only check
cargo run -q -p libretune-core --example ms3_probe -- `
  "$env:USERPROFILE/Documents/LibreTuneProjects/SPTuner_RevB/projectCfg/definition.ini" COM6 115200

# f factors, single-frame read, 512-byte single-frame zero-change write
cargo run -q -p libretune-core --example ms3_probe -- `
  "$env:USERPROFILE/Documents/LibreTuneProjects/SPTuner_RevB/projectCfg/definition.ini" COM6 115200 `
  --blocking 2048 --write-test --config-error
```
