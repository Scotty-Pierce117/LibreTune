//! MS3 native high-speed diagnostic logger payloads (tables `0xF0`–`0xF3`).
//!
//! The firmware answers a native logger read with a 1024-byte payload. The
//! payload is 341 three-byte records plus one padding byte:
//!
//! ```text
//! byte 0  bits 0-3  high nibble of a 20-bit microsecond time
//!         bit  4    Sync
//!         bit  5    Trigger
//!         bit  6    PriLevel
//!         bit  7    SecLevel
//! bytes 1-2         low 16 bits of the time, big-endian
//! ```
//!
//! `time_us = ((byte0 & 0x0F) << 16) | u16be(bytes[1..3])`.
//!
//! The layout was verified against TunerStudio 3.3.01's decoded CSVs for
//! Tooth (`0xF0`), Trigger (`0xF1`) and Composite (`0xF2`). The Sync-error
//! (`0xF3`) capture contained no event, so its payload is deliberately not
//! decoded here; a sync-loss fixture is still required.
//!
//! Unused slots are zero-filled. In the Composite stream the first record of
//! each payload is the buffer-boundary marker and carries the inter-buffer
//! gap; its high nibble is therefore usually non-zero. The Trigger buffer is
//! routinely only partly filled, so callers that want events should use
//! [`decode_events`] rather than counting every slot.

use std::fmt;

/// The exact MS3 signature whose native logger layouts these are.
pub const MS3_0601_16P_SIGNATURE: &str = "MS3 Format 0601.16P";

/// Native logger payload size, excluding the transport trailer.
pub const PAYLOAD_LEN: usize = 1024;

/// Size of one native logger record.
pub const RECORD_LEN: usize = 3;

/// Number of record slots in one payload (`RECORD_LEN * RECORD_SLOTS == 1023`).
pub const RECORD_SLOTS: usize = 341;

/// Offset of the single padding byte after the 341 records.
pub const PADDING_OFFSET: usize = 1023;

/// Mask for the high time nibble in byte 0.
pub const TIME_HIGH_MASK: u8 = 0x0F;

/// Position of the high time nibble, in bits.
pub const TIME_HIGH_SHIFT: u32 = 16;

/// Sync flag (byte 0, bit 4).
pub const SYNC_BIT: u8 = 0x10;

/// Trigger flag (byte 0, bit 5).
pub const TRIGGER_BIT: u8 = 0x20;

/// PriLevel flag (byte 0, bit 6). Not exercised by the captured fixtures.
pub const PRI_LEVEL_BIT: u8 = 0x40;

/// SecLevel flag (byte 0, bit 7).
pub const SEC_LEVEL_BIT: u8 = 0x80;

/// One of the MS3 firmware-native diagnostic loggers.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Ms3NativeLogger {
    /// Crank-tooth timings (`0xF0`).
    Tooth,
    /// Trigger-event timings (`0xF1`).
    Trigger,
    /// Crank and cam events (`0xF2`).
    Composite,
    /// Sync-error events (`0xF3`); layout not yet verified.
    SyncError,
}

impl Ms3NativeLogger {
    /// Every logger in the native MS3 set.
    pub const ALL: [Self; 4] = [Self::Tooth, Self::Trigger, Self::Composite, Self::SyncError];

    /// The MS3 serial table that serves this logger.
    pub const fn table_id(self) -> u8 {
        match self {
            Self::Tooth => 0xF0,
            Self::Trigger => 0xF1,
            Self::Composite => 0xF2,
            Self::SyncError => 0xF3,
        }
    }

