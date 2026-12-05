//! Fixture-backed tests for the MS3 native diagnostic logger decoder.
//!
//! Every expectation here comes from the raw buffers and the matching
//! TunerStudio CSV captured on 2026-12-05 (issue #48). If the decoder and the
//! CSV disagree, the decoder is wrong.

use std::fs;
use std::path::{Path, PathBuf};

use libretune_core::diagnostics::native_ms3::{
    decode_events, decode_payload, Ms3NativeError, Ms3NativeLogger, Ms3NativeRecord,
    PADDING_OFFSET, PAYLOAD_LEN, RECORD_LEN, RECORD_SLOTS,
};

fn fixture(relative: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests")
        .join("fixtures")
        .join("ms3-diagnostic-loggers")
        .join(relative)
}

fn read_bin(relative: &str) -> Vec<u8> {
    let path = fixture(relative);
    fs::read(&path).unwrap_or_else(|error| panic!("read {}: {error}", path.display()))
}

/// A TunerStudio CSV's data rows. Header and `MARK` lines are skipped.
fn csv_rows(relative: &str) -> Vec<Vec<f64>> {
    fs::read_to_string(fixture(relative))
        .unwrap()
        .lines()
        .filter(|line| line.chars().next().is_some_and(|c| c.is_ascii_digit()))
        .map(|line| {
            line.split(',')
                .map(|field| field.trim().parse::<f64>().unwrap())
                .collect()
        })
        .collect()
}

/// Decode the payloads `first..=last` and concatenate every slot.
fn decode_reads(logger: Ms3NativeLogger, first: usize, last: usize) -> Vec<Ms3NativeRecord> {
    let mut records = Vec::new();
    for read in first..=last {
        let bytes = read_bin(&format!("{}/raw/read-{read:02}.bin", logger.name()));
        assert_eq!(
            bytes.len(),
            PAYLOAD_LEN + 4,
            "{} read {read} should be payload + trailer",
            logger.name()
        );
        records.extend(
            decode_payload(logger, &bytes[..PAYLOAD_LEN])
                .unwrap_or_else(|error| panic!("{} read {read}: {error}", logger.name())),
        );
    }
    records
}

#[test]
fn tooth_decodes_to_the_tunerstudio_csv() {
    let records = decode_reads(Ms3NativeLogger::Tooth, 2, 12);
    let csv = csv_rows("tooth/decoded/tooth-idle-01.csv");

    assert_eq!(records.len(), 3_751);
    assert_eq!(csv.len(), records.len());

    for (index, (record, row)) in records.iter().zip(&csv).enumerate() {
        assert_eq!(row.len(), 2, "CSV row {index}");
        assert_eq!(
            record.time_us,
            (row[0] * 1_000.0).round() as u32,
            "tooth row {index}"
        );
    }

    assert_eq!(records.iter().filter(|record| record.sync).count(), 3_751);
    assert_eq!(
        records.iter().filter(|record| record.trigger).count(),
        1_435
    );
    assert_eq!(records.iter().filter(|record| record.pri_level).count(), 0);
    assert_eq!(records.iter().filter(|record| record.sec_level).count(), 0);
    assert!(records.iter().all(|record| !record.is_empty()));
}

#[test]
fn trigger_decodes_to_the_tunerstudio_csv_and_keeps_partial_buffers() {
    let records = decode_reads(Ms3NativeLogger::Trigger, 2, 19);
    let csv = csv_rows("trigger/decoded/trigger-idle-01.csv");

    assert_eq!(records.len(), 6_138);
    assert_eq!(csv.len(), records.len());

    for (index, (record, row)) in records.iter().zip(&csv).enumerate() {
        assert_eq!(row.len(), 2, "CSV row {index}");
        assert_eq!(
            record.time_us,
            (row[0] * 1_000.0).round() as u32,
            "trigger row {index}"
        );
    }

    // 486 real events; the other 5,652 slots are empty, and TS writes them
    // as 0.0 rows.
    assert_eq!(
        records.iter().filter(|record| !record.is_empty()).count(),
        486
    );
    assert_eq!(
        records.iter().filter(|record| record.is_empty()).count(),
        5_652
    );
    assert_eq!(records[0].time_us, 33_448);

    // The Trigger table did not populate the shared flag byte at all.
    assert!(records
        .iter()
        .all(|record| !record.sync && !record.trigger && !record.pri_level && !record.sec_level));

    let mut events = 0;
    for read in 2..=19 {
        let bytes = read_bin(&format!("trigger/raw/read-{read:02}.bin"));
        events += decode_events(Ms3NativeLogger::Trigger, &bytes[..PAYLOAD_LEN])
            .unwrap()
            .len();
    }
    assert_eq!(events, 486);
}

#[test]
fn composite_decodes_flags_and_the_20_bit_buffer_markers() {
    let records = decode_reads(Ms3NativeLogger::Composite, 2, 11);
    let csv = csv_rows("composite/decoded/composite-idle-01.csv");

    assert_eq!(records.len(), 3_410);
    assert_eq!(csv.len(), records.len());

    for (index, (record, row)) in records.iter().zip(&csv).enumerate() {
        assert_eq!(row.len(), 6, "CSV row {index}");
        assert_eq!(
            record.time_us,
            (row[4] * 1_000.0).round() as u32,
            "composite time, row {index}"
        );
        assert_eq!(record.pri_level, row[0] != 0.0, "PriLevel, row {index}");
        assert_eq!(record.sec_level, row[1] != 0.0, "SecLevel, row {index}");
        assert_eq!(record.trigger, row[2] != 0.0, "Trigger, row {index}");
        assert_eq!(record.sync, row[3] != 0.0, "Sync, row {index}");
    }

    assert_eq!(records.iter().filter(|record| record.sync).count(), 3_410);
    assert_eq!(records.iter().filter(|record| record.trigger).count(), 142);
    assert_eq!(
        records.iter().filter(|record| record.sec_level).count(),
        482
    );
    assert_eq!(records.iter().filter(|record| record.pri_level).count(), 0);
    assert_eq!(records[0].time_us, 700_554);
    assert!(records.iter().all(|record| record.time_us <= 0x000F_FFFF));

    // One boundary marker per data buffer, each extending past 16 bits.
    assert_eq!(
        records
            .iter()
            .filter(|record| record.slot == 0 && record.time_us > 65_535)
            .count(),
        10
    );
}

#[test]
fn sync_error_no_event_capture_is_refused_not_guessed() {
    let bytes = read_bin("sync-error/raw/read-01.bin");
    assert_eq!(bytes.len(), PAYLOAD_LEN + 4);
    assert!(bytes[..PAYLOAD_LEN].iter().all(|&byte| byte == 0));
    assert_eq!(
        decode_payload(Ms3NativeLogger::SyncError, &bytes[..PAYLOAD_LEN]),
        Err(Ms3NativeError::UnverifiedLayout(Ms3NativeLogger::SyncError))
    );
}

#[test]
fn the_padding_byte_is_not_part_of_a_record() {
    assert_eq!(RECORD_LEN * RECORD_SLOTS, PADDING_OFFSET);
    assert_eq!(PADDING_OFFSET + 1, PAYLOAD_LEN);
}
