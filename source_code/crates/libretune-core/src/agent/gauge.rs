//! Gauge/dashboard proposals for the review queue.
//!
//! These do not go through `action_scripting::Action` — a gauge is a whole
//! JSON document, not a numeric cell edit. The orchestrator produces
//! [`GaugeProposal`]s alongside tune actions; the UI applies them through
//! the same file-writing commands the designer uses.
//!
//! Validation mirrors what the importer enforces: full typed parse plus the
//! v2 semantic checks. Painter code cannot be AST-validated here (that
//! validator is the TypeScript engine's), so it is marked with a warning and
//! re-validated by the app before it is applied.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::orchestrator::ValidationResult;
use super::tools::{self, CapabilityTier};
use crate::dash::v2::model::{DashFile, GaugeFile, MAX_RENDERER_SOURCE_BYTES, RENDERER_API};
use crate::dash::v2::{validate_dash, validate_gauge};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GaugeProposalKind {
    /// Create/replace a gauge definition.
    Gauge,
    /// Replace one gauge's custom renderer source.
    PainterCode,
    /// Create/replace a dashboard (pages/placements/overrides).
    DashboardLayout,
}

/// One staged gauge/dashboard change.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GaugeProposal {
    pub kind: GaugeProposalKind,
    /// Human label for the review queue ("Gauge Boost (analog-dial)").
    pub title: String,
    /// Full gauge definition (kind = gauge).
    pub gauge: Option<GaugeFile>,
    /// Full dashboard definition (kind = dashboard_layout).
    pub dashboard: Option<DashFile>,
    /// Target gauge id (kind = painter_code).
    pub gauge_id: Option<String>,
    pub painter_source: Option<String>,
    pub painter_api: Option<String>,
    pub validation: ValidationResult,
    pub reason: Option<String>,
}

impl GaugeProposal {
    /// True when validation passed (no errors).
    pub fn is_valid(&self) -> bool {
        matches!(self.validation, ValidationResult::Ok { .. })
    }
}

fn failed(kind: GaugeProposalKind, title: impl Into<String>, errors: Vec<String>) -> GaugeProposal {
    GaugeProposal {
        kind,
        title: title.into(),
        gauge: None,
        dashboard: None,
        gauge_id: None,
        painter_source: None,
        painter_api: None,
        validation: ValidationResult::Failed { errors },
        reason: None,
    }
}

fn reason_of(args: &Value) -> Option<String> {
    args.get("reason")
        .and_then(Value::as_str)
        .map(str::to_string)
}

/// Map one UI propose tool call to a proposal (tier-gated here as defence
/// in depth — the catalogue already hides tools above the tier).
pub fn proposal_from_tool(name: &str, arguments: &str, tier: CapabilityTier) -> GaugeProposal {
    let kind = match name {
        tools::tool_names::PROPOSE_GAUGE => GaugeProposalKind::Gauge,
        tools::tool_names::PROPOSE_PAINTER_CODE => GaugeProposalKind::PainterCode,
        tools::tool_names::PROPOSE_DASHBOARD_LAYOUT => GaugeProposalKind::DashboardLayout,
        _ => {
            return failed(
                GaugeProposalKind::Gauge,
                "Unknown tool",
                vec![format!("'{name}' is not a gauge tool")],
            )
        }
    };

    if !tier.allows(name) {
        return failed(
            kind,
            "Not permitted",
            vec![format!(
                "tool '{name}' is not permitted at capability tier {tier:?}"
            )],
        );
    }

    let args: Value = match serde_json::from_str(arguments) {
        Ok(v) => v,
        Err(e) => {
            return failed(
                kind,
                "Invalid arguments",
                vec![format!("could not parse tool arguments: {e}")],
            )
        }
    };

    match kind {
        GaugeProposalKind::Gauge => {
            let mut proposal = gauge_proposal(&args);
            proposal.reason = reason_of(&args);
            proposal
        }
        GaugeProposalKind::PainterCode => {
            let mut proposal = painter_proposal(&args);
            proposal.reason = reason_of(&args);
            proposal
        }
        GaugeProposalKind::DashboardLayout => {
            let mut proposal = dashboard_proposal(&args);
            proposal.reason = reason_of(&args);
            proposal
        }
    }
}

