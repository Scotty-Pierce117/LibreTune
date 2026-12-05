//! Immutable per-project ECU baseline (ADR 0002).
//!
//! A baseline is the raw pages read from the ECU during a proven session,
//! stored beside their per-page CRC32s so a restore can be checked
//! byte-for-byte. It lives under `<project>/baseline/`:
//!
//! - `pages.bin` — every page concatenated in page order
//! - `manifest.json` — signature, capture time, slices and CRCs
//!
//! It is **not** a restore point. Restore points are user-initiated,
//! replaceable snapshots; this baseline is captured once and never
//! overwritten while it still verifies. If the dump or manifest is missing,
//! corrupt or for another definition, [`verified_baseline`] refuses it.
//!
//! The baseline is captured from the pages `sync_ecu_data` already read, so a
//! connect never pays for a second full ECU read.

use crate::state::AppState;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

pub(crate) const BASELINE_DIR: &str = "baseline";
pub(crate) const MANIFEST_FILE: &str = "manifest.json";
pub(crate) const DUMP_FILE: &str = "pages.bin";

/// On-disk description of a project's immutable ECU baseline.
///
/// Stored as `baseline/manifest.json`; the page bytes it slices live in
/// `baseline/pages.bin`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct BaselineManifest {
    /// Manifest schema version. Currently `1`.
    pub version: u32,
    /// Definition signature the dump was captured against.
    pub signature: String,
    /// Capture time in RFC3339 form.
    pub captured_at: String,
    /// Dump filename, relative to this manifest (`pages.bin`).
    pub dump: String,
    /// True only after the dump was read back byte-for-byte at capture time.
    pub read_back_verified: bool,
    /// One entry per page, in ascending page order.
    pub pages: Vec<BaselinePage>,
}

/// Where one ECU page lives in the baseline dump and what it hashes to.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct BaselinePage {
    /// Logical page number.
    pub page: u8,
    /// Byte offset of this page in the dump.
    pub offset: u64,
    /// Length of this page in bytes.
    pub len: usize,
    /// CRC32 of exactly `pages.bin[offset..offset + len]`.
    pub crc32: u32,
    /// Whether the ECU itself confirmed this page's CRC during capture.
    pub crc_verified: bool,
}

fn baseline_dir(project_path: &Path) -> PathBuf {
    project_path.join(BASELINE_DIR)
}

fn manifest_path(project_path: &Path) -> PathBuf {
    baseline_dir(project_path).join(MANIFEST_FILE)
}

fn dump_path(project_path: &Path) -> PathBuf {
    baseline_dir(project_path).join(DUMP_FILE)
}

async fn open_project_path(state: &AppState) -> Result<PathBuf, String> {
    let project_guard = state.current_project.lock().await;
    project_guard
        .as_ref()
        .map(|project| project.path.clone())
        .ok_or_else(|| {
            format!(
                "No project is open. A verified baseline lives under \
                 <project>/{}.",
                BASELINE_DIR
            )
        })
}

/// Capture a baseline from pages that were just read.
///
/// Refuses without an open project, an exact definition match and a proven
/// session. A baseline that still verifies for the loaded definition is
/// returned unchanged; one captured under another signature is replaced.
pub(crate) async fn write_baseline(
    state: &AppState,
    pages: &HashMap<u8, Vec<u8>>,
    crc_verified_pages: &HashSet<u8>,
) -> Result<BaselineManifest, String> {
    let signature = crate::commands::write_guard::exact_definition_and_proof(state).await?;
    let n_pages = {
        let def_guard = state.definition.lock().await;
        let def = def_guard.as_ref().ok_or("Definition not loaded")?;
        usize::from(def.n_pages)
    };
    let project_path = open_project_path(state).await?;

    // Immutability is per definition: never overwrite a baseline that still
    // verifies for the loaded signature and page map. A baseline captured under
    // another signature does not verify here, so a deliberate definition change
    // can capture a new one instead of being locked out of writing forever.
    if let Ok(existing) = verified_baseline_at(&project_path, Some(&signature), Some(n_pages)) {
        return Ok(existing);
    }

    write_baseline_at(&project_path, &signature, pages, crc_verified_pages)
}

/// Re-read a project's manifest and dump, and verify both.
///
/// The manifest must be marked read-back verified, must name the loaded
/// definition's signature, and every page slice must hash to its recorded
/// CRC32.
pub(crate) async fn verified_baseline(state: &AppState) -> Result<BaselineManifest, String> {
    let (signature, n_pages) = {
        let def_guard = state.definition.lock().await;
        let def = def_guard.as_ref().ok_or("Definition not loaded")?;
        (def.signature.clone(), def.n_pages as usize)
    };

    let project_path = open_project_path(state).await?;

    verified_baseline_at(&project_path, Some(&signature), Some(n_pages))
}

