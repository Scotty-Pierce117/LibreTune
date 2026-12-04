//! Tool definitions exposed to the LLM.
//!
//! Each tool here maps to an [`crate::action_scripting::Action`] variant (for
//! write tools) or to a read-side query (for read tools). The orchestrator
//! turns the model's [`crate::llm::types::ToolCall`]s into validated, clamped
//! proposals.
//!
//! Keeping the tool catalogue in one place lets us render a stable JSON-schema
//! description for the prompt regardless of provider.

use crate::llm::types::ToolDef;
use serde_json::json;

/// The set of tool names the assistant can expose. Kept as `&'static str` so
/// the orchestrator can match on them cheaply when dispatching tool calls.
pub mod tool_names {
    // Read tools
    pub const READ_TABLE: &str = "read_table";
    pub const READ_CONSTANT: &str = "read_constant";
    pub const LIST_TABLES: &str = "list_tables";
    pub const LIST_FEATURES: &str = "list_features";
    pub const SUMMARIZE_TUNE: &str = "summarize_tune_context";
    pub const TUNE_HEALTH: &str = "tune_health_check";
    pub const REALTIME_SNAPSHOT: &str = "get_realtime_snapshot";
    pub const QUERY_DATALOG: &str = "query_datalog";

    // Gauge/dashboard read tools (Ui surface)
    pub const LIST_GAUGES: &str = "list_gauges";
    pub const READ_GAUGE: &str = "read_gauge";
    pub const READ_DASHBOARD: &str = "read_dashboard";
    pub const DESCRIBE_RENDERER: &str = "describe_renderer";

    // Propose tools (write, staged for approval — never applied directly)
    pub const PROPOSE_TABLE_EDIT: &str = "propose_table_edit";
    pub const PROPOSE_BULK_OP: &str = "propose_bulk_operation";
    pub const PROPOSE_CONSTANT_CHANGE: &str = "propose_constant_change";
    pub const PROPOSE_GAUGE: &str = "propose_gauge";
    pub const PROPOSE_PAINTER_CODE: &str = "propose_painter_code";
    pub const PROPOSE_DASHBOARD_LAYOUT: &str = "propose_dashboard_layout";
}