/// Build a gauge proposal from `{ gauge: {...} }`.
pub fn gauge_proposal(args: &Value) -> GaugeProposal {
    let Some(raw) = args.get("gauge") else {
        return failed(
            GaugeProposalKind::Gauge,
            "Gauge",
            vec!["missing required field 'gauge'".into()],
        );
    };

    let gauge: GaugeFile = match serde_json::from_value(raw.clone()) {
        Ok(g) => g,
        Err(e) => {
            return failed(
                GaugeProposalKind::Gauge,
                "Gauge",
                vec![format!("not a valid gauge document: {e}")],
            )
        }
    };

    let title = format!("Gauge {} ({})", gauge.name, gauge.renderer.id);
    let report = validate_gauge(&gauge);
    if !report.is_ok() {
        return failed(
            GaugeProposalKind::Gauge,
            &title,
            report
                .errors
                .iter()
                .map(|f| format!("{}: {}", f.path, f.message))
                .collect(),
        );
    }

    let mut warnings: Vec<String> = report
        .warnings
        .iter()
        .map(|f| format!("{}: {}", f.path, f.message))
        .collect();
    if gauge.renderer.source.is_some() {
        warnings.push(
            "custom renderer code is re-validated and sandbox-tested by the app before applying"
                .into(),
        );
    }

    GaugeProposal {
        kind: GaugeProposalKind::Gauge,
        title,
        gauge: Some(gauge),
        dashboard: None,
        gauge_id: None,
        painter_source: None,
        painter_api: None,
        validation: ValidationResult::Ok { warnings },
        reason: reason_of(args),
    }
}

/// Build a painter-code proposal from `{ gauge_id, source, api? }`.
pub fn painter_proposal(args: &Value) -> GaugeProposal {
    let gauge_id = args
        .get("gauge_id")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let source = args
        .get("source")
        .and_then(Value::as_str)
        .map(str::to_string);

    let (Some(gauge_id), Some(source)) = (gauge_id, source) else {
        return failed(
            GaugeProposalKind::PainterCode,
            "Painter code",
            vec!["both 'gauge_id' and 'source' are required".into()],
        );
    };

    if source.trim().is_empty() {
        return failed(
            GaugeProposalKind::PainterCode,
            format!("Painter code for {gauge_id}"),
            vec!["source must not be empty".into()],
        );
    }
    if source.len() > MAX_RENDERER_SOURCE_BYTES {
        return failed(
            GaugeProposalKind::PainterCode,
            format!("Painter code for {gauge_id}"),
            vec![format!(
                "source is {} bytes; the budget is {MAX_RENDERER_SOURCE_BYTES}",
                source.len()
            )],
        );
    }

    let api = args
        .get("api")
        .and_then(Value::as_str)
        .unwrap_or(RENDERER_API)
        .to_string();
    if api != RENDERER_API {
        return failed(
            GaugeProposalKind::PainterCode,
            format!("Painter code for {gauge_id}"),
            vec![format!("api must be \"{RENDERER_API}\"")],
        );
    }

    GaugeProposal {
        kind: GaugeProposalKind::PainterCode,
        title: format!("Custom renderer for {gauge_id}"),
        gauge: None,
        dashboard: None,
        gauge_id: Some(gauge_id),
        painter_source: Some(source),
        painter_api: Some(api),
        validation: ValidationResult::Ok {
            warnings: vec![
                "the app re-validates this source statically and can sandbox-test it before applying"
                    .into(),
            ],
        },
        reason: reason_of(args),
    }
}

