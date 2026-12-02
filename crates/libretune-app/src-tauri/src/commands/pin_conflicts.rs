//! Pin assignment conflict checks (pre-burn / before pin constant writes).

use crate::commands::constant_values::read_constant_from_cache_or_tune;
use crate::AppState;
use libretune_core::ini::expression::{evaluate, Parser};
use libretune_core::ini::{DialogComponent, EcuDefinition};
use libretune_core::pin_conflict::{
    conflict_if_assigning, detect_pin_conflicts, PinConflictReport,
};
use libretune_core::tune::TuneFile;
use std::collections::HashMap;

/// Constants the INI itself says are switched off, and whose pin therefore
/// means nothing.
///
/// A pin selector holds a value whether or not its feature is enabled, and the
/// unused ones sit on defaults that collide by construction: on a stock
/// Speeduino tune the sixteen `Auxin*` selectors share two analog pins, and
/// `knock_pin` sits on the same pin as `ignBypassPin` while knock detection is
/// off. Reporting those as conflicts made the pre-burn check cry wolf on every
/// burn of an unmodified tune — which teaches people to click through the one
/// warning that might be real.
///
/// The INI already knows: each pin field carries the condition under which it
/// applies (`field = "Knock Pin", knock_pin, { knock_mode }`). A constant whose
/// condition evaluates false is not claiming its pin.
///
/// An unparseable or unevaluatable condition keeps the constant in the scan:
/// a missed conflict is worse than a spurious one.
fn disabled_pin_constants(def: &EcuDefinition, tune: Option<&TuneFile>) -> HashMap<String, bool> {
    let context = crate::commands::string_context::numeric_context_from_tune_def(tune, Some(def));
    let mut out = HashMap::new();

    for dialog in def.dialogs.values() {
        for component in &dialog.components {
            let DialogComponent::Field {
                name,
                visibility_condition,
                enabled_condition,
                ..
            } = component
            else {
                continue;
            };
            let Some(cond) = enabled_condition.as_ref().or(visibility_condition.as_ref()) else {
                // Unconditionally shown: live, whatever else the INI says.
                *out.entry(name.clone()).or_insert(false) = true;
                continue;
            };
            let enabled = Parser::new(cond)
                .parse()
                .ok()
                .and_then(|expr| evaluate(&expr, &context, None).ok())
                .map(|v| v.as_bool())
                .unwrap_or(true);
            // A constant can appear in more than one dialog; enabled anywhere
            // means it is live.
            *out.entry(name.clone()).or_insert(false) |= enabled;
        }
    }

    // A pin selector that no dialog, table or curve references cannot be
    // assigned from the UI at all: its value is just whatever the page layout
    // left there. MS3 keeps the outputs of the (commented-out) second dome
    // channel in its page — `boost_dome_outputs_fill2` / `empty2` — while the
    // feature, its enable constant and its dialogs are all absent, and those
    // defaults sit on the same pins as channel 1. Counting them raised a "pin
    // assignment conflict" on every burn of an unmodified MS3 tune, which
    // TunerStudio burns without complaint and the firmware accepts; a warning
    // that fires on a stock tune is how a real one gets clicked through.
    let mut referenced: std::collections::HashSet<&str> = std::collections::HashSet::new();
    for table in def.tables.values() {
        referenced.insert(table.name.as_str());
        referenced.insert(table.map.as_str());
        referenced.insert(table.x_bins.as_str());
        if let Some(y) = table.y_bins.as_deref() {
            referenced.insert(y);
        }
    }
    for curve in def.curves.values() {
        referenced.insert(curve.name.as_str());
        referenced.insert(curve.x_bins.as_str());
        referenced.insert(curve.y_bins.as_str());
    }
    for name in def.constants.keys() {
        if !out.contains_key(name) && !referenced.contains(name.as_str()) {
            out.insert(name.clone(), false);
        }
    }

    out
}

