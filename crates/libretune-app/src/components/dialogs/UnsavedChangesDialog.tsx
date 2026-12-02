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
  onCancel: () => void;
  onSave: () => void;
  onDiscard: () => void;
}

export function UnsavedChangesDialog({
  open,
  tabTitle,
  onCancel,
  onSave,
  onDiscard,
}: UnsavedChangesDialogProps) {
  return (
    <Dialog
      open={open}
      onClose={onCancel}
      title="Unsaved changes"
      size="sm"
      closeOnBackdrop={false}
    >
      <Dialog.Body>
        <p>
          <strong>{tabTitle ?? 'This tab'}</strong> has tune changes that have not
          been saved. Saving writes them to the project tune file so the next
          session starts from them.
        </p>
        <p className="dialog-form-note">
          Closing the tab does not undo the changes, but they are lost if the app
          closes without saving. Burn from the toolbar when they should go to the
          ECU's flash.
        </p>
      </Dialog.Body>
      <Dialog.Footer>
        <Button variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
        <Button variant="danger" onClick={onDiscard}>
          Close without saving
        </Button>
        <Button variant="primary" onClick={onSave}>
          Save tune
        </Button>
      </Dialog.Footer>
    </Dialog>
  );
}