/// Build a dashboard-layout proposal from `{ dashboard: {...} }`.
pub fn dashboard_proposal(args: &Value) -> GaugeProposal {
    let Some(raw) = args.get("dashboard") else {
        return failed(
            GaugeProposalKind::DashboardLayout,
            "Dashboard",
            vec!["missing required field 'dashboard'".into()],
        );
    };

    let dashboard: DashFile = match serde_json::from_value(raw.clone()) {
        Ok(d) => d,
        Err(e) => {
            return failed(
                GaugeProposalKind::DashboardLayout,
                "Dashboard",
                vec![format!("not a valid dashboard document: {e}")],
            )
        }
    };

    let title = format!("Dashboard {}", dashboard.name);
    let report = validate_dash(&dashboard);
    if !report.is_ok() {
        return failed(
            GaugeProposalKind::DashboardLayout,
            &title,
            report
                .errors
                .iter()
                .map(|f| format!("{}: {}", f.path, f.message))
                .collect(),
        );
    }

    let mut warnings: Vec<String> = report
        .warnings
        .iter()
        .map(|f| format!("{}: {}", f.path, f.message))
        .collect();
    warnings.push(
        "gauge references are resolved when applying; missing gauges show a placeholder".into(),
    );

    GaugeProposal {
        kind: GaugeProposalKind::DashboardLayout,
        title,
        gauge: None,
        dashboard: Some(dashboard),
        gauge_id: None,
        painter_source: None,
        painter_api: None,
        validation: ValidationResult::Ok { warnings },
        reason: reason_of(args),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn valid_gauge_json() -> Value {
        json!({
            "schema_version": 2,
            "id": "01J8DASHRPM000000000000000",
            "name": "RPM",
            "data": {
                "channel": "rpm",
                "range": {"min": 0, "max": 8000},
                "units": "rpm"
            },
            "renderer": {"id": "analog-dial"},
            "motion": {"preset": "analog"}
        })
    }

    /// An oil-pressure warning lamp: `led`, a low threshold, an on/off SVG
    /// pair embedded in the gauge and a 2 Hz blink.
    fn valid_lamp_json() -> Value {
        json!({
            "schema_version": 2,
            "id": "01J8DASHXPM000000000000000",
            "name": "OIL",
            "data": {
                "channel": "oilPressure",
                "fallbacks": ["oilPress"],
                "range": {"min": 0, "max": 100},
                "units": "psi",
                "on_when": {"op": "lt", "value": 10}
            },
            "renderer": {"id": "led"},
            "style": {
                "lamp": {
                    "on_image": "oil-on",
                    "off_image": "oil-off",
                    "fit": "contain",
                    "glow": 0.5,
                    "label": false,
                    "value": false
                }
            },
            "motion": {"blink": {"enabled": true, "period_ms": 500, "duty": 0.5}},
            "assets": {
                "fonts": [],
                "images": [
                    {"id": "oil-on", "kind": "svg", "data": "PHN2Zy8+"},
                    {"id": "oil-off", "kind": "svg", "data": "PHN2Zy8+"}
                ]
            }
        })
    }

    #[test]
    fn valid_lamp_proposal_passes() {
        let p = gauge_proposal(&json!({"gauge": valid_lamp_json(), "reason": "oil warning"}));
        assert!(p.is_valid(), "{:?}", p.validation);
        assert_eq!(p.title, "Gauge OIL (led)");
        assert_eq!(p.reason.as_deref(), Some("oil warning"));
    }

    #[test]
    fn lamp_image_must_exist_in_the_proposed_gauge() {
        let mut g = valid_lamp_json();
        g["style"]["lamp"]["on_image"] = json!("not-in-assets");
        match gauge_proposal(&json!({"gauge": g})).validation {
            ValidationResult::Failed { errors } => {
                assert!(
                    errors.iter().any(|e| e.starts_with("style.lamp.on_image")),
                    "{errors:?}"
                );
            }
            other => panic!("expected failure, got {other:?}"),
        }
    }

    #[test]
    fn valid_gauge_proposal_passes() {
        let p = gauge_proposal(&json!({"gauge": valid_gauge_json(), "reason": "make it red"}));
        assert!(p.is_valid(), "{:?}", p.validation);
        assert_eq!(p.title, "Gauge RPM (analog-dial)");
        assert_eq!(p.reason.as_deref(), Some("make it red"));
        assert!(p.gauge.is_some());
    }

    #[test]
    fn reversed_range_is_rejected_with_a_path() {
        let mut g = valid_gauge_json();
        g["data"]["range"] = json!({"min": 100, "max": 0});
        let p = gauge_proposal(&json!({"gauge": g}));
        match p.validation {
            ValidationResult::Failed { errors } => {
                assert!(errors.iter().any(|e| e.starts_with("data.range")));
            }
            other => panic!("expected failure, got {other:?}"),
        }
    }

    #[test]
    fn unknown_renderer_without_source_is_rejected() {
        let mut g = valid_gauge_json();
        g["renderer"] = json!({"id": "not-a-renderer"});
        assert!(!gauge_proposal(&json!({"gauge": g})).is_valid());
    }

    #[test]
    fn missing_gauge_field_is_rejected() {
        assert!(!gauge_proposal(&json!({})).is_valid());
    }

    #[test]
    fn painter_proposal_requires_id_and_source() {
        assert!(!painter_proposal(&json!({"gauge_id": "x"})).is_valid());
        assert!(!painter_proposal(&json!({"source": "function drawDynamic(){}"})).is_valid());
        let ok = painter_proposal(&json!({
            "gauge_id": "01J8DASHRPM000000000000000",
            "source": "function drawDynamic(ctx) { ctx.sink.fill(); }"
        }));
        assert!(ok.is_valid());
        assert_eq!(ok.painter_api.as_deref(), Some(RENDERER_API));
    }

    #[test]
    fn painter_proposal_enforces_budget_and_api() {
        let huge = "x".repeat(MAX_RENDERER_SOURCE_BYTES + 1);
        assert!(!painter_proposal(&json!({"gauge_id": "g", "source": huge})).is_valid());
        assert!(!painter_proposal(&json!({
            "gauge_id": "g",
            "source": "function drawDynamic(){}",
            "api": "ltgauge-draw/99"
        }))
        .is_valid());
    }

    #[test]
    fn dashboard_proposal_validates_pages_and_layouts() {
        let valid = json!({
            "schema_version": 2,
            "name": "Basic",
            "pages": [{
                "id": "main",
                "name": "Main",
                "items": [{
                    "gauge_ref": "01J8DASHRPM000000000000000",
                    "layout": {"x": 0.1, "y": 0.1, "w": 0.2, "h": 0.2}
                }]
            }]
        });
        assert!(dashboard_proposal(&json!({"dashboard": valid})).is_valid());

        let bad = json!({
            "schema_version": 2,
            "name": "Bad",
            "pages": [{
                "id": "main",
                "name": "Main",
                "items": [{
                    "gauge_ref": "not-a-ulid",
                    "layout": {"x": 2, "y": 0.1, "w": 0.2, "h": 0.2}
                }]
            }]
        });
        assert!(!dashboard_proposal(&json!({"dashboard": bad})).is_valid());
    }

    #[test]
    fn tier_gate_rejects_ui_tools_below_ui() {
        let p = proposal_from_tool(
            tools::tool_names::PROPOSE_GAUGE,
            &json!({"gauge": valid_gauge_json()}).to_string(),
            CapabilityTier::Tune,
        );
        assert!(!p.is_valid());
        let p = proposal_from_tool(
            tools::tool_names::PROPOSE_GAUGE,
            &json!({"gauge": valid_gauge_json()}).to_string(),
            CapabilityTier::Ui,
        );
        assert!(p.is_valid());
    }
}
