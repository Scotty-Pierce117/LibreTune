//! Tune info & new tune commands.

use crate::state::AppState;
use libretune_core::tune::TuneFile;
use serde::Serialize;

#[derive(Serialize)]
pub struct TuneInfo {
    pub path: Option<String>,
    pub signature: String,
    /// The tune differs from the file on disk (a save would change it).
    pub modified: bool,
    /// Pages written to ECU RAM since the last burn. False when disconnected:
    /// there is no flash state to compare against.
    pub unburned: bool,
    pub has_tune: bool,
}

/// Gets information about the currently loaded tune.
///
/// Returns: TuneInfo with path, signature, and modification status
#[tauri::command]
pub async fn get_tune_info(state: tauri::State<'_, AppState>) -> Result<TuneInfo, String> {
    // Each lock is taken and released before the next. Holding several at once
    // here used to be invisible because none of them blocked, but the
    // connection lock below *can* be held across a serial write by an edit.
    let path = state
        .current_tune_path
        .lock()
        .await
        .as_ref()
        .map(|p| p.to_string_lossy().to_string());
    let signature = {
        let tune_guard = state.current_tune.lock().await;
        tune_guard.as_ref().map(|t| t.signature.clone())
    };
    let modified = *state.tune_modified.lock().await;
    let unburned = {
        let conn_guard = state.connection.lock().await;
        conn_guard
            .as_ref()
            .is_some_and(|conn| !conn.dirty_pages().is_empty())
    };

    match signature {
        Some(signature) => Ok(TuneInfo {
            path,
            signature,
            modified,
            unburned,
            has_tune: true,
        }),
        None => Ok(TuneInfo {
            path: None,
            signature: String::new(),
            modified: false,
            unburned: false,
            has_tune: false,
        }),
    }
}

#[tauri::command]
pub async fn new_tune(state: tauri::State<'_, AppState>) -> Result<(), String> {
    let def_guard = state.definition.lock().await;
    let signature = def_guard
        .as_ref()
        .map(|d| d.signature.clone())
        .unwrap_or_else(|| "Unknown".to_string());

    let tune = TuneFile::new(&signature);

    *state.current_tune.lock().await = Some(tune);
    *state.current_tune_path.lock().await = None;
    *state.tune_modified.lock().await = false;

    Ok(())
}
