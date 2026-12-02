import { useCallback, useEffect, useRef } from "react";
import { listen, UnlistenFn } from "@tauri-apps/api/event";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import type { Tab } from "../components/tuner-ui";
import type { TabContent } from "../types/app";
import type { ToastType } from "../contexts/ToastContext";

export interface UseTabPopoutDeps {
  tabs: Tab[];
  tabContents: Record<string, TabContent>;
  /**
   * Remove a tab from this window *without* the unsaved-changes prompt.
   * Undocking is not closing - the content keeps living in the pop-out window,
   * and the tune is untouched - so it must never look like a dirty close.
   */
  removeTab: (tabId: string) => void;
  /** Whether the working tune has pending changes, used when a tab docks back. */
  isDirty: () => boolean;
  showToast: (msg: string, type?: ToastType, duration?: number) => void;
  setTabs: React.Dispatch<React.SetStateAction<Tab[]>>;
  setTabContents: React.Dispatch<React.SetStateAction<Record<string, TabContent>>>;
  setActiveTabId: React.Dispatch<React.SetStateAction<string | null>>;
}

/**
 * Manages multi-monitor pop-out window support:
 * - handleTabPopout: opens a tab in a separate WebviewWindow
 * - tab:dock listener: re-adds a tab when the popout requests dock-back
 * - table:updated listener: syncs table edits from popout to main window
 */
export function useTabPopout(deps: UseTabPopoutDeps): {
  handleTabPopout: (tabId: string) => Promise<void>;
} {
  const {
    tabs,
    tabContents,
    removeTab,
    isDirty,
    showToast,
    setTabs,
    setTabContents,
    setActiveTabId,
  } = deps;

  // The dock listener is registered once; this ref keeps it looking at the
  // current dirty state rather than the one captured at mount.
  const isDirtyRef = useRef(isDirty);
  isDirtyRef.current = isDirty;

  const handleTabPopout = useCallback(
    async (tabId: string) => {
      const content = tabContents[tabId];
      const tab = tabs.find((t) => t.id === tabId);
      if (!content || !tab) return;

      // Store data in localStorage for the pop-out window to retrieve
      const storageKey = `popout-${tabId}`;
      localStorage.setItem(storageKey, JSON.stringify({ data: content.data }));

      // Create the pop-out window
      const label = `popout-${tabId.replace(/[^a-zA-Z0-9]/g, "_")}`;

      // Build URL for pop-out window
      const currentOrigin = window.location.origin;
      const hashParams = `#/popout?tabId=${encodeURIComponent(tabId)}&type=${encodeURIComponent(
        content.type,
      )}&title=${encodeURIComponent(tab.title)}`;
      const url = `${currentOrigin}/${hashParams}`;

      console.log("[handleTabPopout] Creating window with URL:", url);

      try {
        const webview = new WebviewWindow(label, {
          url,
          title: tab.title,
          width: 900,
          height: 700,
          center: true,
          decorations: true,
          devtools: true,
        });

        await webview.once("tauri://created", () => {
          console.log("Pop-out window created:", label, "url:", url);
        });

        webview.once("tauri://error", (e) => {
          console.error("Pop-out window error:", e);
        });

        // Remove the tab from this window. Deliberately not `handleTabClose`:
        // that routes through the unsaved-changes prompt, and undocking a tab
        // is not closing it.
        removeTab(tabId);
      } catch (e) {
        console.error("Failed to create pop-out window:", e);
        showToast("Failed to pop out tab: " + e, "error");
        localStorage.removeItem(storageKey);
      }
    },
    [tabs, tabContents, removeTab, showToast],
  );

  // Listen for dock events from pop-out windows
  useEffect(() => {
    let unlisten: UnlistenFn | null = null;
    (async () => {
      try {
        unlisten = await listen<{
          tabId: string;
          type: TabContent["type"];
          title: string;
          data: TabContent["data"];
        }>("tab:dock", (event) => {
          const { tabId, type, title, data } = event.payload;
          console.log("Tab docking back:", tabId);

          setTabs((prev) => {
            if (prev.find((t) => t.id === tabId)) return prev;
            return [
              ...prev,
              {
                id: tabId,
                title,
                icon: type === "table" || type === "curve" ? "table" : type,
                // The tab comes back to a tune that may still have changes in
                // ECU RAM; keep the unburned marker it had before undocking.
                dirty: isDirtyRef.current(),
              },
            ];
          });
          setTabContents((prev) => ({
            ...prev,
            [tabId]: { type, data } as TabContent,
          }));
          setActiveTabId(tabId);
        });
      } catch (e) {
        console.error("Failed to listen for tab:dock events:", e);
      }
    })();
    return () => {
      if (unlisten) unlisten();
    };
  }, [setTabs, setTabContents, setActiveTabId]);

  // Listen for table updates from pop-out windows
  useEffect(() => {
    let unlisten: UnlistenFn | null = null;
    (async () => {
      try {
        unlisten = await listen<{
          tabId: string;
          type: TabContent["type"];
          data: TabContent["data"];
        }>("table:updated", (event) => {
          const { tabId, type, data } = event.payload;
          setTabContents((prev) => {
            if (!prev[tabId]) return prev;
            return {
              ...prev,
              [tabId]: { type, data } as TabContent,
            };
          });
        });
      } catch (e) {
        console.error("Failed to listen for table:updated events:", e);
      }
    })();
    return () => {
      if (unlisten) unlisten();
    };
  }, [setTabContents]);

  return { handleTabPopout };
}