/// Build the full catalogue of tools the model may call, as JSON-schema
/// [`ToolDef`]s. This is what the orchestrator attaches to every
/// [`crate::llm::types::ChatRequest`].
pub fn catalogue() -> Vec<ToolDef> {
    vec![
        ToolDef {
            name: tool_names::LIST_TABLES.into(),
            description: "List all editable tables with their role (Ve / Ignition / \
                          AfrTarget / ...) and dimensions. Call first to discover names."
                .into(),
            parameters: json!({"type": "object", "properties": {}}),
        },
        ToolDef {
            name: tool_names::READ_TABLE.into(),
            description: "Read the current values, axis bins, and units of one table.".into(),
            parameters: json!({
                "type": "object",
                "required": ["table_name"],
                "properties": {
                    "table_name": {"type": "string"}
                }
            }),
        },
        ToolDef {
            name: tool_names::READ_CONSTANT.into(),
            description: "Read a single constant's current value, min/max, units, and \
                          options (for bits-type feature toggles)."
                .into(),
            parameters: json!({
                "type": "object",
                "required": ["name"],
                "properties": {"name": {"type": "string"}}
            }),
        },
        ToolDef {
            name: tool_names::LIST_FEATURES.into(),
            description: "List feature-toggle (bits) constants and their available options.".into(),
            parameters: json!({"type": "object", "properties": {}}),
        },
        ToolDef {
            name: tool_names::SUMMARIZE_TUNE.into(),
            description: "Get an aggregated summary of a tune table: per-cell AFR error, \
                          data coverage, suspect/anomalous cells, and unexplored cells \
                          the model could estimate. VE tables only."
                .into(),
            parameters: json!({
                "type": "object",
                "required": ["table_name"],
                "properties": {
                    "table_name": {"type": "string"},
                    "region": {"type": "string", "description": "Optional region: idle|cruise|wot"}
                }
            }),
        },
        ToolDef {
            name: tool_names::TUNE_HEALTH.into(),
            description: "Get the overall health score and per-region coverage for a table.".into(),
            parameters: json!({
                "type": "object",
                "required": ["table_name"],
                "properties": {"table_name": {"type": "string"}}
            }),
        },
        ToolDef {
            name: tool_names::REALTIME_SNAPSHOT.into(),
            description: "Read the ECU's current sensor values (RPM, MAP, TPS, \
                          CLT, AFR, ...) as one snapshot. Requires a live \
                          connection."
                .into(),
            parameters: json!({"type": "object", "properties": {}}),
        },
        ToolDef {
            name: tool_names::QUERY_DATALOG.into(),
            description: "Query recorded datalogs. Without 'log' uses the \
                          current in-memory session. mode: 'summary' returns \
                          per-channel min/max/mean/last over up to 50 channels; \
                          'tail' returns the last rows (up to 50) of the \
                          requested channels."
                .into(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "log": {"type": "string", "description": "Optional log file name from the project's datalogs folder"},
                    "channels": {"type": "array", "items": {"type": "string"}, "description": "Optional channel-name filter"},
                    "mode": {"type": "string", "enum": ["summary", "tail"]}
                }
            }),
        },
        ToolDef {
            name: tool_names::PROPOSE_TABLE_EDIT.into(),
            description: "Propose changing one cell of a table. The change is staged for \
                          explicit user approval — it is never applied automatically."
                .into(),
            parameters: json!({
                "type": "object",
                "required": ["table_name", "x_index", "y_index", "new_value"],
                "properties": {
                    "table_name": {"type": "string"},
                    "x_index": {"type": "integer", "description": "column (0-based)"},
                    "y_index": {"type": "integer", "description": "row (0-based)"},
                    "new_value": {"type": "number"},
                    "reason": {"type": "string"}
                }
            }),
        },
        ToolDef {
            name: tool_names::PROPOSE_BULK_OP.into(),
            description: "Propose a bulk operation (scale / smooth / interpolate / set_equal) \
                          over a set of cells. Staged for user approval."
                .into(),
            parameters: json!({
                "type": "object",
                "required": ["table_name", "operation", "cells"],
                "properties": {
                    "table_name": {"type": "string"},
                    "operation": {"type": "string", "enum": ["scale","smooth","interpolate","set_equal"]},
                    "cells": {"type": "array", "items": {"type": "array", "items": {"type": "integer"}, "maxItems": 2}},
                    "parameters": {"type": "object"},
                    "reason": {"type": "string"}
                }
            }),
        },
        ToolDef {
            name: tool_names::PROPOSE_CONSTANT_CHANGE.into(),
            description: "Propose changing a single constant / feature toggle. Staged for \
                          user approval; dangerous constants (pin assignments, limits) \
                          require explicit confirmation."
                .into(),
            parameters: json!({
                "type": "object",
                "required": ["name", "value"],
                "properties": {
                    "name": {"type": "string"},
                    "value": {"type": "number"},
                    "reason": {"type": "string"}
                }
            }),
        },
        // --- gauge/dashboard read tools -----------------------------------
        ToolDef {
            name: tool_names::LIST_GAUGES.into(),
            description: "List the gauge library: every .ltgauge in the dashboards folder \
                          with its id, name, renderer id and bound channel."
                .into(),
            parameters: json!({"type": "object", "properties": {}}),
        },
        ToolDef {
            name: tool_names::READ_GAUGE.into(),
            description: "Read one gauge definition (full .ltgauge JSON: data binding, \
                          renderer ref, style tokens, motion spec). Identify it by id or \
                          by name."
                .into(),
            parameters: json!({
                "type": "object",
                "properties": {
                    "id": {"type": "string"},
                    "name": {"type": "string"}
                }
            }),
        },
        ToolDef {
            name: tool_names::READ_DASHBOARD.into(),
            description: "Without arguments: list dashboards with name/page/gauge counts. \
                          With a name: return that .ltdash JSON (pages, placements, \
                          per-instance overrides)."
                .into(),
            parameters: json!({
                "type": "object",
                "properties": {"name": {"type": "string"}}
            }),
        },
        ToolDef {
            name: tool_names::DESCRIBE_RENDERER.into(),
            description: "Describe the built-in renderer family (analog-dial, tach, h-bar, \
                          digital-readout, trend, …): what it draws and which style tokens \
                          it honours. Call before choosing a renderer for a new gauge."
                .into(),
            parameters: json!({
                "type": "object",
                "properties": {"id": {"type": "string"}}
            }),
        },
        // --- gauge/dashboard propose tools --------------------------------
        ToolDef {
            name: tool_names::PROPOSE_GAUGE.into(),
            description: "Propose creating or replacing one gauge with a FULL .ltgauge \
                          JSON object (schema_version 2). Shape: {schema_version:2, id, \
                          name, data:{channel, fallbacks?, range:{min,max}, units?, \
                          digits?, warn?, crit?, low_warn?, low_crit?, peak_hold?, \
                          on_when?}, renderer:{id}, style?:{palette, needle, lamp, …}, \
                          motion?:{preset, model, blink, …}, assets?:{fonts, images}}. \
                          A gauge may be an indicator lamp: renderer id \"led\", \
                          data.on_when {op: truthy|gt|gte|lt|lte|eq|neq, value?, invert?}, \
                          style.lamp {on_image, off_image, fit, glow, off_dim, label, \
                          value, text_only} whose asset ids must exist in the gauge's own \
                          assets.images (embedded base64 PNG/GIF/SVG), and motion.blink \
                          {enabled, period_ms, duty, phase_ms}. Staged for user approval; \
                          unknown keys, invalid ranges or a lamp image id missing from the \
                          gauge assets are rejected."
                .into(),
            parameters: json!({
                "type": "object",
                "required": ["gauge"],
                "properties": {
                    "gauge": {"type": "object"},
                    "reason": {"type": "string"}
                }
            }),
        },
        ToolDef {
            name: tool_names::PROPOSE_PAINTER_CODE.into(),
            description: "Propose replacing a gauge's custom renderer with JavaScript \
                          written against ltgauge-draw/1. The gauge's renderer.source is \
                          replaced and renderer.api set. The app re-validates the source \
                          (AST allow-list, no network/storage/globals) before it can be \
                          applied, and runs it in a sandboxed worker."
                .into(),
            parameters: json!({
                "type": "object",
                "required": ["gauge_id", "source"],
                "properties": {
                    "gauge_id": {"type": "string"},
                    "source": {"type": "string"},
                    "reason": {"type": "string"}
                }
            }),
        },
        ToolDef {
            name: tool_names::PROPOSE_DASHBOARD_LAYOUT.into(),
            description: "Propose creating or replacing a dashboard with a FULL .ltdash \
                          JSON object (schema_version 2): {name, defaults?, pages:[{id, \
                          name, items:[{gauge_ref, layout:{x,y,w,h}, z?, anchor?, \
                          channel_override?, style_overrides?, motion_overrides?}]}]}. \
                          Staged for user approval."
                .into(),
            parameters: json!({
                "type": "object",
                "required": ["dashboard"],
                "properties": {
                    "dashboard": {"type": "object"},
                    "reason": {"type": "string"}
                }
            }),
        },
    ]
}

