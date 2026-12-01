import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useGlobalShortcuts, type UseGlobalShortcutsDeps } from '../useGlobalShortcuts';

function baseDeps(
  overrides: Partial<UseGlobalShortcutsDeps> = {}
): UseGlobalShortcutsDeps {
  return {
    isConnected: true,
    tuneModified: true,
    setConnectEcuWizardOpen: vi.fn(),
    setLoadDialogOpen: vi.fn(),
    setSaveDialogOpen: vi.fn(),
    setBurnDialogOpen: vi.fn(),
    closeActiveTab: vi.fn(),
    cycleTab: vi.fn(),
    ...overrides,
  };
}

/** Dispatch a keydown on window and hand back the event for assertions. */
function press(key: string, mods: Partial<KeyboardEventInit> = {}) {
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
    ...mods,
  });
  window.dispatchEvent(event);
  return event;
}

describe('useGlobalShortcuts', () => {
  describe('Ctrl+W closes the current tab', () => {
    it('calls closeActiveTab (Ctrl) and swallows the default action', () => {
      const closeActiveTab = vi.fn();
      renderHook(() => useGlobalShortcuts(baseDeps({ closeActiveTab })));

      const event = press('w', { ctrlKey: true });

      expect(closeActiveTab).toHaveBeenCalledTimes(1);
      // Without preventDefault the webview runs its own "close window"
      // accelerator, which would quit the app instead of closing the tab.
      expect(event.defaultPrevented).toBe(true);
    });

    it('works with Cmd on macOS', () => {
      const closeActiveTab = vi.fn();
      renderHook(() => useGlobalShortcuts(baseDeps({ closeActiveTab })));

      press('w', { metaKey: true });

      expect(closeActiveTab).toHaveBeenCalledTimes(1);
    });

    it('ignores a bare W (typing into a field must not close tabs)', () => {
      const closeActiveTab = vi.fn();
      renderHook(() => useGlobalShortcuts(baseDeps({ closeActiveTab })));

      const event = press('w');

      expect(closeActiveTab).not.toHaveBeenCalled();
      expect(event.defaultPrevented).toBe(false);
    });

    it('ignores Ctrl+Shift+W', () => {
      const closeActiveTab = vi.fn();
      renderHook(() => useGlobalShortcuts(baseDeps({ closeActiveTab })));

      press('W', { ctrlKey: true, shiftKey: true });

      expect(closeActiveTab).not.toHaveBeenCalled();
    });

    it('uses the latest callback after a re-render', () => {
      const first = vi.fn();
      const second = vi.fn();
      const { rerender } = renderHook(
        ({ closeActiveTab }) => useGlobalShortcuts(baseDeps({ closeActiveTab })),
        { initialProps: { closeActiveTab: first } }
      );
      rerender({ closeActiveTab: second });

      press('w', { ctrlKey: true });

      expect(first).not.toHaveBeenCalled();
      expect(second).toHaveBeenCalledTimes(1);
    });
  });

  describe('Ctrl+Tab cycles the tab strip', () => {
    it('asks for the next tab on Ctrl+Tab and swallows the default', () => {
      const cycleTab = vi.fn();
      renderHook(() => useGlobalShortcuts(baseDeps({ cycleTab })));

      const event = press('Tab', { ctrlKey: true });

      expect(cycleTab).toHaveBeenCalledWith(1);
      // Otherwise the webview moves focus out of the app instead.
      expect(event.defaultPrevented).toBe(true);
    });

    it('asks for the previous tab on Ctrl+Shift+Tab', () => {
      const cycleTab = vi.fn();
      renderHook(() => useGlobalShortcuts(baseDeps({ cycleTab })));

      const event = press('Tab', { ctrlKey: true, shiftKey: true });

      expect(cycleTab).toHaveBeenCalledWith(-1);
      expect(event.defaultPrevented).toBe(true);
    });

    it('uses Cmd on macOS', () => {
      const cycleTab = vi.fn();
      renderHook(() => useGlobalShortcuts(baseDeps({ cycleTab })));

      press('Tab', { metaKey: true });

      expect(cycleTab).toHaveBeenCalledWith(1);
    });

    it('ignores a bare Tab (field navigation must keep working)', () => {
      const cycleTab = vi.fn();
      renderHook(() => useGlobalShortcuts(baseDeps({ cycleTab })));

      const event = press('Tab');

      expect(cycleTab).not.toHaveBeenCalled();
      expect(event.defaultPrevented).toBe(false);
    });

    it('does not close or otherwise trigger other shortcuts', () => {
      const closeActiveTab = vi.fn();
      const setSaveDialogOpen = vi.fn();
      renderHook(() =>
        useGlobalShortcuts(baseDeps({ closeActiveTab, setSaveDialogOpen }))
      );

      press('Tab', { ctrlKey: true, shiftKey: true });

      expect(closeActiveTab).not.toHaveBeenCalled();
      expect(setSaveDialogOpen).not.toHaveBeenCalled();
    });
  });

  describe('existing shortcuts still work', () => {
    it('Ctrl+S opens the save dialog and does not close a tab', () => {
      const closeActiveTab = vi.fn();
      const setSaveDialogOpen = vi.fn();
      renderHook(() =>
        useGlobalShortcuts(baseDeps({ closeActiveTab, setSaveDialogOpen }))
      );

      press('s', { ctrlKey: true });

      expect(setSaveDialogOpen).toHaveBeenCalledWith(true);
      expect(closeActiveTab).not.toHaveBeenCalled();
    });

    it('Ctrl+B only burns when connected with unsaved changes', () => {
      const setBurnDialogOpen = vi.fn();
      renderHook(() =>
        useGlobalShortcuts(
          baseDeps({ setBurnDialogOpen, isConnected: false, tuneModified: true })
        )
      );
      press('b', { ctrlKey: true });
      expect(setBurnDialogOpen).not.toHaveBeenCalled();

      renderHook(() =>
        useGlobalShortcuts(
          baseDeps({ setBurnDialogOpen, isConnected: true, tuneModified: true })
        )
      );
      press('b', { ctrlKey: true });
      expect(setBurnDialogOpen).toHaveBeenCalledWith(true);
    });
  });
});
