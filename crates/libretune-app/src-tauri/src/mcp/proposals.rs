//! Staged gauge/dashboard proposals from external MCP clients.
//!
//! Proposals produced by an MCP client cannot pop up in the in-app chat
//! (there is no chat). They are staged here instead, and the app's review
//! queue lists them for explicit approval. Nothing is applied by the MCP
//! layer itself.
//!
//! The store is deliberately in-memory and bounded: a restart drops anything
//! un-reviewed (a stale proposal against a closed app is not useful), and the
//! cap stops a misbehaving client from growing it without end.

use std::sync::Mutex;

use libretune_core::agent::gauge::GaugeProposal;
use serde::{Deserialize, Serialize};

/// Maximum un-reviewed proposals kept at once.
pub const MAX_STAGED_PROPOSALS: usize = 32;

/// One proposal waiting for a human decision.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StagedProposal {
    pub id: u64,
    /// Unix epoch milliseconds.
    pub created_at_ms: u64,
    /// Who staged it (`mcp`, future: `plugin`).
    pub source: String,
    pub proposal: GaugeProposal,
}

#[derive(Default)]
struct Inner {
    next_id: u64,
    items: Vec<StagedProposal>,
}

/// In-memory FIFO of un-reviewed proposals.
#[derive(Default)]
pub struct StagedProposalStore {
    inner: Mutex<Inner>,
}

impl StagedProposalStore {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(Inner {
                next_id: 1,
                items: Vec::new(),
            }),
        }
    }

    /// Stage one proposal and return its id. When the cap is reached the
    /// oldest entry is dropped so the newest (most relevant) survives.
    pub fn stage(&self, proposal: GaugeProposal, source: &str) -> Result<u64, String> {
        let mut inner = self.inner.lock().map_err(|_| "proposal store poisoned")?;
        while inner.items.len() >= MAX_STAGED_PROPOSALS {
            inner.items.remove(0);
        }
        let id = inner.next_id;
        inner.next_id += 1;
        inner.items.push(StagedProposal {
            id,
            created_at_ms: now_ms(),
            source: source.to_string(),
            proposal,
        });
        Ok(id)
    }

    /// Snapshot of everything still awaiting review, oldest first.
    pub fn list(&self) -> Vec<StagedProposal> {
        self.inner
            .lock()
            .map(|inner| inner.items.clone())
            .unwrap_or_default()
    }

    /// Clone one proposal without removing it (used by the apply path, which
    /// keeps it around when the write fails so the user can retry).
    pub fn get(&self, id: u64) -> Option<StagedProposal> {
        let inner = self.inner.lock().ok()?;
        inner.items.iter().find(|p| p.id == id).cloned()
    }

    /// Remove and return one proposal (the apply path).
    pub fn take(&self, id: u64) -> Option<StagedProposal> {
        let mut inner = self.inner.lock().ok()?;
        let index = inner.items.iter().position(|p| p.id == id)?;
        Some(inner.items.remove(index))
    }

    /// Drop one proposal without applying it.
    pub fn remove(&self, id: u64) -> bool {
        let Ok(mut inner) = self.inner.lock() else {
            return false;
        };
        let before = inner.items.len();
        inner.items.retain(|p| p.id != id);
        inner.items.len() != before
    }

    /// Number of proposals awaiting review (used by tests and status UIs).
    #[cfg_attr(not(test), allow(dead_code))]
    pub fn len(&self) -> usize {
        self.inner.lock().map(|i| i.items.len()).unwrap_or(0)
    }

    #[cfg_attr(not(test), allow(dead_code))]
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// How the MCP handler stages proposals without knowing about Tauri/AppState.
pub trait ProposalSink: Send + Sync {
    fn stage(&self, proposal: GaugeProposal) -> Result<u64, String>;
}

#[cfg(test)]
mod tests {
    use super::*;
    use libretune_core::agent::gauge::{painter_proposal, GaugeProposalKind};
    use serde_json::json;

    fn sample() -> GaugeProposal {
        painter_proposal(&json!({
            "gauge_id": "01J8DASHRPM000000000000000",
            "source": "function drawDynamic(ctx) { ctx.sink.fill(); }"
        }))
    }

    #[test]
    fn stages_with_incrementing_ids_and_lists_oldest_first() {
        let store = StagedProposalStore::new();
        let a = store.stage(sample(), "mcp").unwrap();
        let b = store.stage(sample(), "mcp").unwrap();
        assert_eq!((a, b), (1, 2));
        let list = store.list();
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].id, 1);
        assert_eq!(list[0].source, "mcp");
        assert_eq!(list[0].proposal.kind, GaugeProposalKind::PainterCode);
    }

    #[test]
    fn get_peeks_without_removing() {
        let store = StagedProposalStore::new();
        let id = store.stage(sample(), "mcp").unwrap();
        assert_eq!(store.get(id).expect("present").id, id);
        assert_eq!(store.len(), 1, "get must not consume the proposal");
        assert!(store.get(id + 1).is_none());
    }

    #[test]
    fn take_removes_and_returns_the_item() {
        let store = StagedProposalStore::new();
        let id = store.stage(sample(), "mcp").unwrap();
        let taken = store.take(id).expect("present");
        assert_eq!(taken.id, id);
        assert!(store.list().is_empty());
        assert!(store.take(id).is_none());
    }

    #[test]
    fn remove_discards_without_returning() {
        let store = StagedProposalStore::new();
        let id = store.stage(sample(), "mcp").unwrap();
        assert!(store.remove(id));
        assert!(!store.remove(id));
        assert!(store.is_empty());
    }

    #[test]
    fn cap_drops_the_oldest_entry() {
        let store = StagedProposalStore::new();
        for _ in 0..MAX_STAGED_PROPOSALS + 3 {
            store.stage(sample(), "mcp").unwrap();
        }
        let list = store.list();
        assert_eq!(list.len(), MAX_STAGED_PROPOSALS);
        // The first three were evicted.
        assert_eq!(list[0].id, 4);
    }
}