/// Is this a read (inspection) tool rather than a propose tool?
///
/// Read tools return data to the model; propose tools stage changes for the
/// user's review queue. Shared by the orchestrator (to partition tool calls)
/// and [`CapabilityTier`] (to decide what is permitted).
pub fn is_read_tool(name: &str) -> bool {
    matches!(
        name,
        tool_names::READ_TABLE
            | tool_names::READ_CONSTANT
            | tool_names::LIST_TABLES
            | tool_names::LIST_FEATURES
            | tool_names::SUMMARIZE_TUNE
            | tool_names::TUNE_HEALTH
            | tool_names::REALTIME_SNAPSHOT
            | tool_names::QUERY_DATALOG
            | tool_names::LIST_GAUGES
            | tool_names::READ_GAUGE
            | tool_names::READ_DASHBOARD
            | tool_names::DESCRIBE_RENDERER
    )
}

/// Gauge/dashboard (cosmetic) propose tools. These are gated by the `Ui`
/// capability tier, which is a sibling of `Tune` — a user can enable
/// dashboard design without enabling tune edits, and vice versa.
pub fn is_ui_tool(name: &str) -> bool {
    matches!(
        name,
        tool_names::PROPOSE_GAUGE
            | tool_names::PROPOSE_PAINTER_CODE
            | tool_names::PROPOSE_DASHBOARD_LAYOUT
    )
}

