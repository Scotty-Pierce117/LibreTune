import { useEffect } from "react";

export interface UseGlobalShortcutsDeps {
  isConnected: boolean;
  tuneModified: boolean;
  setConnectEcuWizardOpen: (open: boolean) => void;
  setLoadDialogOpen: (open: boolean) => void;
  /** Save through the configured path (dialog or immediate write). */
  onSaveRequest: () => void;
  setBurnDialogOpen: (open: boolean) => void;
  /** Close the tab that currently has focus (no-op when none is closable). */
  closeActiveTab: () => void;
  /**
   * Move focus along the tab strip, Chrome-style: `1` = next tab to the right,
   * `-1` = next tab to the left. Both wrap around the ends.
   */
  cycleTab: (delta: 1 | -1) => void;
}

/**
 * Global keyboard shortcuts:
 *   Ctrl/Cmd + N → Connect ECU / New Project
 *   Ctrl/Cmd + O → Load Tune
 *   Ctrl/Cmd + S → Save Tune
 *   Ctrl/Cmd + B → Burn Tune (requires connection)
 *   Ctrl/Cmd + W → Close the current tab
 *   Ctrl/Cmd + Tab → Next tab to the right (wraps)
 *   Ctrl/Cmd + Shift + Tab → Next tab to the left (wraps)
 */
export function useGlobalShortcuts(deps: UseGlobalShortcutsDeps) {
  const {
    isConnected,
    tuneModified,
    setConnectEcuWizardOpen,
    setLoadDialogOpen,
    onSaveRequest,
    setBurnDialogOpen,
    closeActiveTab,
    cycleTab,
  } = deps;

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const isCtrl = e.ctrlKey || e.metaKey;
      if (!isCtrl) return;

      const key = e.key.toLowerCase();

      // Tab cycling is handled before the "no Shift" guard below, because the
      // backward variant is the shifted one. Without preventDefault the webview
      // would move focus out of the app instead of switching tabs.
      if (key === 'tab') {
        e.preventDefault();
        cycleTab(e.shiftKey ? -1 : 1);
        return;
      }

      // Every remaining shortcut is modifier+key with no Shift held.
      if (e.shiftKey) return;

      switch (key) {
        case 'n':
          e.preventDefault();
          setConnectEcuWizardOpen(true);
          break;
        case 'o':
          e.preventDefault();
          setLoadDialogOpen(true);
          break;
        case 's':
          e.preventDefault();
          onSaveRequest();
          break;
        case 'b':
          e.preventDefault();
          if (isConnected && tuneModified) {
            setBurnDialogOpen(true);
          }
          break;
        case 'w':
          // Without preventDefault the WebView would treat this as its own
          // "close window" accelerator, taking the whole app down instead of
          // just the tab.
          e.preventDefault();
          closeActiveTab();
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isConnected, tuneModified, setConnectEcuWizardOpen, setLoadDialogOpen, onSaveRequest, setBurnDialogOpen, closeActiveTab, cycleTab]);
}
