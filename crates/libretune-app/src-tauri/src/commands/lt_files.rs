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

/// Delete a v2 gauge or dashboard file. Refuses anything that is not a
/// `.ltgauge`/`.ltdash` so a UI bug can never remove an unrelated file.
#[tauri::command]
pub async fn lt_delete_file(path: String) -> Result<(), String> {
    let p = std::path::PathBuf::from(&path);
    let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("");
    if ext != "ltgauge" && ext != "ltdash" {
        return Err(format!("refusing to delete a non-v2 file: {path}"));
    }
    std::fs::remove_file(&p).map_err(|e| e.to_string())
}

/// Write an exported bundle / single gauge to a user-chosen path. The
/// extension guard keeps this from becoming a general-purpose file write
/// from the webview.
#[tauri::command]
pub async fn lt_write_text_file(path: String, contents: String) -> Result<(), String> {
    let p = std::path::PathBuf::from(&path);
    let ext = p
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    if !matches!(ext.as_str(), "ltgauge" | "ltdash" | "ltdashbundle" | "json") {
        return Err(format!(
            "refusing to write \"{path}\" — expected .ltgauge/.ltdash/.ltdashbundle/.json"
        ));
    }
    std::fs::write(&p, contents).map_err(|e| e.to_string())
}

/// Read an imported bundle / gauge file (any extension; read-only).
#[tauri::command]
pub async fn lt_read_text_file(path: String) -> Result<String, String> {
    std::fs::read_to_string(&path).map_err(|e| e.to_string())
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

/// One gauge file as returned by [`lt_library`].
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LtGaugeEntry {
    pub path: String,
    pub gauge: v2::model::GaugeFile,
}

/// One dashboard file as returned by [`lt_library`].
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LtDashEntry {
    pub name: String,
    pub path: String,
    pub dash: v2::model::DashFile,
}

/// The whole v2 gauge/dashboard library.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LtLibrary {
    pub gauges: Vec<LtGaugeEntry>,
    pub dashboards: Vec<LtDashEntry>,
    pub gauges_dir: String,
    pub dashboards_dir: String,
}

/// Ensure the v2 library exists (writing the defaults on first run),
/// then return every gauge and dashboard. Idempotent: existing files are
/// read back untouched, so user edits always win.
#[tauri::command]
pub async fn lt_library(app: tauri::AppHandle) -> Result<LtLibrary, String> {
    use std::fs;

    let dashboards_dir = crate::paths::get_dashboards_dir(&app);
    let gauges_dir = dashboards_dir.join("gauges");
    fs::create_dir_all(&gauges_dir).map_err(|e| e.to_string())?;

    let mut gauge_paths = list_files_with_ext(&gauges_dir, "ltgauge")?;
    if gauge_paths.is_empty() {
        for gauge in v2::default_gauges() {
            let path = gauges_dir.join(format!("{}.ltgauge", slug(&gauge.name)));
            v2::write_gauge_file(&path, &gauge).map_err(|e| e.to_string())?;
        }
        gauge_paths = list_files_with_ext(&gauges_dir, "ltgauge")?;
    }

    let mut dash_paths = list_files_with_ext(&dashboards_dir, "ltdash")?;
    if dash_paths.is_empty() {
        for dash in v2::default_dashboards() {
            let path = dashboards_dir.join(format!("{}.ltdash", slug(&dash.name)));
            v2::write_dash_file(&path, &dash).map_err(|e| e.to_string())?;
        }
        dash_paths = list_files_with_ext(&dashboards_dir, "ltdash")?;
    }

    let mut gauges = Vec::with_capacity(gauge_paths.len());
    for path in &gauge_paths {
        match v2::read_gauge_file(path) {
            Ok(gauge) => gauges.push(LtGaugeEntry {
                path: path.to_string_lossy().to_string(),
                gauge,
            }),
            Err(e) => eprintln!("[lt_library] skipping {}: {e}", path.display()),
        }
    }
    gauges.sort_by(|a, b| a.gauge.name.cmp(&b.gauge.name));

    let mut dashboards = Vec::with_capacity(dash_paths.len());
    for path in &dash_paths {
        match v2::read_dash_file(path) {
            Ok(dash) => dashboards.push(LtDashEntry {
                name: dash.name.clone(),
                path: path.to_string_lossy().to_string(),
                dash,
            }),
            Err(e) => eprintln!("[lt_library] skipping {}: {e}", path.display()),
        }
    }
    dashboards.sort_by(|a, b| a.name.cmp(&b.name));

    Ok(LtLibrary {
        gauges,
        dashboards,
        gauges_dir: gauges_dir.to_string_lossy().to_string(),
        dashboards_dir: dashboards_dir.to_string_lossy().to_string(),
    })
}

fn list_files_with_ext(
    dir: &std::path::Path,
    ext: &str,
) -> Result<Vec<std::path::PathBuf>, String> {
    let mut out = Vec::new();
    for entry in std::fs::read_dir(dir).map_err(|e| e.to_string())? {
        let path = entry.map_err(|e| e.to_string())?.path();
        if path.extension().and_then(|e| e.to_str()) == Some(ext) {
            out.push(path);
        }
    }
    out.sort();
    Ok(out)
}

/// Filesystem-safe lowercase slug for default file names.
fn slug(name: &str) -> String {
    let mut out = String::with_capacity(name.len());
    for ch in name.chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch.to_ascii_lowercase());
        } else if !out.ends_with('-') {
            out.push('-');
        }
    }
    let trimmed = out.trim_matches('-').to_string();
    if trimmed.is_empty() {
        "dashboard".to_string()
    } else {
        trimmed
    }
}
