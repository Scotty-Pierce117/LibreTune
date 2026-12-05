//! Backend write gate shared by every live tune write and burn.
//!
//! Issue #49 added the engine-off guard. This module builds on it with the
//! definition/session/baseline gate from ADR 0002: a write is only allowed
//! when the connected ECU's signature is an **exact** match for the loaded
//! definition, the current session has been proven by a clean full read that
//! verifies every available page CRC, and the project holds a verified
//! immutable baseline.
//!
//! Two entry points, deliberately different:
//!
//! - [`require_write_allowed`] is the full guard (engine off, then target).
//!   Every ordinary tune write and burn uses this.
//! - [`require_write_target`] is only the definition/session/baseline part.
//!   AutoTune's recommendation apply and the AFR delay test write while the
//!   engine runs by design, so they must not consult the engine guard — but
//!   they still must target a proven ECU with a baseline.
//!
//! Demo mode and a disconnected app are exempt: the simulator has no real ECU
//! to protect, and offline tune-file edits are a supported workflow.

use crate::state::AppState;
use crate::SignatureMatchType;

/// The refusal used when a connected ECU's signature is not an exact match.
///
/// A partial match is intentionally a refusal too: the page map is
/// firmware-specific, so a near match can make both a read and a baseline
/// untrustworthy. Reads remain available; writes do not.
pub(crate) fn signature_mismatch_error(ecu_signature: &str, ini_signature: &str) -> String {
    format!(
        "ECU signature '{ecu_signature}' does not exactly match the loaded definition \
         '{ini_signature}'. Writes are disabled for this connection; reads are still allowed \
         and this visit is read-only."
    )
}

/// The refusal used when the current connection has not been proven.
pub(crate) fn unproven_error(ecu_signature: &str) -> String {
    format!(
        "The connection to ECU '{ecu_signature}' has not been proven against this definition. \
         A full read (sync_ecu_data) with every available page CRC verified is required before \
         writing."
    )
}

/// Require an exact definition match and a proven session.
///
/// Returns the definition signature the session was proven against. Used by
/// [`require_write_target`] and by the baseline writer, so the proof rules
/// cannot drift between the gate and the artifact it protects.
pub(crate) async fn exact_definition_and_proof(state: &AppState) -> Result<String, String> {
    let (ini_signature, ini_prefix) = {
        let def_guard = state.definition.lock().await;
        let def = def_guard.as_ref().ok_or("Definition not loaded")?;
        (def.signature.clone(), def.signature_prefix.clone())
    };

    let ecu_signature = {
        let conn_guard = state.connection.lock().await;
        conn_guard
            .as_ref()
            .and_then(|conn| conn.signature())
            .map(str::to_string)
            .ok_or("Not connected to ECU")?
    };

    if crate::commands::signature_helpers::compare_signatures_with_prefix(
        &ecu_signature,
        &ini_signature,
        ini_prefix.as_deref(),
    ) != SignatureMatchType::Exact
    {
        return Err(signature_mismatch_error(&ecu_signature, &ini_signature));
    }

    let proven = state.session_proven.lock().await.clone();
    if proven.as_deref() != Some(ini_signature.as_str()) {
        return Err(unproven_error(&ecu_signature));
    }

    Ok(ini_signature)
}

/// Require a write target: exact definition, proven session, verified
/// baseline. Does **not** consult the engine guard.
pub(crate) async fn require_write_target(state: &AppState) -> Result<(), String> {
    // The simulator has no real ECU to protect.
    if *state.demo_mode.lock().await {
        return Ok(());
    }

    // Offline tune-file edits stay allowed.
    {
        let conn_guard = state.connection.lock().await;
        if conn_guard.is_none() {
            return Ok(());
        }
    }

    exact_definition_and_proof(state).await?;
    crate::commands::baseline::verified_baseline(state).await?;
    Ok(())
}

/// Full live-write guard: engine off, then target (definition, session,
/// baseline).
pub(crate) async fn require_write_allowed(state: &AppState) -> Result<(), String> {
    crate::commands::engine_guard::require_engine_stopped(state).await?;
    require_write_target(state).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mismatch_error_names_both_signatures_and_read_only_status() {
        let err = signature_mismatch_error("ECU A", "INI B");
        assert!(err.contains("ECU A"), "{err}");
        assert!(err.contains("INI B"), "{err}");
        assert!(err.contains("does not exactly match"), "{err}");
        assert!(err.to_ascii_lowercase().contains("read-only"), "{err}");
        assert!(
            err.to_ascii_lowercase().contains("reads are still allowed"),
            "{err}"
        );
    }

    #[test]
    fn unproven_error_asks_for_a_full_read() {
        let err = unproven_error("ECU A");
        assert!(err.contains("has not been proven"), "{err}");
        assert!(err.to_ascii_lowercase().contains("sync_ecu_data"), "{err}");
        assert!(err.to_ascii_lowercase().contains("full read"), "{err}");
    }
}
