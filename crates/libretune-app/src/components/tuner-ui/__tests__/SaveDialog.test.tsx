/**
 * The Save dialog carries the "Don't show this again" preference. Ticking it
 * must persist `show_save_dialog=false`, and only when a save actually
 * succeeds - cancelling after ticking must not disable the dialog.
 */
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';

vi.mock('@tauri-apps/plugin-dialog', () => ({ save: vi.fn() }));

import { invoke } from '@tauri-apps/api/core';
import { SaveDialog } from '../dialogs/SaveDialog';

const saveTuneInfo = { signature: 'MS3 1.6.2', path: '/tmp/CurrentTune.msq', modified: true };

function mockInvoke() {
  (invoke as unknown as ReturnType<typeof vi.fn>).mockImplementation((cmd: string) => {
    if (cmd === 'get_tune_info') return Promise.resolve(saveTuneInfo);
    if (cmd === 'save_tune') return Promise.resolve('/tmp/CurrentTune.msq');
    return Promise.resolve();
  });
}

const renderDialog = (onSaved = vi.fn(), onClose = vi.fn()) =>
  render(<SaveDialog isOpen onClose={onClose} onSaved={onSaved} />);

describe('SaveDialog', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockInvoke();
  });

  it("persists show_save_dialog=false when 'Don't show this again' is ticked and the save succeeds", async () => {
    const onSaved = vi.fn();
    const onClose = vi.fn();
    renderDialog(onSaved, onClose);

    fireEvent.click(await screen.findByLabelText(/don't show this again/i));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('/tmp/CurrentTune.msq'));
    expect(invoke).toHaveBeenCalledWith('update_setting', {
      key: 'show_save_dialog',
      value: 'false',
    });
    expect(onClose).toHaveBeenCalled();
  });

  it('leaves the preference alone when the checkbox is not ticked', async () => {
    const onSaved = vi.fn();
    renderDialog(onSaved);

    fireEvent.click(await screen.findByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(invoke).not.toHaveBeenCalledWith('update_setting', {
      key: 'show_save_dialog',
      value: 'false',
    });
  });

  it('does not persist the preference when the dialog is cancelled', async () => {
    renderDialog();

    fireEvent.click(await screen.findByLabelText(/don't show this again/i));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(invoke).not.toHaveBeenCalledWith('update_setting', {
      key: 'show_save_dialog',
      value: 'false',
    });
  });
});
