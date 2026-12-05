//! Cross-window tab ownership.
//!
//! A tab id may be shown in exactly one window. The frontend cannot enforce
//! that on its own: the main window has no idea which tabs the pop-outs hold,
//! so opening a table from the sidebar while it sits in a pop-out created a
//! second copy. The map lives here, where check-and-set is atomic.

use serde::Serialize;
use std::collections::HashMap;
use std::sync::Mutex;
use tauri::{Manager, State};

#[derive(Default)]
pub struct TabRegistry {
    /// tab id -> window label
    owners: Mutex<HashMap<String, String>>,
}

#[derive(Serialize)]
pub struct ClaimResult {
    /// True when `window` now owns the tab.
    pub ok: bool,
    /// The window that already owns it, when `ok` is false.
    pub owner: Option<String>,
}

impl TabRegistry {
    fn claim(&self, app: &tauri::AppHandle, tab_id: &str, window: &str) -> ClaimResult {
        let mut owners = self.owners.lock().expect("tab registry poisoned");
        if let Some(owner) = owners.get(tab_id).cloned() {
            // A stale owner (a window closed without releasing it) must not
            // lock the tab out for the rest of the session.
            if owner != window && app.get_webview_window(&owner).is_some() {
                return ClaimResult {
                    ok: false,
                    owner: Some(owner),
                };
            }
        }
        owners.insert(tab_id.to_string(), window.to_string());
        ClaimResult {
            ok: true,
            owner: None,
        }
    }
}

/// Claim a tab for a window. Returns the current owner when another live window
/// already shows it.
#[tauri::command]
pub fn claim_tab(
    app: tauri::AppHandle,
    registry: State<'_, TabRegistry>,
    tab_id: String,
    window: String,
) -> ClaimResult {
    registry.claim(&app, &tab_id, &window)
}

/// Give a tab back, but only if this window still owns it.
#[tauri::command]
pub fn release_tab(registry: State<'_, TabRegistry>, tab_id: String, window: String) {
    let mut owners = registry.owners.lock().expect("tab registry poisoned");
    if owners.get(&tab_id).is_some_and(|owner| owner == &window) {
        owners.remove(&tab_id);
    }
}

/// Release every tab a window holds. Called when a pop-out closes.
#[tauri::command]
pub fn release_window_tabs(registry: State<'_, TabRegistry>, window: String) {
    let mut owners = registry.owners.lock().expect("tab registry poisoned");
    owners.retain(|_, owner| owner != &window);
}

impl TabRegistry {
    /// Every live owner pair, dead windows filtered out.
    fn snapshot(&self, app: &tauri::AppHandle) -> std::collections::HashMap<String, String> {
        let owners = self.owners.lock().expect("tab registry poisoned");
        owners
            .iter()
            .filter(|(_, owner)| app.get_webview_window(owner).is_some())
            .map(|(tab, owner)| (tab.clone(), owner.clone()))
            .collect()
    }
}

/// Current tab -> window ownership, for windows that want to reconcile what
/// they are showing. Stale owners are dropped here as well as in `claim_tab`.
#[tauri::command]
pub fn tab_owners(
    app: tauri::AppHandle,
    registry: State<'_, TabRegistry>,
) -> std::collections::HashMap<String, String> {
    registry.snapshot(&app)
}