    /// Stable internal name, matching the fixture directory names.
    pub const fn name(self) -> &'static str {
        match self {
            Self::Tooth => "tooth",
            Self::Trigger => "trigger",
            Self::Composite => "composite",
            Self::SyncError => "sync-error",
        }
    }

    /// User-facing logger name.
    pub const fn display_name(self) -> &'static str {
        match self {
            Self::Tooth => "Tooth Logger",
            Self::Trigger => "Trigger Logger",
            Self::Composite => "Composite Logger",
            Self::SyncError => "Sync-Error Logger",
        }
    }

    /// Whether this logger's payload layout has been verified from a fixture.
    ///
    /// `SyncError` is `false`: the only capture so far contains no event and
    /// an all-zero payload, so decoding it would be a guess.
    pub const fn layout_verified(self) -> bool {
        !matches!(self, Self::SyncError)
    }

    /// Whether slot 0 of a payload is a buffer-boundary marker.
    pub const fn has_buffer_marker(self) -> bool {
        matches!(self, Self::Composite)
    }
}

impl fmt::Display for Ms3NativeLogger {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.display_name())
    }
}

/// One decoded 3-byte native logger record.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Ms3NativeRecord {
    /// Slot index within the payload, `0..=340`.
    pub slot: u16,
    /// 20-bit time in microseconds.
    pub time_us: u32,
    /// Sync flag (bit 4).
    pub sync: bool,
    /// Trigger flag (bit 5).
    pub trigger: bool,
    /// PriLevel flag (bit 6). The captured fixtures never set it.
    pub pri_level: bool,
    /// SecLevel flag (bit 7).
    pub sec_level: bool,
}

impl Ms3NativeRecord {
    /// A zero-filled slot is an unused slot, not a zero-length event.
    pub const fn is_empty(&self) -> bool {
        self.time_us == 0
    }
}

/// Why a native logger payload could not be decoded.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Ms3NativeError {
    /// The payload was not exactly [`PAYLOAD_LEN`] bytes.
    WrongPayloadLength {
        /// Expected length.
        expected: usize,
        /// Actual length.
        got: usize,
    },
    /// The logger's layout has not been verified from a capture.
    UnverifiedLayout(Ms3NativeLogger),
}

impl fmt::Display for Ms3NativeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::WrongPayloadLength { expected, got } => {
                write!(
                    f,
                    "native logger payload is {got} bytes, expected {expected}"
                )
            }
            Self::UnverifiedLayout(logger) => write!(
                f,
                "{} layout is unverified: no matching event has been captured",
                logger
            ),
        }
    }
}

impl std::error::Error for Ms3NativeError {}

/// Whether a definition signature selects the MS3 1.6.2 native supplement.
///
/// The match is exact after trimming surrounding whitespace and NUL padding;
/// unknown firmware must not inherit a layout captured from 1.6.2.
pub fn supports_signature(signature: &str) -> bool {
    signature.trim_matches(|c: char| c.is_whitespace() || c == '\0') == MS3_0601_16P_SIGNATURE
}

/// Decode every record slot in one native logger payload.
///
/// The returned vector always has [`RECORD_SLOTS`] entries; zero-filled slots
/// are included and can be recognized with [`Ms3NativeRecord::is_empty`]. Use
/// [`decode_events`] when only populated slots are wanted.
///
/// `SyncError` is rejected with [`Ms3NativeError::UnverifiedLayout`] until a
/// sync-loss fixture exists.
pub fn decode_payload(
    logger: Ms3NativeLogger,
    payload: &[u8],
) -> Result<Vec<Ms3NativeRecord>, Ms3NativeError> {
    if !logger.layout_verified() {
        return Err(Ms3NativeError::UnverifiedLayout(logger));
    }
    if payload.len() != PAYLOAD_LEN {
        return Err(Ms3NativeError::WrongPayloadLength {
            expected: PAYLOAD_LEN,
            got: payload.len(),
        });
    }

    let mut records = Vec::with_capacity(RECORD_SLOTS);
    for slot in 0..RECORD_SLOTS {
        let offset = slot * RECORD_LEN;
        let flag = payload[offset];
        let low = u16::from_be_bytes([payload[offset + 1], payload[offset + 2]]) as u32;
        let high = u32::from(flag & TIME_HIGH_MASK) << TIME_HIGH_SHIFT;

        records.push(Ms3NativeRecord {
            slot: slot as u16,
            time_us: high | low,
            sync: flag & SYNC_BIT != 0,
            trigger: flag & TRIGGER_BIT != 0,
            pri_level: flag & PRI_LEVEL_BIT != 0,
            sec_level: flag & SEC_LEVEL_BIT != 0,
        });
    }

    Ok(records)
}

