# Composite raw buffers

One file per `READ 1028 bytes` event from
`comm-debug/composite-segment.txt`, in capture order:

- `read-NN.bin` — the full 1028 bytes TS read: **1024-byte payload + 4-byte
  trailer**. The trailer is opaque.
- `read-NN.txt` — the same bytes as hex, plus the capture time and request.
- `decoded-from-raw.csv` — the payloads of `read-02` … `read-11` decoded as
  341 records each:
  `buffer,index_in_buffer,flag,time_hi4,time_lo16,time_us,pri,sec,trig,sync`.

`read-01` is the zero-filled buffer TS read immediately after starting the
logger; it documents the reset/zero-fill behaviour, not data.

The request for every read is the same 13-byte CRC-framed command:

```text
00 07 72 00 F2 00 00 04 00 B0 03 D8 45
```

See `../notes.md` and `../../layout.md` for the verified layout.
