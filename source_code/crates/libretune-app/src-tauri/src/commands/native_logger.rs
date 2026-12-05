//! Firmware-native MS3 diagnostic logger capture.
//!
//! The native loggers are not INI `[LoggerDefinition]` entries: they live on
//! serial tables `0xF0`-`0xF3` and are read with a bare framed `r` command.
//! The payload layouts are in [`libretune_core::diagnostics::native_ms3`] and
//! were verified against the captured fixtures in issue #48.
//!
//! One capture runs at a time. It shares the running flag with the
//! INI-defined tooth/composite logger so the two paths cannot fight over the
//! ECU connection.

use crate::AppState;
use libretune_core::diagnostics::native_ms3::{
    decode_events, supports_signature, Ms3NativeLogger, Ms3NativeRecord, MS3_0601_16P_SIGNATURE,
    PAYLOAD_LEN,
};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};
use tauri::Emitter;

use super::tooth_logger::{CaptureStatus, LoggerRecord, RUNNING};

/// Native loggers are polled about once a second, matching TunerStudio's
/// observed cadence on the 2026-12-05 captures.
const POLL_INTERVAL: Duration = Duration::from_millis(1_000);

/// Give up on a silent engine after this many polls (~60 s).
const MAX_EMPTY_READS: u64 = 60;

/// Emit records in batches, like the INI-defined capture does.
const EMIT_BATCH: usize = 256;

/// One native logger as the frontend should present it.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeLoggerInfo {
    /// Stable name passed back to `start_native_ms3_capture`.
    pub name: &'static str,
    /// User-facing name.
    pub label: &'static str,
    /// MS3 serial table, e.g. `0xF0`.
    pub table: u8,
    /// `tooth`, `trigger`, `composite` or `sync-error`.
    pub kind: &'static str,
    /// Whether this logger has a fixture-backed payload layout.
    pub verified: bool,
}

/// The native loggers available for a definition signature.
///
/// Unknown firmware returns an empty list rather than inheriting the 1.6.2
/// layouts. Sync-error is listed with `verified = false` so the UI can show it
/// without offering a fake layout.
fn native_loggers_for_signature(signature: &str) -> Vec<NativeLoggerInfo> {
    if !supports_signature(signature) {
        return Vec::new();
    }

    Ms3NativeLogger::ALL
        .into_iter()
        .map(|logger| NativeLoggerInfo {
            name: logger.name(),
            label: logger.display_name(),
            table: logger.table_id(),
            kind: logger.name(),
            verified: logger.layout_verified(),
        })
        .collect()
}

/// Resolve a frontend logger name to a native logger.
fn logger_by_name(name: &str) -> Option<Ms3NativeLogger> {
    Ms3NativeLogger::ALL.into_iter().find(|logger| {
        logger.name().eq_ignore_ascii_case(name) || logger.display_name().eq_ignore_ascii_case(name)
    })
}

fn flag(value: bool) -> f64 {
    if value {
        1.0
    } else {
        0.0
    }
}

/// Map a native record onto the field names the frontend views already use.
///
/// `toothTime` is microseconds, as the Tooth view expects. `triggerTime`
/// carries the same interval so the Trigger view can use it directly. The
/// Composite view reads `toothTime`, `priLevel`, `secLevel` and `sync`.
fn record_fields(logger: Ms3NativeLogger, record: &Ms3NativeRecord) -> HashMap<String, f64> {
    let mut fields = HashMap::with_capacity(8);
    fields.insert("toothTime".to_string(), record.time_us as f64);
    fields.insert("triggerTime".to_string(), record.time_us as f64);
    fields.insert("slot".to_string(), record.slot as f64);
    fields.insert("sync".to_string(), flag(record.sync));
    fields.insert("trigger".to_string(), flag(record.trigger));
    fields.insert("priLevel".to_string(), flag(record.pri_level));
    fields.insert("secLevel".to_string(), flag(record.sec_level));
    if logger.has_buffer_marker() && record.slot == 0 {
        fields.insert("boundary".to_string(), 1.0);
    }
    fields
}

