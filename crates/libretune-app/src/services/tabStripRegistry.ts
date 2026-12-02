/**
 * Tab-strip screen rectangles, shared across windows.
 *
 * A cross-window drop is only allowed on another window's tab bar ("on a tab or
 * in the tab area"), not anywhere in its content. Each window publishes where
 * its tab strip is, so the drag source can hit-test the cursor against real
 * rectangles instead of guessing from window bounds and title-bar heights.
 */

import { useEffect, useState } from 'react';
import { emit, emitTo, listen } from '@tauri-apps/api/event';
import { cursorPosition, getCurrentWindow } from '@tauri-apps/api/window';

export interface TabStripRect {
  label: string;
  /** Screen coordinates, physical pixels. */
  x: number;
  y: number;
  width: number;
  height: number;
}

const strips = new Map<string, TabStripRect>();

/** Publish this window's tab strip rectangle. */
export async function publishTabStrip(el: HTMLElement | null): Promise<void> {
  if (!el) return;
  try {
    const win = getCurrentWindow();
    const rect = el.getBoundingClientRect();
    const pos = await win.innerPosition();
    const dpr = window.devicePixelRatio || 1;
    await emit('window:tab-strip', {
      label: win.label,
      x: pos.x + rect.left * dpr,
      y: pos.y + rect.top * dpr,
      width: rect.width * dpr,
      height: rect.height * dpr,
    } satisfies TabStripRect);
  } catch {
    // Window closing mid-publish; the next move/resize republishes.
  }
}

/** Forget strips of windows that no longer exist. */
export function pruneTabStrips(liveLabels: string[]): void {
  for (const label of [...strips.keys()]) {
    if (!liveLabels.includes(label)) strips.delete(label);
  }
}

/** The label of the peer tab strip under the cursor, if any. */
export async function stripUnderCursor(selfLabel: string): Promise<string | null> {
  try {
    const cursor = await cursorPosition();
    for (const [label, rect] of strips) {
      if (label === selfLabel) continue;
      if (
        cursor.x >= rect.x &&
        cursor.x <= rect.x + rect.width &&
        cursor.y >= rect.y &&
        cursor.y <= rect.y + rect.height
      ) {
        return label;
      }
    }
  } catch {
    // No cursor available; treat as no target.
  }
  return null;
}

/** Keep this window's copy of the strip map current. */
export function useTabStripRegistry(): void {
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    (async () => {
      try {
        unlisten = await listen<TabStripRect>('window:tab-strip', (event) => {
          strips.set(event.payload.label, event.payload);
        });
      } catch {
        // non-fatal
      }
    })();
    return () => { unlisten?.(); };
  }, []);
}

/** Highlight this window's strip while another window drags a tab over it. */
export function useTabStripHover(): boolean {
  const [hovered, setHovered] = useState(false);
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    (async () => {
      try {
        unlisten = await listen<{ over: boolean }>('window:tab-strip-hover', (event) => {
          setHovered(!!event.payload.over);
        });
      } catch {
        // non-fatal
      }
    })();
    return () => { unlisten?.(); };
  }, []);
  return hovered;
}

/** Tell a peer whether its strip is currently under the drag. */
export async function setStripHover(label: string, over: boolean): Promise<void> {
  try {
    await emitTo(label, 'window:tab-strip-hover', { over });
  } catch {
    // Peer closed mid-drag.
  }
}
