//! Firmware-native diagnostic loggers.
//!
//! These are the loggers the MS3 firmware exposes on its own serial tables,
//! outside any INI `[LoggerDefinition]`. The layouts here are derived from
//! the captured raw buffers in
//! `tests/fixtures/ms3-diagnostic-loggers/` (issue #48); they are not INI
//! declarations.
//!
//! Only the MS3 1.6.2 (`MS3 Format 0601.16P`) supplement is modelled so far.

pub mod native_ms3;

pub use native_ms3::{
    decode_events, decode_payload, supports_signature, Ms3NativeError, Ms3NativeLogger,
    Ms3NativeRecord, MS3_0601_16P_SIGNATURE, PADDING_OFFSET, PAYLOAD_LEN, RECORD_LEN, RECORD_SLOTS,
};
