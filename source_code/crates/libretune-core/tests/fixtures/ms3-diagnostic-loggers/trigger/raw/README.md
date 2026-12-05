# Trigger raw buffers

One file per `READ 1028 bytes` event from
`comm-debug/trigger-segment.txt`, in capture order:

- `read-NN.bin` — the full 1028 bytes TS read: **1024-byte payload + 4-byte
  trailer**. The trailer is opaque.
- `read-NN.txt` — the same bytes as hex, plus the capture time and request.
- `decoded-from-raw.csv` — the payloads of `read-02` … `read-19` decoded as
  341 records each:
  `buffer,index_in_buffer,flag,time_us,nonzero`.

`read-01` is the zero-filled buffer TS read immediately after starting the
logger. Unlike Tooth/Composite, each later Trigger buffer is only partially
filled: only 24–30 of its 341 slots have a non-zero time, and the rest are
zero-filled empty slots.

The request for every read is the same 13-byte CRC-framed command:

```text
00 07 72 00 F1 00 00 04 00 <crc32>
```

See `../notes.md` and `../../layout.md`.
