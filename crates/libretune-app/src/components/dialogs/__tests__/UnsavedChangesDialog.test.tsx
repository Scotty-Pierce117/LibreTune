/**
 * Closing a dirty tab asks first. The dialog itself only has to route the
 * three choices - the decision to ask lives in App's close handler.
 */
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { UnsavedChangesDialog } from '../UnsavedChangesDialog';

function renderDialog(overrides: Partial<Parameters<typeof UnsavedChangesDialog>[0]> = {}) {
  const props = {
    open: true,
    tabTitle: 'Fuel VE Table 1',
    onCancel: vi.fn(),
    onSave: vi.fn(),
    onDiscard: vi.fn(),
    ...overrides,
  };
  render(<UnsavedChangesDialog {...props} />);
  return props;
}

describe('UnsavedChangesDialog', () => {
  it('names the tab that has unsaved changes', () => {
    renderDialog();
    expect(screen.getByText('Fuel VE Table 1')).toBeInTheDocument();
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
  });

  it('routes save, discard and cancel to their own handlers', () => {
    const props = renderDialog();

    fireEvent.click(screen.getByRole('button', { name: /save tune/i }));
    expect(props.onSave).toHaveBeenCalledTimes(1);
    expect(props.onDiscard).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /close without saving/i }));
    expect(props.onDiscard).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /cancel/i }));
    expect(props.onCancel).toHaveBeenCalledTimes(1);
  });

  it('falls back to a neutral label when no tab title is known', () => {
    renderDialog({ tabTitle: null });
    expect(screen.getByText('This tab')).toBeInTheDocument();
  });

  it('uses project wording when the whole project is closing', () => {
    render(
      <UnsavedChangesDialog
        open
        scope="project"
        tabTitle="SPTuner_RevB"
        onCancel={vi.fn()}
        onSave={vi.fn()}
        onDiscard={vi.fn()}
      />,
    );

    expect(screen.getByText('SPTuner_RevB')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /close project without saving/i }),
    ).toBeInTheDocument();
    expect(screen.getByText(/closing the project discards them/i)).toBeInTheDocument();
  });
});
