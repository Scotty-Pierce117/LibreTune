# Tooth raw buffers

One file per `READ 1028 bytes` event from `comm-debug/tooth-segment.txt`, in
capture order:

- `read-NN.bin` — the full 1028 bytes TS read: **1024-byte payload + 4-byte
  trailer**. The trailer is opaque; do not decode it as data.
- `read-NN.txt` — the same bytes as hex, plus the capture time and the
  request bytes that produced them.
- `decoded-from-raw.csv` — the payload of `read-02` … `read-12` decoded as
  341 records each: `read,index_in_read,flag,tooth_us,cumulative_us`.

`read-01` is the zero-filled buffer TS read immediately after starting the
logger; it is kept to document the reset/zero-fill behaviour, not as data.

The request for every read is the same 13-byte CRC-framed command:

```text
00 07 72 00 F0 00 00 04 00 CA C3 8B 25
```

See `../notes.md` for the verified layout.
