/**
 * StagedProposals — gauge/dashboard proposals staged by *external* MCP
 * clients, awaiting an explicit human decision.
 *
 * These never pass through the in-app chat, so they are not part of
 * `ProposalQueue`'s state. The backend keeps them in memory; this component
 * mirrors that list, refreshes on the `gauge:proposals_staged` event, and
 * offers Apply / Discard. Apply goes through the same validated write path as
 * an in-app proposal, and a failed apply keeps the entry so it can be retried.
 */
import { useCallback, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Button } from '../common';
import type { GaugeApplyResult, StagedProposal } from '../../types/agent';

export interface StagedProposalsProps {
  /** Called with a human-readable note after a successful apply. */
  onApplied?: (message: string) => void;
}

export function StagedProposals({ onApplied }: StagedProposalsProps) {
  const [staged, setStaged] = useState<StagedProposal[]>([]);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const list = await invoke<StagedProposal[]>('agent_list_staged_proposals');
      setStaged(Array.isArray(list) ? list : []);
    } catch {
      // No Tauri backend (tests) or the command is unavailable — render nothing.
      setStaged([]);
    }
  }, []);

  useEffect(() => {
    void refresh();
    let unlisten: (() => void) | undefined;
    (async () => {
      try {
        const { listen } = await import('@tauri-apps/api/event');
        unlisten = await listen('gauge:proposals_staged', () => void refresh());
      } catch {
        // non-fatal
      }
    })();
    return () => {
      unlisten?.();
    };
  }, [refresh]);

  const apply = async (id: number) => {
    setError(null);
    try {
      const result = await invoke<GaugeApplyResult>('agent_apply_staged_proposal', { id });
      if (result?.applied) {
        onApplied?.(`Applied proposal ${id} — written to ${result.path}`);
      } else {
        setError(result?.error ?? 'apply failed');
      }
    } catch (e) {
      setError(String(e));
    }
    void refresh();
  };

  const discard = async (id: number) => {
    setError(null);
    try {
      await invoke('agent_discard_staged_proposal', { id });
    } catch (e) {
      setError(String(e));
    }
    void refresh();
  };

  if (staged.length === 0) return null;

  return (
    <div className="staged-proposals">
      <div className="gauge-proposals-title">
        External agent proposals ({staged.length})
      </div>
      <p className="proposal-staged-hint">
        Staged by MCP clients. Nothing is applied until you approve it here.
      </p>
      <ul className="proposal-list">
        {staged.map((s) => {
          const validation = s.proposal.validation;
          const failed = validation.status === 'failed';
          return (
            <li key={s.id} className="proposal-item">
              <div className="proposal-item-main">
                <span className="proposal-kind-badge">{s.source}</span>
                <span className="proposal-item-label">{s.proposal.title}</span>
              </div>
              {s.proposal.reason && (
                <div className="proposal-item-reason">{s.proposal.reason}</div>
              )}
              {validation.status === 'failed' ? (
                <div className="proposal-item-errors">
                  {validation.errors.map((e, j) => (
                    <div key={j}>• {e}</div>
                  ))}
                </div>
              ) : (
                validation.warnings.map((w, j) => (
                  <div key={j} className="proposal-item-warnings">
                    • {w}
                  </div>
                ))
              )}
              <div className="proposal-item-buttons">
                <Button
                  variant="primary"
                  size="sm"
                  disabled={failed}
                  onClick={() => void apply(s.id)}
                >
                  Apply
                </Button>
                <Button variant="ghost" size="sm" onClick={() => void discard(s.id)}>
                  Discard
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
      {error && <div className="proposal-apply-error">{error}</div>}
    </div>
  );
}
