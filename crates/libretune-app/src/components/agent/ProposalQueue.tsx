/**
 * ProposalQueue — the review surface for LLM-proposed actions.
 *
 * Every proposal the assistant emits flows here. The user reviews each item,
 * sees its validation status / safety tier / clamp notice, and either accepts
 * or rejects it. Accepted items are staged via `agent_apply_proposals`.
 *
 * The assistant NEVER applies anything directly. This queue is the human gate.
 */
import { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { validatePainterSource } from '@libretune/gauge-core';
import { Button } from '../common';
import type {
  AgentAction,
  ApplyProposalsResponse,
  GaugeProposal,
  GaugeApplyResult,
  ProposedAction,
} from '../../types/agent';
import './AgentPanel.css';

export interface ProposalQueueProps {
  /** Proposed tune actions currently awaiting review. */
  proposed: ProposedAction[];
  /** Proposed gauge/dashboard changes (Ui tier). */
  gaugeProposed?: GaugeProposal[];
  /** Clear the queue (after applying / dismissing). */
  onClear: () => void;
  /** Notified when items are applied (so the parent can refresh views / report). */
  onApplied?: (response: ApplyProposalsResponse) => void;
}

/** Render a human-readable label for an action. */
function actionLabel(a: AgentAction): string {
  switch (a.type) {
    case 'TableEdit':
      return `Set ${a.data.table_name}[${a.data.x_index},${a.data.y_index}] = ${a.data.new_value}`;
    case 'ConstantChange':
      return `Set ${a.data.constant_name} = ${a.data.new_value}`;
    case 'BulkOperation':
      return `${a.data.operation} on ${a.data.table_name} (${a.data.cells.length} cells)`;
    case 'Pause':
      return `Pause ${a.data.duration_ms}ms`;
    case 'SendCommand':
      return `Command: ${a.data.command}`;
  }
}

function tierBadgeClass(tier: ProposedAction['safety_tier']): string {
  return `proposal-tier proposal-tier-${tier}`;
}

function tierLabel(tier: ProposedAction['safety_tier']): string {
  switch (tier) {
    case 'safe':
      return 'Safe';
    case 'caution':
      return 'Caution';
    case 'dangerous':
      return 'Dangerous';
  }
}

export function ProposalQueue({ proposed, gaugeProposed = [], onClear, onApplied }: ProposalQueueProps) {
  // Track per-item accepted/rejected state by index. An item not in the map
  // is still undecided.
  const [decisions, setDecisions] = useState<Record<number, boolean>>({});
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [batchWarnings, setBatchWarnings] = useState<string[]>([]);

  const setDecision = (idx: number, accept: boolean) => {
    setDecisions((prev) => ({ ...prev, [idx]: accept }));
  };

  const acceptedActions: AgentAction[] = proposed
    .filter((_, i) => decisions[i] === true && proposed[i].validation.status !== 'failed')
    .map((p) => p.action);

  const acceptCount = proposed.filter((_, i) => decisions[i] === true).length;

  const applyAll = async () => {
    if (acceptedActions.length === 0) return;
    setApplying(true);
    setApplyError(null);
    setBatchWarnings([]);
    try {
      const response = await invoke<ApplyProposalsResponse>('agent_apply_proposals', {
        request: { actions: acceptedActions },
      });
      setBatchWarnings(response.batch_warnings ?? []);
      onApplied?.(response);
      onClear();
      setDecisions({});
    } catch (e) {
      setApplyError(String(e));
    } finally {
      setApplying(false);
    }
  };

  if (proposed.length === 0 && gaugeProposed.length === 0) {
    return (
      <div className="proposal-queue-empty">
        No proposed changes. Ask the assistant to tune, configure, or design a gauge.
      </div>
    );
  }

  return (
    <div className="proposal-queue">
      {gaugeProposed.length > 0 && (
        <GaugeProposalList items={gaugeProposed} onApplied={() => onClear()} />
      )}
      {proposed.length > 0 && (
        <>
      <div className="proposal-queue-header">
        <span className="proposal-queue-title">
          Proposed changes ({proposed.length})
        </span>
        <div className="proposal-queue-actions">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              const next: Record<number, boolean> = {};
              proposed.forEach((_, i) => {
                next[i] = proposed[i].validation.status !== 'failed';
              });
              setDecisions(next);
            }}
          >
            Accept all valid
          </Button>
          <Button variant="ghost" size="sm" onClick={onClear}>
            Reject all
          </Button>
        </div>
      </div>

      <ul className="proposal-list">
        {proposed.map((p, i) => {
          const decided = decisions[i];
          const failed = p.validation.status === 'failed';
          return (
            <li
              key={i}
              className={`proposal-item${decided === false ? ' rejected' : ''}${
                decided === true ? ' accepted' : ''
              }`}
            >
              <div className="proposal-item-main">
                <span className={tierBadgeClass(p.safety_tier)}>{tierLabel(p.safety_tier)}</span>
                <span className="proposal-item-label">{actionLabel(p.action)}</span>
              </div>

              {p.reason && <div className="proposal-item-reason">{p.reason}</div>}

              {p.clamp_reason && (
                <div className="proposal-item-clamp">
                  Clamped{p.clamped_from !== null ? ` from ${p.clamped_from}` : ''}: {p.clamp_reason}
                </div>
              )}

              {failed ? (
                <div className="proposal-item-errors">
                  {p.validation.status === 'failed' &&
                    p.validation.errors.map((e, j) => <div key={j}>• {e}</div>)}
                </div>
              ) : p.validation.status === 'ok' && p.validation.warnings.length > 0 ? (
                <div className="proposal-item-warnings">
                  {p.validation.warnings.map((w, j) => (
                    <div key={j}>• {w}</div>
                  ))}
                </div>
              ) : null}

              <div className="proposal-item-buttons">
                <Button
                  variant={decided === true ? 'primary' : 'ghost'}
                  size="sm"
                  disabled={failed}
                  onClick={() => setDecision(i, true)}
                >
                  Accept
                </Button>
                <Button
                  variant={decided === false ? 'danger' : 'ghost'}
                  size="sm"
                  onClick={() => setDecision(i, false)}
                >
                  Reject
                </Button>
              </div>
            </li>
          );
        })}
      </ul>

      {applyError && <div className="proposal-apply-error">{applyError}</div>}

      {batchWarnings.length > 0 && (
        <div className="proposal-batch-warnings">
          {batchWarnings.map((w, i) => (
            <div key={i}>• {w}</div>
          ))}
        </div>
      )}

      <div className="proposal-queue-footer">
        <Button
          variant="primary"
          onClick={applyAll}
          disabled={applying || acceptCount === 0}
        >
          {applying
            ? 'Applying…'
            : `Stage ${acceptCount} accepted change${acceptCount === 1 ? '' : 's'} (does not burn)`}
        </Button>
      </div>
        </>
      )}
    </div>
  );
}

