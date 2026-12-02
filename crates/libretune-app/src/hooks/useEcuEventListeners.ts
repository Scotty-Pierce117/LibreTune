import { useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen, UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { CurrentProject, ConnectionStatus } from "../types/app";

export interface UseEcuEventListenersDeps {
  isTauri: boolean;
  status: ConnectionStatus;
  currentProject: CurrentProject | null;
  activeTabId: string | null;
  doSync: () => Promise<unknown>;
  checkStatus: () => Promise<void>;
  fetchConstants: () => Promise<Record<string, number>>;
  fetchMenuTree: (context?: Record<string, number>) => Promise<void>;
  showLoading: (msg: string) => void;
  hideLoading: () => void;
}

/**
 * Bundles app-level lifecycle/event listeners that don't belong to a more
 * specific concern: window title, active tab persistence, reconnect:request,
 * ini:changed, demo:changed.
 */
export function useEcuEventListeners(deps: UseEcuEventListenersDeps) {
  const {
    isTauri,
    status,
    currentProject,
    activeTabId,
    doSync,
    checkStatus,
    fetchConstants,
    fetchMenuTree,
    showLoading,
    hideLoading,
  } = deps;

  // `doSync`/`checkStatus`/`fetchConstants`/`fetchMenuTree` are plain
  // (non-memoized) functions on the App side, recreated every render. Hold
  // the latest ones in refs (mirroring useAutoConnect.ts) so the listener
  // effects below don't need them in their deps and aren't torn down/
  // re-registered on every render.
  const doSyncRef = useRef(doSync);
  doSyncRef.current = doSync;
  const checkStatusRef = useRef(checkStatus);
  checkStatusRef.current = checkStatus;
  const fetchConstantsRef = useRef(fetchConstants);
  fetchConstantsRef.current = fetchConstants;
  const fetchMenuTreeRef = useRef(fetchMenuTree);
  fetchMenuTreeRef.current = fetchMenuTree;

  // Update window title with project name
  useEffect(() => {
    const base = "LibreTune";
    if (currentProject) {
      const title = `${currentProject.name} — ${base}`;
      document.title = title;
      getCurrentWindow().setTitle(title).catch(() => {});
    } else {
      document.title = base;
      getCurrentWindow().setTitle(base).catch(() => {});
    }
  }, [currentProject]);

  // Persist active tab state
  useEffect(() => {
    if (activeTabId && currentProject) {
      invoke("update_setting", { key: "last_active_tab", value: activeTabId })
        .catch(e => console.warn("Failed to save last_active_tab", e));
    }
  }, [activeTabId, currentProject]);

  // Listen for INI change events (requires re-sync)
  useEffect(() => {
    let unlisten: UnlistenFn | null = null;
    (async () => {
      try {
        unlisten = await listen<string>("ini:changed", async (event) => {
          console.log("INI changed:", event.payload);
          if (event.payload === "resync_required" && status.state === "Connected") {
            showLoading("Syncing with ECU...");
            try {
              await doSyncRef.current();
            } finally {
              hideLoading();
            }
          }
        });
      } catch (e) {
        console.error("Failed to listen for ini:changed events:", e);
      }
    })();
    return () => { if (unlisten) unlisten(); };
  }, [status.state, showLoading, hideLoading]);

  // Listen for demo:changed events
  useEffect(() => {
    if (!isTauri) return;
    let unlistenDemo: UnlistenFn | null = null;
    (async () => {
      try {
        unlistenDemo = await listen('demo:changed', async (event) => {
          try {
            await checkStatusRef.current();
            const values = await fetchConstantsRef.current();
            await fetchMenuTreeRef.current(values);
            const demoEnabled = Boolean(event.payload as unknown as boolean);
            if (demoEnabled) {
              try { await invoke('start_realtime_stream', { intervalMs: 50 }); } catch (e) { /* ignore */ }
            } else {
              try { await invoke('stop_realtime_stream'); } catch (e) { /* ignore */ }
            }
          } catch (e) {
            console.error('Error handling demo:changed event', e);
          }
        });
      } catch (e) {
        console.error('Failed to listen for demo events', e);
      }
    })();
    return () => { if (unlistenDemo) unlistenDemo(); };
  }, [isTauri]);

  // Menu enable/visibility conditions are evaluated on the backend from the
  // tune cache. Any constant write - from a dialog in the main window, a
  // pop-out, the AI assistant or a restore - changes those inputs, and an ECU
  // sync replaces them wholesale. Re-fetch once the burst of writes settles so
  // the greying reflects the current tune instead of whatever was loaded when
  // the project opened.
  useEffect(() => {
    if (!isTauri) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;
    let unlisteners: UnlistenFn[] = [];

    const schedule = () => {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        void (async () => {
          try {
            const values = await fetchConstantsRef.current();
            if (!cancelled) await fetchMenuTreeRef.current(values);
          } catch (e) {
            console.error('Failed to refresh menu conditions:', e);
          }
        })();
      }, 250);
    };

    (async () => {
      try {
        const unEdited = await listen<string>('tune:edited', (event) => {
          const source = event.payload ?? '';
          // Table and curve edits cannot change a menu condition; constants can.
          if (source === '' || source.startsWith('constant:')) schedule();
        });
        const unLoaded = await listen('tune:loaded', schedule);
        if (cancelled) {
          unEdited();
          unLoaded();
          return;
        }
        unlisteners = [unEdited, unLoaded];
      } catch (e) {
        console.error('Failed to listen for menu-condition refresh events:', e);
      }
    })();

    return () => {
      cancelled = true;
      if (timer !== null) clearTimeout(timer);
      for (const unlisten of unlisteners) unlisten();
    };
  }, [isTauri]);
}