/// Scan the loaded tune for pins claimed by more than one constant.
pub(crate) async fn scan_pin_conflicts(state: &AppState) -> Result<PinConflictReport, String> {
    let def_guard = state.definition.lock().await;
    let def = def_guard.as_ref().ok_or("Definition not loaded")?;
    let cache_guard = state.tune_cache.lock().await;
    let tune_guard = state.current_tune.lock().await;
    let endianness = def.endianness;
    let live = disabled_pin_constants(def, tune_guard.as_ref());

    Ok(detect_pin_conflicts(def, |name, constant| {
        // `None` drops the constant from the scan entirely.
        if live.get(name) == Some(&false) {
            return None;
        }
        let v = read_constant_from_cache_or_tune(
            name,
            constant,
            endianness,
            tune_guard.as_ref(),
            cache_guard.as_ref(),
        );
        Some(v as usize)
    }))
}

/// Scan the loaded tune for pins claimed by more than one constant.
#[tauri::command]
pub async fn check_pin_conflicts(
    state: tauri::State<'_, AppState>,
) -> Result<PinConflictReport, String> {
    scan_pin_conflicts(&state).await
}

/// Shared helper: reject assigning `name` to bits index `value` when that pin is taken.
pub(crate) async fn deny_if_pin_conflict(
    state: &AppState,
    name: &str,
    value: f64,
) -> Result<(), String> {
    match pin_conflict_warning(state, name, value).await {
        Some(w) => Err(w),
        None => Ok(()),
    }
}