/// Read every page from the live ECU, verify each CRC-capable page, then
/// write the baseline. Thin wrapper for the `capture_baseline` command; the
/// normal path captures from the pages `sync_ecu_data` just read.
pub(crate) async fn capture_baseline_internal(
    state: &AppState,
) -> Result<BaselineManifest, String> {
    crate::commands::write_guard::exact_definition_and_proof(state).await?;

    // Return an already-valid baseline without touching the ECU again.
    if let Ok(existing) = verified_baseline(state).await {
        return Ok(existing);
    }

    let (n_pages, page_sizes) = {
        let def_guard = state.definition.lock().await;
        let def = def_guard.as_ref().ok_or("Definition not loaded")?;
        (def.n_pages, def.protocol.page_sizes.clone())
    };

    let mut pages = HashMap::new();
    let mut crc_verified_pages = HashSet::new();
    {
        let mut conn_guard = state.connection.lock().await;
        let conn = conn_guard.as_mut().ok_or("Not connected to ECU")?;

        for page in 0..n_pages {
            let page_size = page_sizes.get(page as usize).copied().unwrap_or(0);
            if page_size == 0 {
                pages.insert(page, Vec::new());
                continue;
            }

            let data = conn
                .read_page(page)
                .map_err(|e| format!("Baseline read of page {page} failed: {e}"))?;

            if conn.supports_page_crc(page) {
                conn.verify_page_crc(page, &data)
                    .map_err(|e| format!("Baseline page {page} failed CRC verification: {e}"))?;
                crc_verified_pages.insert(page);
            }

            pages.insert(page, data);
        }
    }

    write_baseline(state, &pages, &crc_verified_pages).await
}

/// Tauri surface for capturing a fresh baseline. No UI work is required by
/// this ticket; the gate error is the user-visible surface.
#[tauri::command]
pub async fn capture_baseline(
    state: tauri::State<'_, AppState>,
) -> Result<BaselineManifest, String> {
    capture_baseline_internal(&state).await
}

fn write_baseline_at(
    project_path: &Path,
    signature: &str,
    pages: &HashMap<u8, Vec<u8>>,
    crc_verified_pages: &HashSet<u8>,
) -> Result<BaselineManifest, String> {
    let dir = baseline_dir(project_path);
    let dump = dump_path(project_path);
    let tmp = dir.join(format!("{DUMP_FILE}.tmp"));
    let manifest_file = manifest_path(project_path);

    fs::create_dir_all(&dir)
        .map_err(|e| format!("Could not create baseline directory {}: {e}", dir.display()))?;

    let mut page_numbers: Vec<u8> = pages.keys().copied().collect();
    page_numbers.sort_unstable();

    let mut dump_bytes = Vec::new();
    let mut entries = Vec::with_capacity(page_numbers.len());
    for page in page_numbers {
        let data = &pages[&page];
        let offset = dump_bytes.len() as u64;
        entries.push(BaselinePage {
            page,
            offset,
            len: data.len(),
            crc32: crc32fast::hash(data),
            crc_verified: crc_verified_pages.contains(&page),
        });
        dump_bytes.extend_from_slice(data);
    }

    if let Err(e) = fs::write(&tmp, &dump_bytes) {
        remove_file_if_exists(&tmp);
        return Err(format!(
            "Failed to write baseline dump {}: {e}",
            tmp.display()
        ));
    }

    // Read back and compare before the file is allowed to become the baseline.
    let read_back = match fs::read(&tmp) {
        Ok(bytes) => bytes,
        Err(e) => {
            remove_file_if_exists(&tmp);
            return Err(format!(
                "Failed to read back baseline dump {}: {e}",
                tmp.display()
            ));
        }
    };
    if read_back != dump_bytes {
        remove_file_if_exists(&tmp);
        return Err(format!(
            "Baseline dump {} did not read back byte-for-byte",
            tmp.display()
        ));
    }

    // Windows will not rename over an existing file. Any existing dump that
    // reached this point did not verify, so it is safe to replace it.
    if dump.exists() {
        if let Err(e) = fs::remove_file(&dump) {
            remove_file_if_exists(&tmp);
            return Err(format!(
                "Could not replace unverified baseline dump {}: {e}",
                dump.display()
            ));
        }
    }
    if let Err(e) = fs::rename(&tmp, &dump) {
        remove_file_if_exists(&tmp);
        return Err(format!(
            "Could not install baseline dump {}: {e}",
            dump.display()
        ));
    }

    let manifest = BaselineManifest {
        version: 1,
        signature: signature.to_string(),
        captured_at: chrono::Utc::now().to_rfc3339(),
        dump: DUMP_FILE.to_string(),
        read_back_verified: true,
        pages: entries,
    };

    let manifest_json = match serde_json::to_vec_pretty(&manifest) {
        Ok(json) => json,
        Err(e) => {
            cleanup_baseline_files(&tmp, &dump, &manifest_file);
            return Err(format!(
                "Could not encode baseline manifest {}: {e}",
                manifest_file.display()
            ));
        }
    };

    // The manifest goes last: a dump without a manifest is not a baseline.
    if let Err(e) = fs::write(&manifest_file, manifest_json) {
        cleanup_baseline_files(&tmp, &dump, &manifest_file);
        return Err(format!(
            "Failed to write baseline manifest {}: {e}",
            manifest_file.display()
        ));
    }

    Ok(manifest)
}

