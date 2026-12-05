/**
 * Close confirmation for a tab whose tune changes are not saved yet.
 *
 * VS Code asks before closing a dirty editor. The equivalent here is a tune
 * edit that exists only in the working copy: closing the tab does not undo it,
 * but it is the moment the user expects to be asked. "Save" writes the project
 * tune; burning is deliberately not on this dialog because it is a flash write
 * with its own confirmation.
 */

import { Dialog, Button } from '../common';

interface UnsavedChangesDialogProps {
  open: boolean;
  tabTitle: string | null;
  /** A tab close or a whole-project close changes the wording and the button. */
  scope?: 'tab' | 'project';
  onCancel: () => void;
  onSave: () => void;
  onDiscard: () => void;
}

export function UnsavedChangesDialog({
  open,
  tabTitle,
  scope = 'tab',
  onCancel,
  onSave,
  onDiscard,
}: UnsavedChangesDialogProps) {
  const isProject = scope === 'project';
  return (
    <Dialog
      open={open}
      onClose={onCancel}
      title="Unsaved changes"
      size="sm"
      closeOnBackdrop={false}
    >
      <Dialog.Body>
        {isProject ? (
          <>
            <p>
              <strong>{tabTitle ?? 'This project'}</strong> has tune changes that
              have not been saved. Closing the project discards them unless they
              are saved first.
            </p>
            <p className="dialog-form-note">
              Saving writes the project tune file. Burn from the toolbar when the
              changes should also go to the ECU's flash.
            </p>
          </>
        ) : (
          <>
            <p>
              <strong>{tabTitle ?? 'This tab'}</strong> has tune changes that have
              not been saved. Saving writes them to the project tune file so the
              next session starts from them.
            </p>
            <p className="dialog-form-note">
              Closing the tab does not undo the changes, but they are lost if the
              app closes without saving. Burn from the toolbar when they should go
              to the ECU's flash.
            </p>
          </>
        )}
      </Dialog.Body>
      <Dialog.Footer>
        <Button variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
        <Button variant="danger" onClick={onDiscard}>
          {isProject ? 'Close project without saving' : 'Close without saving'}
        </Button>
        <Button variant="primary" onClick={onSave}>
          Save tune
        </Button>
      </Dialog.Footer>
    </Dialog>
  );
}
