//! Tauri command layer for the local MCP server.
//!
//! Everything that needs a live `AppHandle` lives here, so
//! [`super::server`] and [`super::handler`] stay testable without a running
//! app.
//!
//! The MCP toggle and port are NOT routed through the generic
//! `update_setting` command: flipping them has to reconcile a real socket,
//! and that is async work the batch settings path has no way to await. The
//! Settings dialog calls these commands directly instead.

use std::path::PathBuf;
use std::sync::Arc;

use serde::Serialize;
use tauri::Manager;

use libretune_core::agent::orchestrator::ReadToolExecutor;

use crate::commands::agent::LiveReadExecutor;
use crate::mcp::handler::ExecutorFactory;
use crate::mcp::proposals::ProposalSink;
use crate::mcp::server::{
    reconcile_mcp_server, regenerate_and_restart, McpServerState, MIN_MCP_PORT,
};
use crate::mcp::token::load_or_create_token;
use crate::paths::get_app_data_dir;
use crate::state::AppState;

/// Where the bearer token lives. Same directory as `settings.json`.
fn config_dir(app: &tauri::AppHandle) -> PathBuf {
    get_app_data_dir(app)
}

/// Build the per-session executor factory.
///
/// `unit_prefs: None` on purpose — an external agent gets raw ECU units, not
/// whatever the user happens to have the UI set to. Display conversion is a
/// human-facing concern, and a silently °F-converted coolant reading would
/// be worse than useless to a model doing arithmetic on it.
fn executor_factory(app: &tauri::AppHandle) -> ExecutorFactory {
    let app = app.clone();
    Arc::new(move || {
        Arc::new(LiveReadExecutor::new(app.clone(), None)) as Arc<dyn ReadToolExecutor>
    })
}

/// Whether the AI capability tier permits gauge/dashboard proposals.
///
/// The MCP surface mirrors the in-app tier: `ui` and `config` allow gauge
/// proposes, `read` and `tune` do not. `tune` intentionally does not — gauge
/// design is a sibling authority, not a lesser one.
fn ui_tier_enabled(app: &tauri::AppHandle) -> bool {
    use libretune_core::agent::tools::{tool_names, CapabilityTier};
    let tier = CapabilityTier::parse(&crate::load_settings(app).ai_capability_tier);
    tier.allows(tool_names::PROPOSE_GAUGE)
}

/// Staging sink: MCP gauge/dashboard proposals land in the app's review
/// queue instead of being applied. The event lets an open queue refresh
/// immediately.
struct AppProposalSink {
    app: tauri::AppHandle,
}

impl ProposalSink for AppProposalSink {
    fn stage(&self, proposal: libretune_core::agent::gauge::GaugeProposal) -> Result<u64, String> {
        use tauri::{Emitter, Manager};
        // Re-checked per call: a session that started while the tier allowed
        // gauges must stop staging if the user lowers it mid-session.
        if !ui_tier_enabled(&self.app) {
            return Err(
                "gauge proposals are disabled: set AI Assistant → Capability to \
                 'Gauges' (or 'Full control') to allow them"
                    .to_string(),
            );
        }
        let store = &self.app.state::<AppState>().staged_proposals;
        let id = store.stage(proposal, "mcp")?;
        let _ = self.app.emit("gauge:proposals_staged", id);
        Ok(id)
    }
}

fn proposal_sink(app: &tauri::AppHandle) -> Option<Arc<dyn ProposalSink>> {
    if !ui_tier_enabled(app) {
        return None;
    }
    Some(Arc::new(AppProposalSink { app: app.clone() }))
}

/// Read staged MCP proposals for the in-app review queue.
#[tauri::command]
pub async fn agent_list_staged_proposals(
    state: tauri::State<'_, AppState>,
) -> Result<Vec<crate::mcp::proposals::StagedProposal>, String> {
    Ok(state.staged_proposals.list())
}

/// Apply one staged MCP proposal through the same validated write path as
/// the in-app assistant.
///
/// The proposal is only removed on a successful write: a failed apply keeps
/// it in the queue so the user can inspect the error and retry, matching the
/// in-app review queue's behaviour.
#[tauri::command]
pub async fn agent_apply_staged_proposal(
    app: tauri::AppHandle,
    id: u64,
) -> Result<crate::commands::agent::GaugeApplyResult, String> {
    use tauri::Manager;
    let staged = app
        .state::<AppState>()
        .staged_proposals
        .get(id)
        .ok_or_else(|| format!("staged proposal {id} no longer exists"))?;
    let result = crate::commands::agent::apply_gauge_proposal_impl(&app, &staged.proposal).await?;
    if result.applied {
        app.state::<AppState>().staged_proposals.remove(id);
    }
    Ok(result)
}