/**
 * Gauge/dashboard proposals (Ui capability tier).
 *
 * Applied individually through `agent_apply_gauge_proposal`, which
 * re-validates the document and writes it into the dashboards library.
 * Custom painter source is statically validated again here (the app's
 * validator) before the button enables.
 */
function GaugeProposalList({
  items,
  onApplied,
}: {
  items: GaugeProposal[];
  onApplied?: (message: string) => void;
}) {
  const [applied, setApplied] = useState<Record<number, string>>({});
  const [errors, setErrors] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState<number | null>(null);

  const apply = async (index: number) => {
    setBusy(index);
    setErrors((prev) => ({ ...prev, [index]: '' }));
    try {
      const result = await invoke<GaugeApplyResult>('agent_apply_gauge_proposal', {
        proposal: items[index],
      });
      if (result.applied) {
        setApplied((prev) => ({ ...prev, [index]: result.path }));
        onApplied?.(`Applied "${items[index].title}"`);
      } else {
        setErrors((prev) => ({ ...prev, [index]: result.error ?? 'apply failed' }));
      }
    } catch (e) {
      setErrors((prev) => ({ ...prev, [index]: String(e) }));
    } finally {
      setBusy(null);
    }
  };

  const sourceCheck = (p: GaugeProposal): string | null => {
    if (p.kind !== 'painter_code' || !p.painter_source) return null;
    const result = validatePainterSource(p.painter_source);
    if (result.ok) return null;
    return result.diagnostics
      .map((d) => `${d.line != null ? `L${d.line}:${d.column ?? 0} ` : ''}${d.message}`)
      .join('; ');
  };

  return (
    <div className="gauge-proposals">
      <div className="gauge-proposals-title">
        Gauge &amp; dashboard changes ({items.length})
      </div>
      <ul className="proposal-list">
        {items.map((p, i) => {
          const failed = p.validation.status === 'failed';
          const sourceError = sourceCheck(p);
          const done = applied[i];
          return (
            <li key={i} className={`proposal-item${done ? ' accepted' : ''}`}>
              <div className="proposal-item-main">
                <span className="proposal-kind-badge">
                  {p.kind === 'gauge'
                    ? 'Gauge'
                    : p.kind === 'painter_code'
                      ? 'Renderer code'
                      : 'Dashboard'}
                </span>
                <span className="proposal-item-label">{p.title}</span>
              </div>

              {p.reason && <div className="proposal-item-reason">{p.reason}</div>}

              {failed ? (
                <div className="proposal-item-errors">
                  {p.validation.status === 'failed' &&
                    p.validation.errors.map((e, j) => <div key={j}>• {e}</div>)}
                </div>
              ) : (
                p.validation.status === 'ok' &&
                p.validation.warnings.length > 0 && (
                  <div className="proposal-item-warnings">
                    {p.validation.warnings.map((w, j) => (
                      <div key={j}>• {w}</div>
                    ))}
                  </div>
                )
              )}

              {p.painter_source && (
                <details className="gauge-proposal-code">
                  <summary>Renderer source ({p.painter_source.length} bytes)</summary>
                  <pre>{p.painter_source}</pre>
                </details>
              )}
              {p.dashboard != null && (
                <details className="gauge-proposal-code">
                  <summary>Dashboard JSON</summary>
                  <pre>{JSON.stringify(p.dashboard, null, 2)}</pre>
                </details>
              )}
              {p.gauge != null && (
                <details className="gauge-proposal-code">
                  <summary>Gauge JSON</summary>
                  <pre>{JSON.stringify(p.gauge, null, 2)}</pre>
                </details>
              )}

              {sourceError && (
                <div className="proposal-item-errors">
                  <div>• static validation failed: {sourceError}</div>
                </div>
              )}
              {errors[i] && <div className="proposal-item-errors">• {errors[i]}</div>}
              {done && <div className="proposal-item-warnings">• Written to {done}</div>}

              <div className="proposal-item-buttons">
                <Button
                  variant="primary"
                  size="sm"
                  disabled={!!done || failed || busy === i || !!sourceError}
                  onClick={() => void apply(i)}
                >
                  {done ? 'Applied' : busy === i ? 'Applying…' : 'Apply'}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
