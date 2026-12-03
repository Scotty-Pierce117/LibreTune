/**
 * Channel remap dialog — shown when an imported dashboard references
 * channels that do not exist in the current tune.
 *
 * Every mismatch gets a select preselected with the closest name match;
 * "keep as-is" leaves the gauge displaying nothing until the user fixes it
 * in the designer.
 */

import { useState } from 'react';
import type { ChannelMismatch } from './dashboardIO';

interface ChannelRemapDialogProps {
  mismatches: readonly ChannelMismatch[];
  availableChannels: readonly string[];
  onCancel: () => void;
  onConfirm: (mapping: Record<string, string | null>) => void;
}

export default function ChannelRemapDialog({
  mismatches,
  availableChannels,
  onCancel,
  onConfirm,
}: ChannelRemapDialogProps) {
  const [mapping, setMapping] = useState<Record<string, string | null>>(() =>
    Object.fromEntries(mismatches.map((m) => [m.gaugeId, m.suggestion ?? null])),
  );

  if (mismatches.length === 0) return null;

  return (
    <div className="studio-overlay" role="dialog" aria-modal="true" aria-label="Remap channels">
      <div className="remap-panel">
        <header className="studio-header">
          <h3>Remap channels</h3>
          <span className="studio-hint">
            {mismatches.length} imported gauge{mismatches.length === 1 ? '' : 's'} reference
            channels this tune does not provide.
          </span>
        </header>

        <div className="remap-body">
          <table className="remap-table">
            <thead>
              <tr>
                <th>Gauge</th>
                <th>Channel in bundle</th>
                <th>Bind to</th>
              </tr>
            </thead>
            <tbody>
              {mismatches.map((m) => (
                <tr key={m.gaugeId}>
                  <td>{m.gaugeName}</td>
                  <td>
                    <code>{m.channel}</code>
                  </td>
                  <td>
                    <select
                      className="insp-input"
                      value={mapping[m.gaugeId] ?? ''}
                      onChange={(e) =>
                        setMapping((prev) => ({
                          ...prev,
                          [m.gaugeId]: e.target.value === '' ? null : e.target.value,
                        }))
                      }
                    >
                      <option value="">Keep as-is</option>
                      {availableChannels.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <footer className="remap-footer">
          <button type="button" className="dashboard-btn" onClick={onCancel}>
            Cancel import
          </button>
          <button type="button" className="dashboard-btn active" onClick={() => onConfirm(mapping)}>
            Import
          </button>
        </footer>
      </div>
    </div>
  );
}
