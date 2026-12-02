//! Tab-drag diagnostics.
//!
//! Cross-window tab drags depend on OS cursor positions, window rectangles and
//! event delivery that differ between machines. When a drag does something
//! other than what the resolver decided, this append-only log records every
//! input and decision so the user can send it along with the report.

use std::io::Write;
use tauri_plugin_opener::OpenerExt;

/// Keep the file small enough to paste into a bug report.
const MAX_LOG_BYTES: u64 = 2_000_000;

fn log_path(app: &tauri::AppHandle) -> std::path::PathBuf {
    crate::paths::get_app_data_dir(app).join("tab-drag.log")
}

#[tauri::command]
pub fn tab_drag_log_path(app: tauri::AppHandle) -> String {
    log_path(&app).to_string_lossy().to_string()
}

#[tauri::command]
pub fn append_tab_drag_log(app: tauri::AppHandle, lines: Vec<String>) {
    let path = log_path(&app);
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if path.metadata().map(|m| m.len()).unwrap_or(0) > MAX_LOG_BYTES {
        // Start over rather than growing without bound; the interesting part
        // is always the most recent drag.
        let _ = std::fs::write(&path, "LibreTune tab drag log (truncated)\n");
    }
    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
    {
        for line in lines {
            let _ = writeln!(file, "{line}");
        }
    }
}

/// Open the log in the system's default editor.
#[tauri::command]
pub fn open_tab_drag_log(app: tauri::AppHandle) -> Result<(), String> {
    let path = log_path(&app);
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if !path.exists() {
        let _ = std::fs::write(&path, "LibreTune tab drag log\n");
    }
    app.opener()
        .open_path(path.to_string_lossy().to_string(), None::<&str>)
        .map_err(|e| e.to_string())
}
