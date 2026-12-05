# Sync-error raw buffer (no-event capture)

`read-01.bin` is the single `READ 1028 bytes` response to the `0xF3` request
at 2026-12-05 12:57:54:

```text
00 07 72 00 F3 00 00 04 00 8D 63 F1 F5
```

The first 1024 bytes are the payload and are **all zero**; the final 4 bytes
are the opaque trailer `0E 3B 57 ED`. There is no decoded CSV because
TunerStudio did not create one for an empty capture.

See `../notes.md` for the no-event verdict.