/// Decode a payload and keep only the non-empty slots.
///
/// See [`decode_payload`] for the record layout and the `SyncError` refusal.
pub fn decode_events(
    logger: Ms3NativeLogger,
    payload: &[u8],
) -> Result<Vec<Ms3NativeRecord>, Ms3NativeError> {
    Ok(decode_payload(logger, payload)?
        .into_iter()
        .filter(|record| !record.is_empty())
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn payload(flag: u8, low: u16) -> [u8; RECORD_LEN] {
        [flag, (low >> 8) as u8, low as u8]
    }

    #[test]
    fn a_record_splits_the_high_nibble_from_the_low_word() {
        let mut buffer = vec![0u8; PAYLOAD_LEN];
        buffer[..RECORD_LEN].copy_from_slice(&payload(SYNC_BIT | TRIGGER_BIT, 0x0737));
        buffer[RECORD_LEN..2 * RECORD_LEN].copy_from_slice(&payload(SYNC_BIT, 0x82a8));

        let records = decode_payload(Ms3NativeLogger::Tooth, &buffer).unwrap();
        assert_eq!(records[0].time_us, 0x0737);
        assert!(records[0].sync);
        assert!(records[0].trigger);
        assert_eq!(records[1].time_us, 0x82a8);
        assert!(records[1].sync);
        assert!(!records[1].trigger);
    }

    #[test]
    fn the_high_nibble_extends_the_time_past_16_bits() {
        let mut buffer = vec![0u8; PAYLOAD_LEN];
        // Composite marker 1: high nibble 10, low word 0xB08A -> 700_554 us.
        buffer[..RECORD_LEN].copy_from_slice(&payload(SYNC_BIT | 0x0A, 0xB08A));
        let records = decode_payload(Ms3NativeLogger::Composite, &buffer).unwrap();
        assert_eq!(records[0].time_us, 700_554);
        assert!(records[0].sync);
    }

    #[test]
    fn sync_error_is_refused_until_a_sync_loss_is_captured() {
        let zero = vec![0u8; PAYLOAD_LEN];
        assert_eq!(
            decode_payload(Ms3NativeLogger::SyncError, &zero),
            Err(Ms3NativeError::UnverifiedLayout(Ms3NativeLogger::SyncError))
        );
        assert!(!Ms3NativeLogger::SyncError.layout_verified());
    }

    #[test]
    fn a_wrong_length_is_rejected() {
        let short = vec![0u8; PAYLOAD_LEN - 1];
        assert_eq!(
            decode_payload(Ms3NativeLogger::Tooth, &short),
            Err(Ms3NativeError::WrongPayloadLength {
                expected: PAYLOAD_LEN,
                got: PAYLOAD_LEN - 1
            })
        );
    }

    #[test]
    fn only_the_exact_ms3_1_6_2_signature_selects_the_supplement() {
        assert!(supports_signature(MS3_0601_16P_SIGNATURE));
        assert!(supports_signature("  MS3 Format 0601.16P\0 "));
        assert!(!supports_signature("MS3 Format 0601.16"));
        assert!(!supports_signature("Speeduino 202501"));
    }

    #[test]
    fn table_ids_and_verification_flags_match_the_capture() {
        assert_eq!(Ms3NativeLogger::Tooth.table_id(), 0xF0);
        assert_eq!(Ms3NativeLogger::Trigger.table_id(), 0xF1);
        assert_eq!(Ms3NativeLogger::Composite.table_id(), 0xF2);
        assert_eq!(Ms3NativeLogger::SyncError.table_id(), 0xF3);
        assert!(Ms3NativeLogger::Tooth.layout_verified());
        assert!(Ms3NativeLogger::Trigger.layout_verified());
        assert!(Ms3NativeLogger::Composite.layout_verified());
        assert!(Ms3NativeLogger::Composite.has_buffer_marker());
        assert!(!Ms3NativeLogger::Tooth.has_buffer_marker());
    }
}