/// Tune-table propose tools (the `Tune` tier).
pub fn is_tune_tool(name: &str) -> bool {
    matches!(
        name,
        tool_names::PROPOSE_TABLE_EDIT | tool_names::PROPOSE_BULK_OP
    )
}

/// What the assistant is permitted to do in a turn. Parsed from the app's
/// `ai_capability_tier` setting; tiers are cumulative:
///
/// - `Read` — inspection only, no propose tools.
/// - `Tune` — `Read` + table cell edits and bulk table operations.
/// - `Config` — `Tune` + constants and feature toggles.
///
/// Parsing is deliberately conservative: an unrecognized value collapses to
/// the most restrictive tier so a corrupted settings file can never widen
/// what the model may propose.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum CapabilityTier {
    /// Read-only: the model may inspect the tune but never propose changes.
    #[default]
    Read,
    /// Read + gauge/dashboard design: gauges, custom renderer code and
    /// dashboard layouts may be proposed — no tune or configuration edits.
    /// A sibling of `Tune`, not a step toward it.
    Ui,
    /// Read + table tuning: cell edits and bulk table operations may be
    /// proposed (still subject to validation, clamping, and approval).
    Tune,
    /// Everything: read + gauge/dashboard design + tune + configuration.
    Config,
}

impl CapabilityTier {
    /// Parse the setting string. Unknown/empty values become [`Self::Read`].
    pub fn parse(s: &str) -> Self {
        match s.trim().to_ascii_lowercase().as_str() {
            "ui" => Self::Ui,
            "tune" => Self::Tune,
            "config" => Self::Config,
            _ => Self::Read,
        }
    }

    /// May the model call this tool at this tier?
    pub fn allows(&self, tool_name: &str) -> bool {
        if is_read_tool(tool_name) {
            return true;
        }
        match self {
            Self::Read => false,
            Self::Ui => is_ui_tool(tool_name),
            Self::Tune => is_tune_tool(tool_name),
            Self::Config => true,
        }
    }
}

