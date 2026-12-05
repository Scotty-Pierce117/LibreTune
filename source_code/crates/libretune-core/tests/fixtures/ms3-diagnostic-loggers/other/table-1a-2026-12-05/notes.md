# Table 0x1A reads — 2026-12-05 11:43

Two reads of table `0x1A`, captured at 11:43:25 and 11:43:33, outside the
Tooth capture window:

```text
00 07 72 00 1A 00 00 04 00 A8 A7 54 5B
```

Each is a `READ 1028 bytes` (1024-byte payload + 4-byte trailer). Each payload
has only 122 non-zero bytes; the first bytes are zero and the last bytes are
non-zero, so this is not a full 341-record buffer of the same shape as Tooth.

`read-13` / `read-14` (`.bin` and `.txt`) are the raw copies.

This is **not** identified as any of Tooth, Trigger, Composite or Sync-error.
It may be a different diagnostic page or a reconnect artefact; it is not used
in any verdict yet. Confirm what was selected in TS at 11:43 before treating
it as a logger capture.
