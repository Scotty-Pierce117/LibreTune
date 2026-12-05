/**
 * New / duplicate cluster dialog.
 *
 * A cluster is a dashboard plus the gauges it references, so "creating" one
 * means choosing a name and a starting point, and "duplicating" means copying
 * the current one under a new name. Both paths end in
 * `duplicateCluster`/`blankCluster` (see `clusterOps.ts`), which own the id
 * remapping.
 *
 * The dialog is mounted only while open (the parent renders it conditionally)
 * so closing discards the draft; there is no prop-to-state sync effect to
 * fight with.
 */

import { useState } from 'react';
import Dialog from '../common/Dialog';
import { Button } from '../common/Button';
import { uniqueName } from './clusterOps';

export interface ClusterTemplateOption {
  /** Dashboard file path, or `''` for a blank cluster. */
  path: string;
  name: string;
  /** Gauges the source cluster references, for the preview line. */
  gaugeCount: number;
}

export interface ClusterDialogProps {
  mode: 'new' | 'duplicate';
  /** Current cluster name (duplicate mode prefills "<name> copy"). */
  currentName: string;
  /** Existing clusters offered as a starting point (new mode). */
  templates: readonly ClusterTemplateOption[];
  /** Names already taken, so a hand-typed collision is shown before saving. */
  existingNames: readonly string[];
  /** Suggested name, already de-duplicated by the caller. */
  suggestion: string;
  /** True while a previous create/duplicate is still writing. */
  busy?: boolean;
  onCancel: () => void;
  onCreate: (options: { name: string; templatePath: string | null }) => void;
}

/** Names longer than this produce unwieldy files (and Windows path limits). */
const MAX_NAME = 60;

export default function ClusterDialog({
  mode,
  currentName,
  templates,
  existingNames,
  suggestion,
  busy = false,
  onCancel,
  onCreate,
}: ClusterDialogProps) {
  const [name, setName] = useState(suggestion);
  const [template, setTemplate] = useState<string>('');

  const trimmed = name.trim();
  const resolved = trimmed ? uniqueName(existingNames, trimmed) : '';
  const renamed = resolved !== trimmed;
  const chosen = templates.find((t) => t.path === template) ?? null;

  const submit = () => {
    if (!trimmed || busy) return;
    onCreate({ name: resolved, templatePath: template || null });
  };

  return (
    <Dialog
      open
      onClose={onCancel}
      title={mode === 'new' ? 'New cluster' : 'Duplicate cluster'}
      size="sm"
    >
      <Dialog.Body>
        <p className="cluster-dialog-hint">
          {mode === 'new'
            ? 'A cluster is a dashboard plus the gauges it uses. Start blank, or copy an existing cluster as a base.'
            : `Copies "${currentName}" and every gauge it uses. The copy is independent — editing it never touches the original.`}
        </p>

        <label className="cluster-dialog-field">
          <span>Name</span>
          <input
            className="insp-input"
            type="text"
            autoFocus
            maxLength={MAX_NAME}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              // An IME confirm keystroke is not a submit.
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) submit();
            }}
          />
        </label>
        {renamed && (
          <p className="cluster-dialog-hint">Will be saved as “{resolved}”.</p>
        )}

        {mode === 'new' && (
          <label className="cluster-dialog-field">
            <span>Start from</span>
            <select
              className="insp-input"
              value={template}
              onChange={(e) => setTemplate(e.target.value)}
            >
              <option value="">Blank cluster</option>
              {templates.map((t) => (
                <option key={t.path} value={t.path}>
                  {t.name} ({t.gaugeCount} gauge{t.gaugeCount === 1 ? '' : 's'})
                </option>
              ))}
            </select>
          </label>
        )}

        {mode === 'new' && chosen && (
          <p className="cluster-dialog-hint">
            Copies {chosen.gaugeCount} gauge{chosen.gaugeCount === 1 ? '' : 's'} and their placements
            from “{chosen.name}”.
          </p>
        )}
      </Dialog.Body>
      <Dialog.Footer>
        <Button variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
        <Button variant="primary" disabled={!trimmed || busy} onClick={submit}>
          {busy ? 'Working…' : mode === 'new' ? 'Create' : 'Duplicate'}
        </Button>
      </Dialog.Footer>
    </Dialog>
  );
}