/// List the native MS3 loggers for the loaded definition.
///
/// Empty when no definition is loaded or the signature is not the captured
/// `MS3 Format 0601.16P`.
#[tauri::command]
pub async fn list_native_ms3_loggers(
    state: tauri::State<'_, AppState>,
) -> Result<Vec<NativeLoggerInfo>, String> {
    let definition = state.definition.lock().await;
    let Some(definition) = definition.as_ref() else {
        return Ok(Vec::new());
    };
    Ok(native_loggers_for_signature(&definition.signature))
}

/// Start a native MS3 logger capture and keep reading until
/// `stop_native_ms3_capture` is called or `max_seconds` elapses.
///
/// The first read is taken immediately; the later reads are paced at about
/// one per second. Zero-filled payloads and repeated payloads are treated as
/// "not ready" rather than as data.
#[tauri::command]
pub async fn start_native_ms3_capture(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    logger_name: String,
    max_seconds: Option<u64>,
) -> Result<CaptureStatus, String> {
    let logger = logger_by_name(&logger_name)
        .ok_or_else(|| format!("Unknown native MS3 logger '{logger_name}'"))?;

    if !logger.layout_verified() {
        return Err(format!(
            "{} has no verified layout: the only capture is a no-event, all-zero payload, \
             so a sync-loss fixture is still required",
            logger.display_name()
        ));
    }

    {
        let definition = state.definition.lock().await;
        let definition = definition.as_ref().ok_or("Definition not loaded")?;
        if !supports_signature(&definition.signature) {
            return Err(format!(
                "Native MS3 loggers require the '{MS3_0601_16P_SIGNATURE}' signature; \
                 this definition is '{}'",
                definition.signature
            ));
        }
    }

    if RUNNING.swap(true, Ordering::SeqCst) {
        return Err("A diagnostic capture is already running".into());
    }

    let result = run_capture(&app, &state, logger, max_seconds).await;
    RUNNING.store(false, Ordering::SeqCst);
    result
}

/// Ask a running native capture to finish. It stops after the read in flight.
#[tauri::command]
pub fn stop_native_ms3_capture() -> bool {
    RUNNING.swap(false, Ordering::SeqCst)
}