fn verified_baseline_at(
    project_path: &Path,
    expected_signature: Option<&str>,
    expected_pages: Option<usize>,
) -> Result<BaselineManifest, String> {
    let manifest_file = manifest_path(project_path);
    let manifest_bytes = fs::read(&manifest_file).map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            format!(
                "No verified baseline manifest at {}.",
                manifest_file.display()
            )
        } else {
            format!(
                "Baseline manifest at {} could not be read: {e}",
                manifest_file.display()
            )
        }
    })?;

    let manifest: BaselineManifest = serde_json::from_slice(&manifest_bytes).map_err(|e| {
        format!(
            "Baseline manifest at {} is corrupt: {e}",
            manifest_file.display()
        )
    })?;

    if !manifest.read_back_verified {
        return Err(format!(
            "Baseline manifest at {} is not marked read-back verified.",
            manifest_file.display()
        ));
    }

    if let Some(signature) = expected_signature {
        if manifest.signature != signature {
            return Err(format!(
                "Baseline manifest at {} is for signature '{}', not the loaded definition '{}'.",
                manifest_file.display(),
                manifest.signature,
                signature
            ));
        }
    }

    if manifest.pages.is_empty() {
        return Err(format!(
            "Baseline manifest at {} has no page entries.",
            manifest_file.display()
        ));
    }

    if let Some(expected) = expected_pages {
        if manifest.pages.len() != expected {
            return Err(format!(
                "Baseline manifest at {} covers {} pages, expected {expected}.",
                manifest_file.display(),
                manifest.pages.len()
            ));
        }
    }

    let dump_file = baseline_dir(project_path).join(&manifest.dump);
    let dump_bytes = fs::read(&dump_file).map_err(|e| {
        format!(
            "Baseline dump at {} could not be read: {e}",
            dump_file.display()
        )
    })?;

    let mut expected_offset = 0u64;
    for (index, page) in manifest.pages.iter().enumerate() {
        if page.page as usize != index {
            return Err(format!(
                "Baseline manifest at {} has a non-contiguous page list (entry {index} is page {}).",
                manifest_file.display(),
                page.page
            ));
        }

        let end = page.offset.checked_add(page.len as u64).ok_or_else(|| {
            format!(
                "Baseline manifest at {} has an out-of-range slice for page {}.",
                manifest_file.display(),
                page.page
            )
        })?;
        if page.offset != expected_offset {
            return Err(format!(
                "Baseline manifest at {} has a non-contiguous slice for page {}.",
                manifest_file.display(),
                page.page
            ));
        }
        let slice = dump_bytes
            .get(page.offset as usize..end as usize)
            .ok_or_else(|| {
                format!(
                    "Baseline dump at {} is truncated for page {}.",
                    dump_file.display(),
                    page.page
                )
            })?;

        if crc32fast::hash(slice) != page.crc32 {
            return Err(format!(
                "Baseline dump at {} does not match its manifest: page {} CRC32 mismatch.",
                dump_file.display(),
                page.page
            ));
        }

        expected_offset = end;
    }

    if expected_offset != dump_bytes.len() as u64 {
        return Err(format!(
            "Baseline dump at {} does not match its manifest length.",
            dump_file.display()
        ));
    }

    Ok(manifest)
}

fn cleanup_baseline_files(tmp: &Path, dump: &Path, manifest: &Path) {
    remove_file_if_exists(tmp);
    remove_file_if_exists(dump);
    remove_file_if_exists(manifest);
}

fn remove_file_if_exists(path: &Path) {
    let _ = fs::remove_file(path);
}
