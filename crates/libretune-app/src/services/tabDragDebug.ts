/**
 * Tab-drag diagnostics.
 *
 * Cross-window drags depend on the OS cursor, window rectangles and event
 * delivery. When a drag does something other than the resolver's decision,
 * these entries show every input and branch. They are appended to
 * `<app_data>/tab-drag.log`, openable from Tools -> Open Tab Drag Log.
 *
 * Each entry is written immediately: a drag failure can end in a webview
 * navigation or crash, and a buffered log would lose exactly the evidence.
 */

import { invoke } from '@tauri-apps/api/core';

/** Short id so one drag's entries can be picked out of the file. */
export function newDragSession(): string {
  return `d${Date.now().toString(36)}`;
}

let activeSession: string | null = null;

/** Mark the start of a drag in this window; every later entry carries it. */
export function beginDragSession(): string {
  activeSession = newDragSession();
  return activeSession;
}

export function dragSession(): string | null {
  return activeSession;
}

export function tabDragLog(
  message: string,
  data?: Record<string, unknown>,
): void {
  const stamp = new Date().toISOString().slice(11, 23);
  const session = activeSession ? ` ${activeSession}` : '';
  const payload = data ? ` ${JSON.stringify(data)}` : '';
  const line = `[${stamp}]${session} ${message}${payload}`;
  console.debug('[tab-drag]', message, data ?? '');
  try {
    void invoke('append_tab_drag_log', { lines: [line] }).catch(() => {
      // Diagnostics must never disturb the drag itself.
    });
  } catch {
    // Same: no Tauri bridge (tests, browser preview).
  }
}
