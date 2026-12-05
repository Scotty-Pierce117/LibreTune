//! sync_ecu_data command (extracted from lib.rs).

use crate::commands::tune_apply::materialize_project_pages;
use crate::state::TuneMismatchSnapshot;
use crate::{set_conn_lock_holder, AppState, SyncProgress, SyncResult};
use libretune_core::tune::TuneFile;
use std::collections::{HashMap, HashSet};
use tauri::Emitter;

async fn snapshot_baseline_pages(state: &AppState) -> HashMap<u8, Vec<u8>> {
    let cache_guard = state.tune_cache.lock().await;
    if let Some(cache) = cache_guard.as_ref() {
        let mut snapshot = HashMap::new();
        for page in 0..cache.page_count() {
            if let Some(data) = cache.get_page(page) {
                snapshot.insert(page, data.to_vec());
            }
        }
        return snapshot;
    }
    HashMap::new()
}

/// Compare only non-empty pages that were successfully read from the ECU.
fn pages_with_differences(
    baseline: &HashMap<u8, Vec<u8>>,
    ecu: &HashMap<u8, Vec<u8>>,
    n_pages: u8,
    page_sizes: &[u32],
    runtime_pages: &HashSet<u8>,
) -> Vec<u8> {
    let mut diff_pages = Vec::new();
    for page_num in 0..n_pages {
        // Runtime pages are not tune state: the firmware owns them (trims,
        // port-usage counters) and rewrites them while the engine runs. A
        // difference there is expected and cannot be resolved by a burn.
        if runtime_pages.contains(&page_num) {
            continue;
        }
        let page_size = page_sizes.get(page_num as usize).copied().unwrap_or(0);
        if page_size == 0 {
            continue;
        }
        match (baseline.get(&page_num), ecu.get(&page_num)) {
            (Some(b), Some(e)) if b != e => diff_pages.push(page_num),
            (None, Some(_)) => diff_pages.push(page_num),
            // Missing ECU page (read failure) is not treated as a diff.
            _ => {}
        }
    }
    diff_pages
}

async fn restore_baseline_pages(state: &AppState, baseline: &HashMap<u8, Vec<u8>>) {
    {
        let mut cache_guard = state.tune_cache.lock().await;
        if let Some(cache) = cache_guard.as_mut() {
            for (page_num, data) in baseline {
                cache.load_page(*page_num, data.clone());
            }
        }
    }

    let signature = {
        let def_guard = state.definition.lock().await;
        def_guard
            .as_ref()
            .map(|d| d.signature.clone())
            .unwrap_or_default()
    };

    if !signature.is_empty() {
        let mut tune = TuneFile::new(&signature);
        for (page_num, data) in baseline {
            tune.pages.insert(*page_num, data.clone());
        }
        let mut tune_guard = state.current_tune.lock().await;
        *tune_guard = Some(tune);
    }
}

#[tauri::command]
pub async fn sync_ecu_data(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
) -> Result<SyncResult, String> {
    sync_ecu_data_internal(&state, Some(&app)).await
}

