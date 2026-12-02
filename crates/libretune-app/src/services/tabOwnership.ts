/**
 * Cross-window tab ownership.
 *
 * The backend keeps the atomic tab-id -> window map (see
 * `commands/tab_registry.rs`); these helpers are the frontend side. A tab id
 * may be shown in exactly one window, so opening a table that already lives in
 * a pop-out focuses that window instead of creating a second copy.
 */

import { invoke } from '@tauri-apps/api/core';
import { emitTo } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';

export interface ClaimResult {
  ok: boolean;
  owner: string | null;
}

/** Label of the primary window (the one holding the project and the tune). */
export const MAIN_WINDOW_LABEL = 'main';

/** This window's Tauri label ("main" or "popout-..."). */
export function windowLabel(): string {
  try {
    return getCurrentWindow().label;
  } catch {
    // Outside a Tauri webview (tests, browser preview) there is no label.
    return 'main';
  }
}

/**
 * Take ownership of a tab. Fails open: a registry error must never stop a tab
 * from opening, uniqueness is a nicety compared with a dead UI.
 */
export async function claimTab(tabId: string, window = windowLabel()): Promise<ClaimResult> {
  try {
    return await invoke<ClaimResult>('claim_tab', { tabId, window });
  } catch (e) {
    console.error('[tabOwnership] claim failed:', e);
    return { ok: true, owner: null };
  }
}

/** Give a tab back, only if this window still owns it. */
export async function releaseTab(tabId: string, window = windowLabel()): Promise<void> {
  try {
    await invoke('release_tab', { tabId, window });
  } catch (e) {
    console.error('[tabOwnership] release failed:', e);
  }
}

/** Release every tab this window holds (used when a pop-out closes). */
export async function releaseWindowTabs(window = windowLabel()): Promise<void> {
  try {
    await invoke('release_window_tabs', { window });
  } catch (e) {
    console.error('[tabOwnership] release-all failed:', e);
  }
}

/** Ask the window that owns a tab to bring it to the front. */
export async function activateTabIn(owner: string, tabId: string): Promise<void> {
  try {
    await emitTo(owner, 'window:activate-tab', { tabId });
  } catch (e) {
    console.error('[tabOwnership] activate-in-owner failed:', e);
  }
}

/**
 * Current tab -> window map (dead owners filtered by the backend).
 *
 * Used by the reconciler: if this window is showing a tab another live window
 * owns, it drops its copy instead of waiting for a delete path to be found.
 */
export async function tabOwners(): Promise<Record<string, string>> {
  try {
    return await invoke<Record<string, string>>('tab_owners');
  } catch (e) {
    console.error('[tabOwnership] owner snapshot failed:', e);
    return {};
  }
}