/// The full tool catalogue filtered down to what `tier` permits.
///
/// The orchestrator attaches this to every [`crate::llm::types::ChatRequest`]
/// so the model is never even offered tools above the configured tier.
pub fn catalogue_for_tier(tier: CapabilityTier) -> Vec<ToolDef> {
    catalogue()
        .into_iter()
        .filter(|t| tier.allows(&t.name))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names(defs: &[ToolDef]) -> Vec<&str> {
        defs.iter().map(|d| d.name.as_str()).collect()
    }

    #[test]
    fn read_tier_gets_read_tools_only() {
        let defs = catalogue_for_tier(CapabilityTier::Read);
        assert!(!defs.is_empty());
        for d in &defs {
            assert!(is_read_tool(&d.name), "{} should be a read tool", d.name);
        }
        assert!(!names(&defs).contains(&tool_names::PROPOSE_TABLE_EDIT));
        assert!(!names(&defs).contains(&tool_names::PROPOSE_BULK_OP));
        assert!(!names(&defs).contains(&tool_names::PROPOSE_CONSTANT_CHANGE));
    }

    #[test]
    fn tune_tier_adds_table_edits_but_not_constants() {
        let defs = catalogue_for_tier(CapabilityTier::Tune);
        let n = names(&defs);
        assert!(n.contains(&tool_names::PROPOSE_TABLE_EDIT));
        assert!(n.contains(&tool_names::PROPOSE_BULK_OP));
        assert!(!n.contains(&tool_names::PROPOSE_CONSTANT_CHANGE));
    }

    #[test]
    fn config_tier_gets_everything() {
        let defs = catalogue_for_tier(CapabilityTier::Config);
        let n = names(&defs);
        assert!(n.contains(&tool_names::PROPOSE_TABLE_EDIT));
        assert!(n.contains(&tool_names::PROPOSE_BULK_OP));
        assert!(n.contains(&tool_names::PROPOSE_CONSTANT_CHANGE));
        assert!(n.contains(&tool_names::PROPOSE_GAUGE));
        assert!(n.contains(&tool_names::PROPOSE_PAINTER_CODE));
        assert!(n.contains(&tool_names::PROPOSE_DASHBOARD_LAYOUT));
        assert_eq!(defs.len(), catalogue().len(), "config tier is unfiltered");
    }

    #[test]
    fn ui_tier_adds_gauge_tools_but_not_tune() {
        let defs = catalogue_for_tier(CapabilityTier::Ui);
        let n = names(&defs);
        assert!(n.contains(&tool_names::PROPOSE_GAUGE));
        assert!(n.contains(&tool_names::PROPOSE_PAINTER_CODE));
        assert!(n.contains(&tool_names::PROPOSE_DASHBOARD_LAYOUT));
        assert!(n.contains(&tool_names::LIST_GAUGES));
        assert!(n.contains(&tool_names::READ_GAUGE));
        assert!(!n.contains(&tool_names::PROPOSE_TABLE_EDIT));
        assert!(!n.contains(&tool_names::PROPOSE_CONSTANT_CHANGE));
    }

    #[test]
    fn tune_tier_does_not_grant_gauge_proposals() {
        let defs = catalogue_for_tier(CapabilityTier::Tune);
        let n = names(&defs);
        assert!(!n.contains(&tool_names::PROPOSE_GAUGE));
        assert!(!n.contains(&tool_names::PROPOSE_PAINTER_CODE));
    }

    #[test]
    fn parse_accepts_the_ui_tier() {
        assert_eq!(CapabilityTier::parse("ui"), CapabilityTier::Ui);
        assert_eq!(CapabilityTier::parse(" UI "), CapabilityTier::Ui);
        assert_eq!(CapabilityTier::parse("nonsense"), CapabilityTier::Read);
    }

    #[test]
    fn allows_matches_catalogue_filtering() {
        for tier in [
            CapabilityTier::Read,
            CapabilityTier::Ui,
            CapabilityTier::Tune,
            CapabilityTier::Config,
        ] {
            for d in catalogue() {
                assert_eq!(
                    tier.allows(&d.name),
                    names(&catalogue_for_tier(tier)).contains(&d.name.as_str()),
                    "allows() disagrees with catalogue_for_tier for {} at {:?}",
                    d.name,
                    tier
                );
            }
        }
    }

    #[test]
    fn parse_is_conservative() {
        assert_eq!(CapabilityTier::parse("read"), CapabilityTier::Read);
        assert_eq!(CapabilityTier::parse("tune"), CapabilityTier::Tune);
        assert_eq!(CapabilityTier::parse("config"), CapabilityTier::Config);
        // Unknown values collapse to Read, never widen.
        assert_eq!(CapabilityTier::parse("yolo"), CapabilityTier::Read);
        assert_eq!(CapabilityTier::parse(""), CapabilityTier::Read);
        // Case/whitespace are normalised (settings round-trip through JSON).
        assert_eq!(CapabilityTier::parse(" CONFIG "), CapabilityTier::Config);
        assert_eq!(CapabilityTier::default(), CapabilityTier::Read);
    }
}
