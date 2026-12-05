/**
 * Tab-strip navigation helpers.
 *
 * Kept as pure functions (no React, no Tauri) so the wrap-around rules can be
 * tested directly — the global shortcut handler is a thin caller.
 */

export interface CycleableTab {
  id: string;
}

/**
 * The tab to activate when cycling the strip, Chrome-style.
 *
 * - forward (`delta = 1`) walks right and wraps from the last tab to the first
 * - backward (`delta = -1`) walks left and wraps from the first tab to the last
 * - with no active tab (or an id no longer in the strip) the walk starts at the
 *   edge it is coming from: first for forward, last for backward
 * - returns `null` when there is nothing to switch to (no tabs, or a single
 *   tab), so callers can skip a pointless state write
 *
 * The dashboard tab is a normal member of the strip and is included in the
 * cycle on purpose: it is visible in the tab bar, so skipping it would make
 * Ctrl+Tab appear to jump.
 */
export function nextTabId(
  tabs: readonly CycleableTab[],
  activeTabId: string | null,
  delta: 1 | -1
): string | null {
  if (tabs.length < 2) return null;

  const current = activeTabId ? tabs.findIndex((t) => t.id === activeTabId) : -1;
  if (current === -1) {
    return delta === 1 ? tabs[0].id : tabs[tabs.length - 1].id;
  }

  const next = (current + delta + tabs.length) % tabs.length;
  return tabs[next].id;
}