/// Non-blocking variant of [`deny_if_pin_conflict`]: returns the pin
/// conflict (if any) as a human-readable warning instead of an error. Used
/// by the AI proposal queue, where a risky-but-reviewable proposal is
/// surfaced with a warning rather than silently dropped.
pub(crate) async fn pin_conflict_warning(
    state: &AppState,
    name: &str,
    value: f64,
) -> Option<String> {
    let def_guard = state.definition.lock().await;
    let def = def_guard.as_ref().ok_or("Definition not loaded").ok()?;
    let cache_guard = state.tune_cache.lock().await;
    let tune_guard = state.current_tune.lock().await;
    let endianness = def.endianness;
    let new_index = value as usize;
    let live = disabled_pin_constants(def, tune_guard.as_ref());

    let conflict = conflict_if_assigning(def, name, new_index, |other_name, constant| {
        if other_name == name {
            return None;
        }
        // A switched-off feature does not hold its pin against a new
        // assignment, for the same reason it is not a conflict at burn time.
        if live.get(other_name) == Some(&false) {
            return None;
        }
        let v = read_constant_from_cache_or_tune(
            other_name,
            constant,
            endianness,
            tune_guard.as_ref(),
            cache_guard.as_ref(),
        );
        Some(v as usize)
    })?;

    Some(format!(
        "Pin '{}' is already used by {}. Clear that assignment first.",
        conflict.pin_label,
        conflict
            .constants
            .iter()
            .filter(|c| c.as_str() != name)
            .cloned()
            .collect::<Vec<_>>()
            .join(", ")
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use libretune_core::ini::{Constant, DataType, DialogDefinition, Shape};

    fn pin_const(name: &str) -> Constant {
        let mut c = Constant::new(name, 0, 0, DataType::Bits);
        c.shape = Shape::Scalar;
        c.bit_position = Some(0);
        c.bit_size = Some(8);
        c.bit_options = ["Board Default", "INVALID", "3", "4"]
            .iter()
            .map(|s| (*s).to_string())
            .collect();
        c
    }

    fn field(name: &str, cond: Option<&str>) -> DialogComponent {
        DialogComponent::Field {
            label: name.to_string(),
            name: name.to_string(),
            visibility_condition: None,
            enabled_condition: cond.map(|c| c.to_string()),
        }
    }

    /// `knock_pin` and `ignBypassPin` both sit on pin 3 in a stock Speeduino
    /// tune, and the INI gates the knock field on `{ knock_mode }`. With knock
    /// off that is not a conflict — reporting it made every burn of an
    /// unmodified tune raise a warning, which is how a real one gets clicked
    /// through.
    #[test]
    fn a_switched_off_feature_does_not_claim_its_pin() {
        let mut def = EcuDefinition::default();
        for n in ["knock_pin", "ignBypassPin"] {
            def.constants.insert(n.to_string(), pin_const(n));
        }
        def.dialogs.insert(
            "ignitionSettings".to_string(),
            DialogDefinition {
                name: "ignitionSettings".to_string(),
                title: "Ignition".to_string(),
                components: vec![
                    field("knock_pin", Some("knock_mode")),
                    field("ignBypassPin", None),
                ],
                layout_hint: None,
                topic_help: None,
            },
        );

        // knock_mode absent from the tune => 0 => the field is off.
        let live = disabled_pin_constants(&def, None);
        assert_eq!(live.get("knock_pin"), Some(&false));

        let report = detect_pin_conflicts(&def, |name, _| {
            if live.get(name) == Some(&false) {
                return None;
            }
            Some(2usize) // both would select pin "3"
        });
        assert!(
            !report.has_conflicts(),
            "gated-off pin must not conflict: {}",
            report.summary()
        );
    }

    /// The gate must not swallow real conflicts: an ungated pin field still
    /// collides, and a condition that cannot be evaluated keeps its constant
    /// in the scan rather than silently dropping it.
    #[test]
    fn live_and_unparseable_fields_still_conflict() {
        let mut def = EcuDefinition::default();
        for n in ["fuelPumpPin", "fanPin"] {
            def.constants.insert(n.to_string(), pin_const(n));
        }
        def.dialogs.insert(
            "outputs".to_string(),
            DialogDefinition {
                name: "outputs".to_string(),
                title: "Outputs".to_string(),
                components: vec![
                    field("fuelPumpPin", Some("!@#$ not an expression")),
                    field("fanPin", None),
                ],
                layout_hint: None,
                topic_help: None,
            },
        );

        let live = disabled_pin_constants(&def, None);
        assert_ne!(
            live.get("fuelPumpPin"),
            Some(&false),
            "an unevaluatable condition must not disable the check"
        );

        let report = detect_pin_conflicts(&def, |name, _| {
            if live.get(name) == Some(&false) {
                return None;
            }
            Some(2usize)
        });
        assert!(report.has_conflicts(), "a real conflict must still fire");
    }

    /// MS3's stock INI leaves the second dome channel's output selectors in the
    /// page while the feature, its enable constant and its dialogs are
    /// commented out. Their defaults sit on Stepper Out 1/2 — the same pins as
    /// channel 1 — so the pre-burn check reported a conflict on an unmodified
    /// tune that TunerStudio burns and the MS3 firmware accepts.
    #[test]
    fn selectors_no_editor_exposes_do_not_claim_pins() {
        fn dome_pin_const(name: &str) -> Constant {
            let mut c = Constant::new(name, 0, 0, DataType::Bits);
            c.shape = Shape::Scalar;
            c.bit_position = Some(0);
            c.bit_size = Some(8);
            c.bit_options = [
                "INVALID",
                "Stepper Out 1",
                "Stepper Out 2",
                "Injector Out A",
                "INVALID",
                "INVALID",
                "INVALID",
                "INVALID",
            ]
            .iter()
            .map(|s| (*s).to_string())
            .collect();
            c
        }

        let mut def = EcuDefinition::default();
        for n in [
            "boost_dome_outputs_fill1",
            "boost_dome_outputs_fill2",
            "boost_dome_outputs_empty1",
            "boost_dome_outputs_empty2",
        ] {
            def.constants.insert(n.to_string(), dome_pin_const(n));
        }
        def.dialogs.insert(
            "boost_dome_io_settings1".to_string(),
            DialogDefinition {
                name: "boost_dome_io_settings1".to_string(),
                title: "I/O settings".to_string(),
                components: vec![
                    field("boost_dome_outputs_fill1", None),
                    field("boost_dome_outputs_empty1", None),
                ],
                layout_hint: None,
                topic_help: None,
            },
        );

        let live = disabled_pin_constants(&def, None);
        assert_eq!(live.get("boost_dome_outputs_fill1"), Some(&true));
        assert_eq!(live.get("boost_dome_outputs_empty1"), Some(&true));
        assert_eq!(live.get("boost_dome_outputs_fill2"), Some(&false));
        assert_eq!(live.get("boost_dome_outputs_empty2"), Some(&false));

        let report = detect_pin_conflicts(&def, |name, constant| {
            if live.get(name) == Some(&false) {
                return None;
            }
            Some(if constant.name.contains("fill") { 1 } else { 2 })
        });
        assert!(
            !report.has_conflicts(),
            "channel-2 selectors are not exposed anywhere and must not claim pins: {}",
            report.summary()
        );
    }
}