/// Testable sync body. `app` is optional so the command-layer tests can drive
/// a real simulator connection without building a Tauri app handle.
pub(crate) async fn sync_ecu_data_internal(
    state: &AppState,
    app: Option<&tauri::AppHandle>,
) -> Result<SyncResult, String> {
    // Get definition to know page sizes
    let def_guard = state.definition.lock().await;
    let def = def_guard.as_ref().ok_or("Definition not loaded")?;

    let signature = def.signature.clone();
    let signature_prefix = def.signature_prefix.clone();
    let n_pages = def.n_pages;
    let page_sizes: Vec<u32> = def.protocol.page_sizes.clone();
    let total_bytes: usize = page_sizes.iter().map(|&s| s as usize).sum();
    drop(def_guard);

    let was_modified = *state.tune_modified.lock().await;

    // Compare against the in-memory tune cache (authoritative editing state),
    // not the raw TuneFile which may have empty pages for MSQ-based projects.
    let baseline_pages = snapshot_baseline_pages(state).await;

    // Create new tune file
    let mut tune = TuneFile::new(&signature);
    let mut bytes_read: usize = 0;
    let mut pages_synced: u8 = 0;
    let mut pages_failed: u8 = 0;
    let mut errors: Vec<String> = Vec::new();
    let mut crc_verified_pages: HashSet<u8> = HashSet::new();
    let mut crc_capable_read_pages: usize = 0;

    for page in 0..n_pages {
        let page_size = page_sizes.get(page as usize).copied().unwrap_or(0);

        // Emit progress
        let progress = SyncProgress {
            current_page: page,
            total_pages: n_pages,
            bytes_read,
            total_bytes,
            complete: false,
            failed_page: None,
        };
        let _ = app.map(|app| app.emit("sync:progress", &progress));

        if page_size == 0 {
            pages_synced += 1;
            tune.pages.insert(page, vec![]);
            {
                let mut cache_guard = state.tune_cache.lock().await;
                if let Some(cache) = cache_guard.as_mut() {
                    cache.load_page(page, vec![]);
                }
            }
            continue;
        }

        // Read page data - wrapped in error handling for resilience
        let page_num = page;
        set_conn_lock_holder("sync_ecu_data");
        let mut conn_guard = state.connection.lock().await;
        let conn = match conn_guard.as_mut() {
            Some(c) => c,
            None => {
                set_conn_lock_holder("(none)");
                errors.push(format!("Page {}: Not connected", page_num));
                pages_failed += 1;
                continue;
            }
        };

        // Try to read page - continue on failure
        match conn.read_page(page_num) {
            Ok(page_data) => {
                // Prove the page, not just the link: ask the ECU for its own
                // CRC32 and compare it with the bytes that just arrived. A
                // mismatch is a failed page, not a cached one.
                let crc_ok = if conn.supports_page_crc(page_num) {
                    crc_capable_read_pages += 1;
                    match conn.verify_page_crc(page_num, &page_data) {
                        Ok(()) => {
                            crc_verified_pages.insert(page_num);
                            true
                        }
                        Err(e) => {
                            let error_msg =
                                format!("Page {}: CRC verification failed: {}", page_num, e);
                            eprintln!("[WARN] sync_ecu_data: {}", error_msg);
                            errors.push(error_msg);
                            pages_failed += 1;
                            false
                        }
                    }
                } else {
                    // Read, but recorded as not CRC-verified; the page is still
                    // useful for the tune, but it cannot stand alone as proof
                    // on a definition that declares no CRC command.
                    true
                };

                if crc_ok {
                    bytes_read += page_data.len();
                    pages_synced += 1;

                    // Store in TuneFile
                    tune.pages.insert(page_num, page_data.clone());

                    // Also populate TuneCache
                    {
                        let mut cache_guard = state.tune_cache.lock().await;
                        if let Some(cache) = cache_guard.as_mut() {
                            cache.load_page(page_num, page_data);
                        }
                    }
                } else {
                    let progress = SyncProgress {
                        current_page: page,
                        total_pages: n_pages,
                        bytes_read,
                        total_bytes,
                        complete: false,
                        failed_page: Some(page_num),
                    };
                    let _ = app.map(|app| app.emit("sync:progress", &progress));
                }
            }
            Err(e) => {
                let error_msg = format!("Page {}: {}", page_num, e);
                eprintln!("[WARN] sync_ecu_data: {}", error_msg);
                errors.push(error_msg);
                pages_failed += 1;

                // Emit progress with failed page indicator
                let progress = SyncProgress {
                    current_page: page,
                    total_pages: n_pages,
                    bytes_read,
                    total_bytes,
                    complete: false,
                    failed_page: Some(page_num),
                };
                let _ = app.map(|app| app.emit("sync:progress", &progress));
            }
        }

        drop(conn_guard);
        set_conn_lock_holder("(none)");
    }

    // Prove the session. This is deliberately a full-read + per-page CRC proof
    // where the definition exposes page CRCs, never a write test: the page map
    // is only trustworthy when the ECU itself confirms every page it handed
    // over. A definition that declares no page CRC has nothing to compare, so
    // the clean full read is the proof and the baseline records `crc_verified`
    // false for those pages.
    let ecu_signature = {
        let conn_guard = state.connection.lock().await;
        conn_guard
            .as_ref()
            .and_then(|conn| conn.signature())
            .map(str::to_string)
    };
    let signature_is_exact = ecu_signature.as_deref().is_some_and(|ecu| {
        crate::commands::signature_helpers::compare_signatures_with_prefix(
            ecu,
            &signature,
            signature_prefix.as_deref(),
        ) == crate::SignatureMatchType::Exact
    });

    // Zero CRC-capable pages is vacuously "complete": a definition without a
    // page-CRC command is proven by the clean full read above, not by a
    // comparison it never made. Every CRC it does expose must still match.
    let crc_proof_complete = crc_verified_pages.len() == crc_capable_read_pages;
    if pages_failed == 0 && signature_is_exact && crc_proof_complete {
        *state.session_proven.lock().await = Some(signature.clone());

        // Capture from the pages just read — a second full ECU read would
        // double the cost of a connect for no new information. The read proof
        // is independent of the baseline: if capture fails, the session stays
        // proven and the first write surfaces the baseline error rather than a
        // misleading "not proven" one.
        if let Err(e) =
            crate::commands::baseline::write_baseline(state, &tune.pages, &crc_verified_pages).await
        {
            eprintln!("[WARN] sync_ecu_data: baseline capture failed: {e}");
        }
    } else {
        *state.session_proven.lock().await = None;
    }

    // Uninitialized resizable-table size scalars (0 / below INI min) → INI defaultValue.
    // Without this, connected VE opens as 1×1 while TunerStudio shows the full default square.
    let size_scalars_patched = {
        let def_guard = state.definition.lock().await;
        if let Some(def) = def_guard.as_ref() {
            libretune_core::dynamic_table::patch_invalid_size_scalars(def, &mut tune.pages)
        } else {
            0
        }
    };
    if size_scalars_patched > 0 {
        let mut cache_guard = state.tune_cache.lock().await;
        if let Some(cache) = cache_guard.as_mut() {
            for (page_num, page_data) in &tune.pages {
                cache.load_page(*page_num, page_data.clone());
            }
        }
        *state.tune_modified.lock().await = true;
    }

    // Store tune file in state (even if partial)
    let ecu_tune = tune.clone();
    {
        let mut tune_guard = state.current_tune.lock().await;
        *tune_guard = Some(tune);
    }

    // Emit complete
    let progress = SyncProgress {
        current_page: n_pages,
        total_pages: n_pages,
        bytes_read,
        total_bytes,
        complete: true,
        failed_page: None,
    };
    let _ = app.map(|app| app.emit("sync:progress", &progress));

    // Project side for compare/write must be ECU base + MSQ constants — never the
    // zero-padded cache from Load Tune (that would look like hundreds of fake diffs
    // and corrupt the ECU if written).
    let project_msq = {
        let project_guard = state.current_project.lock().await;
        project_guard.as_ref().and_then(|project| {
            let path = project.current_tune_path();
            if path.exists() {
                TuneFile::load(&path).ok()
            } else {
                None
            }
        })
    };

    let (project_pages, runtime_pages) = {
        let mut def_guard = state.definition.lock().await;
        match def_guard.as_mut() {
            Some(def) => {
                let pages = match project_msq.as_ref() {
                    Some(msq) => materialize_project_pages(def, msq, &ecu_tune.pages),
                    None => baseline_pages.clone(),
                };
                (pages, def.non_burnable_pages())
            }
            None => (baseline_pages.clone(), HashSet::new()),
        }
    };

    let diff_pages = pages_with_differences(
        &project_pages,
        &ecu_tune.pages,
        n_pages,
        &page_sizes,
        &runtime_pages,
    );
    let should_emit_mismatch = pages_failed == 0 && !diff_pages.is_empty();

    if should_emit_mismatch {
        let project_page_nums: Vec<u8> = project_pages.keys().copied().collect();
        let ecu_page_nums: Vec<u8> = ecu_tune.pages.keys().copied().collect();
        {
            let mut snapshot_guard = state.tune_mismatch_snapshot.lock().await;
            *snapshot_guard = Some(TuneMismatchSnapshot {
                project_pages: project_pages.clone(),
                ecu_pages: ecu_tune.pages.clone(),
            });
        }
        // Keep UI on the project tune until the user resolves the wizard.
        {
            let mut cache_guard = state.tune_cache.lock().await;
            if let Some(cache) = cache_guard.as_mut() {
                for (page_num, page_data) in &project_pages {
                    cache.load_page(*page_num, page_data.clone());
                }
            }
        }
        {
            let mut tune = TuneFile::new(&signature);
            if let Some(msq) = &project_msq {
                tune.constants = msq.constants.clone();
            }
            for (page_num, page_data) in &project_pages {
                tune.pages.insert(*page_num, page_data.clone());
            }
            *state.current_tune.lock().await = Some(tune);
        }
        let _ = app.map(|app| {
            app.emit(
                "tune:mismatch",
                &serde_json::json!({
                    "ecu_pages": ecu_page_nums,
                    "project_pages": project_page_nums,
                    "diff_pages": diff_pages,
                }),
            )
        });
        eprintln!(
            "[INFO] sync_ecu_data: tune mismatch on page(s) {:?} of {}",
            diff_pages, n_pages
        );
    } else if pages_failed > 0 && !was_modified {
        // Partial read with no local edits — restore pre-sync cache instead of leaving drift.
        restore_baseline_pages(state, &baseline_pages).await;
        *state.tune_mismatch_snapshot.lock().await = None;
    } else if pages_failed == 0 {
        // Keep dirty if we repaired size scalars — user should burn once to persist.
        if size_scalars_patched == 0 {
            *state.tune_modified.lock().await = false;
        }
        *state.tune_mismatch_snapshot.lock().await = None;
        // Keep cache as ECU pages (authoritative after a clean match).
        {
            let mut cache_guard = state.tune_cache.lock().await;
            if let Some(cache) = cache_guard.as_mut() {
                for (page_num, page_data) in &ecu_tune.pages {
                    cache.load_page(*page_num, page_data.clone());
                }
            }
        }
    }

    // Log detailed errors for debugging
    if !errors.is_empty() {
        eprintln!(
            "[WARN] sync_ecu_data completed with {} errors:",
            errors.len()
        );
        for err in &errors {
            eprintln!("  - {}", err);
        }
    }

    // Page data from the ECU is the other source of the constants that
    // `{expression}` scales depend on (e.g. `algorithm` feeding
    // `{fuelLoadRes}`), so resolve them here too — connecting to an ECU
    // without loading a tune file must not leave load axes on the 1.0
    // parse-time fallback.
    crate::commands::load_tune::resolve_scales_from_tune(state).await;

    if pages_failed == 0 {
        let _ = app.map(|app| app.emit("tune:loaded", "ecu-sync"));
    }

    Ok(SyncResult {
        success: pages_failed == 0,
        pages_synced,
        pages_failed,
        total_pages: n_pages,
        errors,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pages_with_differences_detects_mismatch() {
        let mut baseline = HashMap::new();
        baseline.insert(0, vec![1, 2, 3]);
        let mut ecu = HashMap::new();
        ecu.insert(0, vec![1, 2, 4]);
        assert_eq!(
            pages_with_differences(&baseline, &ecu, 2, &[3, 0], &HashSet::new()),
            vec![0]
        );
    }

    #[test]
    fn pages_with_differences_ignores_matching_pages() {
        let mut baseline = HashMap::new();
        baseline.insert(0, vec![1, 2, 3]);
        baseline.insert(1, vec![9, 9]);
        let mut ecu = HashMap::new();
        ecu.insert(0, vec![1, 2, 3]);
        ecu.insert(1, vec![9, 9]);
        assert!(pages_with_differences(&baseline, &ecu, 2, &[3, 2], &HashSet::new()).is_empty());
    }

    #[test]
    fn pages_with_differences_ignores_failed_ecu_reads() {
        let mut baseline = HashMap::new();
        baseline.insert(0, vec![1, 2, 3]);
        baseline.insert(1, vec![9, 9]);
        let mut ecu = HashMap::new();
        ecu.insert(0, vec![1, 2, 3]);
        assert!(pages_with_differences(&baseline, &ecu, 2, &[3, 2], &HashSet::new()).is_empty());
    }

    #[test]
    fn pages_with_differences_skips_zero_size_pages() {
        let mut baseline = HashMap::new();
        baseline.insert(0, vec![]);
        baseline.insert(1, vec![1]);
        let mut ecu = HashMap::new();
        ecu.insert(1, vec![2]);
        assert_eq!(
            pages_with_differences(&baseline, &ecu, 2, &[0, 1], &HashSet::new()),
            vec![1]
        );
    }

    /// MS3's page 16 is RAM-only (long-term trims and port-usage counters) and
    /// is declared with an empty `burnCommand`. It changes while the engine
    /// runs, so treating it as a tune difference popped the Difference Report
    /// on every connect even when the tune matched.
    #[test]
    fn pages_with_differences_ignores_runtime_pages() {
        let mut baseline = HashMap::new();
        baseline.insert(0, vec![1, 2, 3]);
        baseline.insert(1, vec![0; 8]);
        let mut ecu = HashMap::new();
        ecu.insert(0, vec![1, 2, 3]);
        ecu.insert(1, vec![9; 8]); // firmware-owned counters moved

        let mut runtime = HashSet::new();
        runtime.insert(1);
        assert!(pages_with_differences(&baseline, &ecu, 2, &[3, 8], &runtime).is_empty());
    }
}