async fn run_capture(
    app: &tauri::AppHandle,
    state: &tauri::State<'_, AppState>,
    logger: Ms3NativeLogger,
    max_seconds: Option<u64>,
) -> Result<CaptureStatus, String> {
    let table = logger.table_id();
    let deadline = max_seconds.map(|seconds| Instant::now() + Duration::from_secs(seconds));
    let (mut records, mut reads, mut empty) = (0u64, 0u64, 0u64);
    let mut batch: Vec<LoggerRecord> = Vec::new();
    let mut note = None;
    let mut last_payload: Option<Vec<u8>> = None;
    let mut next_poll = Instant::now();

    tracing::info!(
        logger = logger.name(),
        table = format!("0x{table:02X}"),
        "native MS3 logger capture starting"
    );

    loop {
        if !RUNNING.load(Ordering::SeqCst) {
            break;
        }
        if deadline.is_some_and(|deadline| Instant::now() >= deadline) {
            note = Some(format!(
                "stopped at the {}s limit",
                max_seconds.unwrap_or(0)
            ));
            break;
        }

        let now = Instant::now();
        if now < next_poll {
            tokio::time::sleep(next_poll - now).await;
            if !RUNNING.load(Ordering::SeqCst) {
                break;
            }
        }
        next_poll = Instant::now() + POLL_INTERVAL;

        // Hold the connection only for the read, so realtime polling can run
        // between samples.
        let payload = {
            let mut connection = state.connection.lock().await;
            let connection = connection.as_mut().ok_or("Not connected to ECU")?;
            connection
                .read_table(0, table, 0, PAYLOAD_LEN as u16)
                .map_err(|error| {
                    format!("native logger read failed after {reads} reads: {error}")
                })?
        };
        reads += 1;

        if payload.iter().all(|&byte| byte == 0) {
            empty += 1;
            if records == 0 && empty > MAX_EMPTY_READS {
                note = Some(format!(
                    "no data after {empty} empty reads - is the engine running?"
                ));
                break;
            }
            continue;
        }

        if last_payload.as_deref() == Some(payload.as_slice()) {
            empty += 1;
            if records == 0 && empty > MAX_EMPTY_READS {
                note = Some("buffer stopped refilling - same data on every read".into());
                break;
            }
            continue;
        }
        last_payload = Some(payload);
        empty = 0;

        let payload = last_payload.as_deref().expect("payload was just stored");
        let decoded = decode_events(logger, payload)
            .map_err(|error| format!("native logger decode failed: {error}"))?;
        if decoded.is_empty() {
            empty += 1;
            continue;
        }

        for record in decoded {
            batch.push(LoggerRecord {
                index: records,
                fields: record_fields(logger, &record),
            });
            records += 1;
        }

        if batch.len() >= EMIT_BATCH {
            let _ = app.emit("tooth-log-records", &batch);
            batch.clear();
        }
    }

    if !batch.is_empty() {
        let _ = app.emit("tooth-log-records", &batch);
    }

    tracing::info!(
        logger = logger.name(),
        records,
        reads,
        empty_reads = empty,
        "native MS3 logger capture finished"
    );

    Ok(CaptureStatus {
        logger: logger.name().to_string(),
        records,
        reads,
        empty_reads: empty,
        running: false,
        note,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exact_signature_lists_all_four_native_loggers() {
        let loggers = native_loggers_for_signature(MS3_0601_16P_SIGNATURE);
        assert_eq!(loggers.len(), 4);
        assert_eq!(loggers[0].name, "tooth");
        assert_eq!(loggers[0].table, 0xF0);
        assert!(loggers[0].verified);
        assert_eq!(loggers[1].name, "trigger");
        assert_eq!(loggers[1].table, 0xF1);
        assert!(loggers[1].verified);
        assert_eq!(loggers[2].name, "composite");
        assert_eq!(loggers[2].table, 0xF2);
        assert!(loggers[2].verified);
        assert_eq!(loggers[3].name, "sync-error");
        assert_eq!(loggers[3].table, 0xF3);
        assert!(
            !loggers[3].verified,
            "sync-error has no fixture-backed layout yet"
        );
    }

    #[test]
    fn other_signatures_get_no_native_loggers() {
        assert!(native_loggers_for_signature("Speeduino 202501").is_empty());
        assert!(native_loggers_for_signature("MS3 Format 0601.16").is_empty());
    }

    #[test]
    fn logger_names_are_accepting_and_case_insensitive() {
        assert_eq!(logger_by_name("tooth"), Some(Ms3NativeLogger::Tooth));
        assert_eq!(logger_by_name("Tooth Logger"), Some(Ms3NativeLogger::Tooth));
        assert_eq!(
            logger_by_name("SYNC-ERROR"),
            Some(Ms3NativeLogger::SyncError)
        );
        assert_eq!(logger_by_name("not-a-logger"), None);
    }

    #[test]
    fn composite_marker_keeps_its_boundary_flag() {
        let marker = Ms3NativeRecord {
            slot: 0,
            time_us: 700_554,
            sync: true,
            trigger: false,
            pri_level: false,
            sec_level: false,
        };
        let fields = record_fields(Ms3NativeLogger::Composite, &marker);

        assert_eq!(fields["toothTime"], 700_554.0);
        assert_eq!(fields["sync"], 1.0);
        assert_eq!(fields["boundary"], 1.0);
        assert_eq!(fields["slot"], 0.0);

        let tooth = Ms3NativeRecord { slot: 1, ..marker };
        let fields = record_fields(Ms3NativeLogger::Tooth, &tooth);
        assert!(!fields.contains_key("boundary"));
    }

    #[test]
    fn flag_fields_are_zero_or_one() {
        let record = Ms3NativeRecord {
            slot: 4,
            time_us: 1_892,
            sync: true,
            trigger: true,
            pri_level: false,
            sec_level: true,
        };
        let fields = record_fields(Ms3NativeLogger::Trigger, &record);

        assert_eq!(fields["sync"], 1.0);
        assert_eq!(fields["trigger"], 1.0);
        assert_eq!(fields["priLevel"], 0.0);
        assert_eq!(fields["secLevel"], 1.0);
        assert_eq!(fields["triggerTime"], 1_892.0);
    }
}
