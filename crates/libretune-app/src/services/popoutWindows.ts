/**
 * Cross-window tab handoff.
 *
 * WebView2 does not deliver HTML5 drag events across webview windows, so a
 * tab dragged onto another LibreTune window is transferred over the Tauri
 * event bus instead: the drop point is resolved to a window label with the
 * global cursor position, the tab+content is sent there, and the source
 * removes it.
 */

import { emitTo } from '@tauri-apps/api/event';
import { WebviewWindow } from '@tauri-apps/api/webviewWindow';
import {
  cursorPosition,
  getAllWindows,
  getCurrentWindow,
  type PhysicalPosition,
} from '@tauri-apps/api/window';
import type { Tab } from '../components/tuner-ui';
import type { TabContent } from '../types/app';
import { cursorInStrip, stripUnderCursor } from './tabStripRegistry';
import { windowLabel } from './tabOwnership';

export interface AdoptTabPayload {
  tab: Tab;
  content: TabContent;
}

export interface WindowAtCursor {
  label: string;
  self: boolean;
}

/** Our windows only: the main window and pop-outs. */
function isLibreTuneWindow(label: string): boolean {
  return label === 'main' || label.startsWith('popout-');
}

/**
 * Which LibreTune window is under the cursor?
 *
 * When the cursor is inside two windows (a pop-out sitting over the maximized
 * main window), the **other** window wins: the user is dragging a tab out of
 * this one, so the visible neighbour is what they mean, not the source they
 * happen to be hovering.
 */
export async function windowAtCursor(): Promise<WindowAtCursor | null> {
  const self = getCurrentWindow();
  let cursor: PhysicalPosition;
  try {
    cursor = await cursorPosition();
  } catch {
    return null;
  }

  let windows;
  try {
    windows = await getAllWindows();
  } catch {
    return null;
  }

  let selfHit: WindowAtCursor | null = null;
  for (const win of windows) {
    if (!isLibreTuneWindow(win.label)) continue;
    try {
      const [pos, size] = await Promise.all([win.outerPosition(), win.outerSize()]);
      if (
        cursor.x >= pos.x &&
        cursor.x <= pos.x + size.width &&
        cursor.y >= pos.y &&
        cursor.y <= pos.y + size.height
      ) {
        if (win.label !== self.label) {
          return { label: win.label, self: false };
        }
        selfHit = { label: win.label, self: true };
      }
    } catch {
      // Window disappeared mid-check; ignore it.
    }
  }
  return selfHit;
}

/** Open a tab in its own window, optionally at a screen position. */
export async function createPopoutWindow(
  tab: Tab,
  content: TabContent,
  at?: PhysicalPosition | null,
): Promise<void> {
  // localStorage is shared between windows of the same origin; the new window
  // picks its first tab up from here on mount.
  localStorage.setItem(`popout-${tab.id}`, JSON.stringify({ data: content.data, tab }));

  // Unique label: the same tab id can be torn out again after a previous
  // window with that name was closed, and label reuse races the close.
  const label = `popout-${tab.id.replace(/[^a-zA-Z0-9]/g, '_')}-${Date.now().toString(36)}`;
  const url = `${window.location.origin}/#/popout?tabId=${encodeURIComponent(tab.id)}&type=${encodeURIComponent(content.type)}&title=${encodeURIComponent(tab.title)}`;

  const webview = new WebviewWindow(label, {
    url,
    title: tab.title,
    width: 900,
    height: 700,
    // Open where it was dropped, roughly under the cursor: the window's
    // top-left goes up-left of the pointer so the tab bar lands near it.
    x: at ? Math.round(at.x - 450) : undefined,
    y: at ? Math.round(at.y - 40) : undefined,
    center: at == null,
    decorations: true,
    devtools: true,
    // Tauri's native file-drop handler intercepts drag events on Windows;
    // the tab bar needs HTML5 drag-and-drop, so it must stay off here too.
    dragDropEnabled: false,
  });

  await new Promise<void>((resolve, reject) => {
    webview.once('tauri://created', () => resolve());
    webview.once('tauri://error', (e) => reject(e));
  });
}

/** Move a tab to another window (main or pop-out). */
export async function sendTabToWindow(
  label: string,
  payload: AdoptTabPayload,
): Promise<void> {
  await emitTo(label, 'window:adopt-tab', payload);
}

/** Is the cursor inside this window's client area? */
async function cursorInsideSelf(): Promise<boolean> {
  try {
    const win = getCurrentWindow();
    const [pos, size, cursor] = await Promise.all([
      win.innerPosition(),
      win.innerSize(),
      cursorPosition(),
    ]);
    return (
      cursor.x >= pos.x &&
      cursor.x <= pos.x + size.width &&
      cursor.y >= pos.y &&
      cursor.y <= pos.y + size.height
    );
  } catch {
    return false;
  }
}

/**
 * Handle a tab dragged out of this window:
 * - dropped on another window's tab strip: send it there. That strip is the
 *   only cross-window drop target, so "on a tab or in the tab area" is exactly
 *   what lands;
 * - dropped over another window's content: no-op (the tab stays here);
 * - dropped anywhere else - this window's content, or outside every window -
 *   open it in a new window at the cursor.
 *
 * Returns true when this window no longer owns the tab.
 */
export async function transferTabToDropTarget(payload: AdoptTabPayload): Promise<boolean> {
  const self = windowLabel();
  const peerStrip = await stripUnderCursor(self);
  const ownStrip = await cursorInStrip(self);
  const insideSelf = await cursorInsideSelf();
  const peer = insideSelf ? null : await windowAtCursor();

  // The peer strip is checked first so the drop follows the highlight: if the
  // source and target strips overlap, the highlighted one wins.
  if (peerStrip) {
    await sendTabToWindow(peerStrip, payload);
    return true;
  }

  // Dropped back in this window's own tab bar: a reorder that missed a tab is
  // a no-op, not a detach.
  if (ownStrip) return false;

  // Dropped in this window's own content: tear out. Over a peer's content:
  // leave the tab alone, because only its tab area is a drop target.
  if (!insideSelf && peer && !peer.self) return false;

  let at: PhysicalPosition | null = null;
  try {
    at = await cursorPosition();
  } catch {
    // Fall back to a centred window.
  }
  await createPopoutWindow(payload.tab, payload.content, at);
  return true;
}
