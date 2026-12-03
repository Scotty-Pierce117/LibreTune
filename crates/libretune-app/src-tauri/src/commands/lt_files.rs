//! v2 gauge/dashboard file commands (`.ltgauge` / `.ltdash`, JSON).
//!
//! Thin, path-based wrappers around `libretune_core::dash::v2` — the model,
//! validation, and IO all live in the core crate so the engine package and
//! the AI tools consume the exact same implementation. The Phase-3
//! frontend swap and the Phase-6 AI tools call these; until then they are
//! the backend surface, registered and callable (backend-first per the
//! repo conventions).
//!
//! Nothing here touches the old TS-shaped dash model.

use std::path::PathBuf;

use libretune_core::dash::v2;
use serde::{Deserialize, Serialize};

/// Read and parse a `.ltgauge` file. Validation findings are returned
/// separately by [`ltgauge_validate`] — reading alone does not require
/// the file to be valid.
#[tauri::command]
pub async fn ltgauge_read(path: String) -> Result<v2::model::GaugeFile, String> {
    v2::read_gauge_file(&PathBuf::from(path)).map_err(|e| e.to_string())
}

/// Write a `.ltgauge` file atomically (temp file + rename).
#[tauri::command]
pub async fn ltgauge_write(path: String, gauge: v2::model::GaugeFile) -> Result<(), String> {
    v2::write_gauge_file(&PathBuf::from(path), &gauge).map_err(|e| e.to_string())
}

/// Validate a gauge (parsed or in-memory) and return every finding with
/// its field path — the same report the import path and the AI proposal
/// path enforce.
#[tauri::command]
pub async fn ltgauge_validate(gauge: v2::model::GaugeFile) -> Result<v2::ValidationReport, String> {
    Ok(v2::validate_gauge(&gauge))
}

/// Read and parse a `.ltdash` file.
#[tauri::command]
pub async fn ltdash_read(path: String) -> Result<v2::model::DashFile, String> {
    v2::read_dash_file(&PathBuf::from(path)).map_err(|e| e.to_string())
}

/// Write a `.ltdash` file atomically.
#[tauri::command]
pub async fn ltdash_write(path: String, dash: v2::model::DashFile) -> Result<(), String> {
    v2::write_dash_file(&PathBuf::from(path), &dash).map_err(|e| e.to_string())
}

/// Validate a dashboard and return every finding with its field path.
#[tauri::command]
pub async fn ltdash_validate(dash: v2::model::DashFile) -> Result<v2::ValidationReport, String> {
    Ok(v2::validate_dash(&dash))
}

/// Generate a fresh ULID — the frontend creates gauge ids through here so
/// new files are always reference-stable.
#[tauri::command]
pub async fn lt_new_id() -> Result<String, String> {
    Ok(v2::new_id())
}

/// Aggregate payload for [`lt_defaults`].
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LtDefaults {
    pub gauges: Vec<v2::model::GaugeFile>,
    pub dashboards: Vec<v2::model::DashFile>,
}

/// The default gauge library (8 gauges) and default dashboards
/// (Basic / Tuning / Racing) as v2 structures. Used by the Phase-3
/// frontend swap to (re)create the user's default files idempotently.
#[tauri::command]
pub async fn lt_defaults() -> Result<LtDefaults, String> {
    Ok(LtDefaults {
        gauges: v2::default_gauges(),
        dashboards: v2::default_dashboards(),
    })
}
