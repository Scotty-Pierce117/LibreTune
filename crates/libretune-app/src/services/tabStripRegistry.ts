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
    const payload: TabStripRect = {
      label: win.label,
      x: pos.x + rect.left * dpr,
      y: pos.y + rect.top * dpr,
      width: rect.width * dpr,
      height: rect.height * dpr,
    };
    // Keep our own entry locally: `emit` may not loop back to this webview,
    // and the drop resolution needs to know its own strip.
    strips.set(payload.label, payload);
    await emit('window:tab-strip', payload);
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

/** Copy of every known strip rectangle, for diagnostics. */
export function tabStripSnapshot(): TabStripRect[] {
  return [...strips.values()];
}

/** Is the cursor inside the given window's published tab strip? */
export async function cursorInStrip(label: string): Promise<boolean> {
  const rect = strips.get(label);
  if (!rect) return false;
  try {
    const cursor = await cursorPosition();
    return (
      cursor.x >= rect.x &&
      cursor.x <= rect.x + rect.width &&
      cursor.y >= rect.y &&
      cursor.y <= rect.y + rect.height
    );
  } catch {
    return false;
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
    let cancelled = false;
    (async () => {
      try {
        const un = await listen<{ over: boolean; label?: string }>(
          'window:tab-strip-hover',
          (event) => {
            // Belt and braces: even if an event reaches more than its target,
            // only the window named in the payload may highlight.
            if (event.payload.label && event.payload.label !== getCurrentWindow().label) {
              return;
            }
            setHovered(!!event.payload.over);
          },
          // `emitTo` only filters listeners that declare a target; with the
          // default (Any) both windows highlighted.
          { target: getCurrentWindow().label },
        );
        if (cancelled) un();
        else unlisten = un;
      } catch {
        // non-fatal
      }
    })();
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);
  return hovered;
}

/** Tell a peer whether its strip is currently under the drag. */
export async function setStripHover(label: string, over: boolean): Promise<void> {
  try {
    await emitTo(label, 'window:tab-strip-hover', { over, label });
  } catch {
    // Peer closed mid-drag.
  }
}