/// Discard one staged MCP proposal without applying it.
#[tauri::command]
pub async fn agent_discard_staged_proposal(
    state: tauri::State<'_, AppState>,
    id: u64,
) -> Result<bool, String> {
    Ok(state.staged_proposals.remove(id))
}

/// Server status for the Settings UI. `port` is the *bound* port while
/// running (meaningful even when the configured port was 0) and 0 when
/// stopped.
#[derive(Debug, Clone, Serialize)]
pub struct McpStatus {
    pub running: bool,
    pub port: u16,
    /// Gauge/dashboard proposals staged by external clients and not yet
    /// reviewed. Surfaced here so Settings can point at the queue.
    pub pending_proposals: usize,
}

fn status_of(state: &McpServerState, pending_proposals: usize) -> McpStatus {
    let (running, port) = match state.local_addr() {
        Some(addr) => (true, addr.port()),
        None => (false, 0),
    };
    McpStatus {
        running,
        port,
        pending_proposals,
    }
}

#[tauri::command]
pub async fn mcp_status(
    app: tauri::AppHandle,
    state: tauri::State<'_, McpServerState>,
) -> Result<McpStatus, String> {
    use tauri::Manager;
    let pending = app.state::<AppState>().staged_proposals.len();
    Ok(status_of(&state, pending))
}

/// Enable or disable the server, persisting the choice and reconciling the
/// socket in one step.
///
/// A failed reconcile (a taken port, most often) rolls the persisted setting
/// back — otherwise the app would keep believing MCP is on, retry the same
/// doomed bind on every launch, and show a checkbox that disagrees with the
/// status line beside it.
#[tauri::command]
pub async fn mcp_set_enabled(
    app: tauri::AppHandle,
    state: tauri::State<'_, McpServerState>,
    enabled: bool,
) -> Result<McpStatus, String> {
    let (previous, port) = crate::with_settings(&app, |s| {
        let previous = s.mcp_enabled;
        s.mcp_enabled = enabled;
        (previous, s.mcp_port)
    });

    if let Err(e) = reconcile_mcp_server(
        &state,
        executor_factory(&app),
        config_dir(&app),
        enabled,
        port,
        proposal_sink(&app),
    )
    .await
    {
        crate::with_settings(&app, |s| s.mcp_enabled = previous);
        return Err(e);
    }
    let pending = app.state::<AppState>().staged_proposals.len();
    Ok(status_of(&state, pending))
}

/// Change the listening port. Restarts the server when it is running, and
/// rolls the setting back if the new port cannot be bound.
#[tauri::command]
pub async fn mcp_set_port(
    app: tauri::AppHandle,
    state: tauri::State<'_, McpServerState>,
    port: u16,
) -> Result<McpStatus, String> {
    if port < MIN_MCP_PORT {
        return Err(format!("Port must be {MIN_MCP_PORT} or higher"));
    }
    let (previous, enabled) = crate::with_settings(&app, |s| {
        let previous = s.mcp_port;
        s.mcp_port = port;
        (previous, s.mcp_enabled)
    });

    if let Err(e) = reconcile_mcp_server(
        &state,
        executor_factory(&app),
        config_dir(&app),
        enabled,
        port,
        proposal_sink(&app),
    )
    .await
    {
        crate::with_settings(&app, |s| s.mcp_port = previous);
        return Err(e);
    }
    let pending = app.state::<AppState>().staged_proposals.len();
    Ok(status_of(&state, pending))
}

/// The current bearer token, minting one on first read.
#[tauri::command]
pub async fn mcp_get_token(app: tauri::AppHandle) -> Result<String, String> {
    load_or_create_token(&config_dir(&app))
}

/// Mint a fresh token, invalidating the old one immediately.
#[tauri::command]
pub async fn mcp_regenerate_token(
    app: tauri::AppHandle,
    state: tauri::State<'_, McpServerState>,
) -> Result<String, String> {
    regenerate_and_restart(
        &state,
        executor_factory(&app),
        config_dir(&app),
        proposal_sink(&app),
    )
    .await
}

/// Start the server at launch when it was left enabled. A no-op — not an
/// error — when disabled, which is every default install.
pub async fn start_on_boot(app: &tauri::AppHandle) -> Result<(), String> {
    use tauri::Manager;

    let settings = crate::load_settings(app);
    if !settings.mcp_enabled {
        return Ok(());
    }
    let state = app.state::<McpServerState>();
    reconcile_mcp_server(
        &state,
        executor_factory(app),
        config_dir(app),
        true,
        settings.mcp_port,
        proposal_sink(app),
    )
    .await
}
