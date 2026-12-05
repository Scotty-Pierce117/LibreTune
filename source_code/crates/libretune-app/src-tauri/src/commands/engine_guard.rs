//! Engine-off guard shared by every live tune write and burn.
//!
//! The MS3 constraints (issue #32) require burns to happen engine-off, and
//! configuration writes must not happen with the engine running (#49). The UI
//! can warn, but the command layer is the only place that cannot be bypassed
//! by another frontend, the AI action tier or the MCP surface.
//!
//! The RPM decision is a pure function so it can be tested without a serial
//! port; [`require_engine_stopped`] only fetches the snapshot and applies the
//! exemptions.
//!
//! Deliberately **not** guarded: AutoTune's recommendation apply and the AFR
//! delay test. Both drive the engine on purpose while they write, and both are
//! user-initiated, so treating them as ordinary configuration writes would
//! break the feature. Demo mode is exempt because its "ECU" is a simulator.

use crate::state::AppState;
use std::collections::HashMap;

/// Decide whether a write is allowed from the current RPM.
///
/// `None` means there is no live RPM (no connection, or no stream): a quiet
/// ECU is the normal case for a write, so it is allowed. RPM arrives as a
/// float, so compare `> 0.0` rather than against an integer zero.
pub(crate) fn rpm_guard(rpm: Option<f64>) -> Result<(), String> {
    match rpm {
        Some(rpm) if rpm > 0.0 => Err(format!(
            "The engine is running ({rpm:.0} rpm). ECU writes and burns must be \
             done with the engine stopped (ignition on is fine)."
        )),
        _ => Ok(()),
    }
}

/// Pull `rpm` out of a realtime snapshot. Channel names are matched
/// case-insensitively because definitions use both `rpm` and `RPM`.
pub(crate) fn snapshot_rpm(snapshot: &HashMap<String, f64>) -> Option<f64> {
    snapshot
        .iter()
        .find(|(key, _)| key.eq_ignore_ascii_case("rpm"))
        .map(|(_, value)| *value)
}

/// Decide whether a write is allowed given the mode and the current RPM.
///
/// Demo mode is exempt: the connection is a simulator, so there is no engine
/// to protect and blocking edits would only break the demo.
pub(crate) fn engine_guard(demo_mode: bool, rpm: Option<f64>) -> Result<(), String> {
    if demo_mode {
        return Ok(());
    }
    rpm_guard(rpm)
}

/// Backend guard for every live tune write and burn.
pub(crate) async fn require_engine_stopped(state: &AppState) -> Result<(), String> {
    let demo_mode = *state.demo_mode.lock().await;
    if demo_mode {
        return engine_guard(true, None);
    }

    // No live stream means there is nothing running to protect; a quiet ECU
    // is the normal case for a write. A stale or failed poll must not block a
    // legitimate write either, so any error is treated as "unknown RPM".
    let Ok(snapshot) = crate::commands::realtime_get::realtime_snapshot_internal(state).await
    else {
        return engine_guard(false, None);
    };

    engine_guard(false, snapshot_rpm(&snapshot))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stopped_or_unknown_engine_is_allowed() {
        assert!(rpm_guard(Some(0.0)).is_ok());
        assert!(rpm_guard(None).is_ok());
    }

    #[test]
    fn running_engine_is_refused_with_the_rpm() {
        let err = rpm_guard(Some(2500.0)).expect_err("running engine must be refused");
        assert!(err.contains("2500"), "{err}");
        assert!(err.to_ascii_lowercase().contains("engine stopped"), "{err}");
    }

    #[test]
    fn demo_mode_is_exempt() {
        assert!(engine_guard(true, Some(3000.0)).is_ok());
        assert!(engine_guard(false, Some(3000.0)).is_err());
    }

    #[test]
    fn rpm_key_is_matched_case_insensitively() {
        let mut snapshot = HashMap::new();
        snapshot.insert("RPM".to_string(), 1200.0);
        assert_eq!(snapshot_rpm(&snapshot), Some(1200.0));
    }

    #[test]
    fn a_snapshot_without_rpm_is_unknown() {
        let mut snapshot = HashMap::new();
        snapshot.insert("map".to_string(), 100.0);
        assert_eq!(snapshot_rpm(&snapshot), None);
    }
}
