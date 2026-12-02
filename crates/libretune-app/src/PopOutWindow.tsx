/**
 * PopOutWindow - standalone window for one or more popped-out tabs.
 *
 * Tabs can be dragged in from the main window (or another pop-out) and show
 * the same red unburned dot as the main strip. Closing a tab docks it back to
 * the main window; closing the window docks every tab back.
 */

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen, emit, emitTo, UnlistenFn } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { ThemeProvider } from './themes';
import {
  TableEditor,
  TabBar,
  type Tab as BarTab,
  TableData as TunerTableData,
  AutoTune,
  DataLogView,
} from './components/tuner-ui';
import CurveEditor, { CurveData, SimpleGaugeInfo } from './components/curves/CurveEditor';
import TsDashboard from './components/dashboards/TsDashboard';
import DialogRenderer, {
  DialogDefinition as RendererDialogDef,
} from './components/dialogs/DialogRenderer';
import { UnsavedChangesDialog } from './components/dialogs/UnsavedChangesDialog';
import { AgentDock } from './components/agent/AgentDock';
import { useRealtimeStore } from './stores/realtimeStore';
import { useTuneModified } from './hooks/useTuneModified';
import { initRenderSettings } from './components/gauges/renderSettings';
import { nextTabId } from './utils/tabNavigation';
import {
  type AdoptTabPayload,
  transferTabToDropTarget,
} from './services/popoutWindows';
import { activateTabIn, claimTab, MAIN_WINDOW_LABEL, releaseTab, releaseWindowTabs, tabOwners, windowLabel } from './services/tabOwnership';
import { useTabStripHover, useTabStripRegistry } from './services/tabStripRegistry';
import { tabDragLog } from './services/tabDragDebug';
import type { TabContent } from './types/app';
import './styles';
import './PopOutWindow.css';

// Backend response types for invoke calls
interface BackendTableData {
  name: string;
  x_bins: number[];
  y_bins: number[];
  z_values: number[][];
  x_axis_name?: string;
  y_axis_name?: string;
  x_output_channel?: string | null;
  y_output_channel?: string | null;
}

interface BackendCurveData {
  name: string;
  title: string;
  x_bins: number[];
  y_bins: number[];
  x_label: string;
  y_label: string;
  x_axis?: [number, number, number] | null;
  y_axis?: [number, number, number] | null;
  x_output_channel?: string | null;
  gauge?: string | null;
  x_digits?: number | null;
  y_digits?: number | null;
}

type PopOutType =
  | 'dashboard'
  | 'table'
  | 'curve'
  | 'dialog'
  | 'settings'
  | 'autotune'
  | 'datalog'
  | 'agent';

interface PopOutTab {
  id: string;
  type: PopOutType;
  title: string;
  icon?: string;
  data?: TunerTableData | CurveData | RendererDialogDef | string;
  gauge?: SimpleGaugeInfo | null;
  dirty?: boolean;
}

function iconForType(type: PopOutType): string {
  return type === 'table' || type === 'curve' ? 'table' : type;
}

export default function PopOutWindow() {
  const [tabs, setTabs] = useState<PopOutTab[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [constantValues, setConstantValues] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  // A tab close waiting on the unsaved-changes question.
  const [pendingClose, setPendingClose] = useState<PopOutTab | null>(null);

  // Shared tab-strip rectangles and the cross-window drag highlight.
  useTabStripRegistry();
  const tabDropTargetActive = useTabStripHover();

  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeId) ?? null,
    [tabs, activeId],
  );

  // Same tune-state polling as the main window: the red dot means "changes in
  // ECU RAM that are not in flash".
  const { tuneModified, unburned } = useTuneModified(true);
  const dirtyNow = isConnected ? unburned : tuneModified;
  const dirtyNowRef = useRef(dirtyNow);
  dirtyNowRef.current = dirtyNow;

  // Dashboard render settings (refresh-rate cap, right-aligned values) apply
  // to gauges in pop-out windows too (issue #82).
  useEffect(() => {
    void initRenderSettings();
  }, []);

  // Track connection status so the popped-out dashboard behaves the same as
  // the main window (e.g. time-series gauges scroll only while connected).
  useEffect(() => {
    let cancelled = false;

    const poll = async () => {
      try {
        const status = await invoke<{ state: string }>('get_connection_status');
        if (!cancelled) {
          setIsConnected(status.state === 'Connected');
        }
      } catch (e) {
        console.error('[PopOutWindow] Failed to fetch connection status:', e);
      }
    };

    poll();
    const interval = setInterval(poll, 1000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, []);

  // Parse URL params and load the first tab.
  useEffect(() => {
    const hash = window.location.hash;
    const params = new URLSearchParams(hash.replace('#/popout?', ''));
    const tabId = params.get('tabId');
    const type = params.get('type') as PopOutType;
    const title = params.get('title') || tabId || 'Pop-out';

    if (!tabId || !type) {
      console.error('[PopOutWindow] Invalid params - tabId:', tabId, 'type:', type);
      setError(`Invalid pop-out parameters: tabId=${tabId}, type=${type}, hash=${hash}`);
      setLoading(false);
      return;
    }

    const storageKey = `popout-${tabId}`;
    const storedData = localStorage.getItem(storageKey);
    let data: PopOutTab['data'];
    let dirty = false;
    if (storedData) {
      try {
        const parsed = JSON.parse(storedData);
        data = parsed.data;
        dirty = !!parsed.tab?.dirty;
        localStorage.removeItem(storageKey);
      } catch (e) {
        console.error('Failed to parse pop-out data:', e);
        setError('Failed to load tab data');
        setLoading(false);
        return;
      }
    }

    // One tab id may live in one window. The sender released it before
    // creating this window; if something else grabbed it meanwhile, hand
    // focus to that window and close this empty shell instead of duplicating.
    (async () => {
      const claim = await claimTab(tabId);
      if (!claim.ok) {
        if (claim.owner) await activateTabIn(claim.owner, tabId);
        await getCurrentWindow().destroy();
        return;
      }
      setTabs([{ id: tabId, type, title, icon: iconForType(type), data, dirty }]);
      setActiveId(tabId);
      setLoading(false);
    })();
  }, []);

  // Keep the native title bar showing the active tab.
  useEffect(() => {
    if (!activeTab) return;
    getCurrentWindow().setTitle(activeTab.title).catch(console.error);
  }, [activeTab?.id, activeTab?.title]);

  // Listen for realtime updates and update Zustand store
  useEffect(() => {
    let unlisten: UnlistenFn | null = null;

    (async () => {
      try {
        unlisten = await listen<Record<string, number>>('realtime:update', (event) => {
          useRealtimeStore.getState().updateChannels(event.payload);
        });
      } catch (e) {
        console.error('Failed to listen for realtime updates:', e);
      }
    })();

    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  // A tab dragged in from another window.
  useEffect(() => {
    let unlisten: UnlistenFn | null = null;
    let cancelled = false;
    (async () => {
      try {
        const un = await listen<AdoptTabPayload>(
          'window:adopt-tab',
          async (event) => {
            const { tab, content } = event.payload;
            tabDragLog('adopt:event', {
              window: windowLabel(),
              tab: tab.id,
              session: event.payload.session ?? null,
            });
            // The source released it before sending; if another window won the
            // race, focus that one instead of showing a second copy.
            const claim = await claimTab(tab.id);
            tabDragLog('adopt', {
              window: windowLabel(),
              tab: tab.id,
              ok: claim.ok,
              owner: claim.owner,
            });
            if (!claim.ok) {
              if (claim.owner) await activateTabIn(claim.owner, tab.id);
              return;
            }
            const adopted: PopOutTab = {
              id: tab.id,
              type: content.type as PopOutType,
              title: tab.title,
              icon: tab.icon ?? iconForType(content.type as PopOutType),
              data: content.data as PopOutTab['data'],
              gauge: content.gauge,
              dirty: !!tab.dirty || dirtyNowRef.current,
            };
            setTabs((prev) =>
              prev.some((t) => t.id === tab.id)
                ? prev.map((t) => (t.id === tab.id ? { ...t, ...adopted } : t))
                : [...prev, adopted],
            );
            setActiveId(tab.id);
            void getCurrentWindow().setFocus().catch(() => {});
          },
          // Only this window's label accepts the targeted event; without it
          // every window received it and claimed the tab.
          { target: windowLabel() },
        );
        if (cancelled) un();
        else unlisten = un;
      } catch (e) {
        console.error('Failed to listen for adopted tabs:', e);
      }
    })();
    return () => {
      cancelled = true;
      if (unlisten) unlisten();
    };
  }, []);

  // Another window asked this one to show a tab it believes we own (a re-open
  // from the sidebar, for example). Bring it to the front.
  useEffect(() => {
    let unlisten: UnlistenFn | null = null;
    let cancelled = false;
    (async () => {
      try {
        const un = await listen<{ tabId: string }>(
          'window:activate-tab',
          (event) => {
            const { tabId } = event.payload;
            if (tabsRef.current.some((t) => t.id === tabId)) {
              setActiveId(tabId);
              void getCurrentWindow().setFocus().catch(() => {});
            }
          },
          { target: windowLabel() },
        );
        if (cancelled) un();
        else unlisten = un;
      } catch (e) {
        console.error('Failed to listen for activation requests:', e);
      }
    })();
    return () => {
      cancelled = true;
      if (unlisten) unlisten();
    };
  }, []);

  // Mark the tab an edit belongs to: table/curve sources carry the tab id,
  // constants fall back to the active tab.
  useEffect(() => {
    let unlisten: UnlistenFn | null = null;
    (async () => {
      try {
        unlisten = await listen<string>('tune:edited', (event) => {
          const source = event.payload ?? '';
          const named = source.startsWith('table:') || source.startsWith('curve:');
          const target = named ? source.slice(source.indexOf(':') + 1) : activeIdRef.current;
          setTabs((prev) =>
            prev.some((t) => t.id === target)
              ? prev.map((t) => (t.id === target ? { ...t, dirty: true } : t))
              : prev,
          );
        });
      } catch (e) {
        console.error('Failed to listen for tune edits:', e);
      }
    })();
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  // Burn (or going offline and saving) clears every dot.
  useEffect(() => {
    if (dirtyNow) return;
    setTabs((prev) =>
      prev.some((t) => t.dirty)
        ? prev.map((t) => (t.dirty ? { ...t, dirty: false } : t))
        : prev,
    );
  }, [dirtyNow]);

  // Fetch table/curve/dialog data for the active tab when it is missing.
  useEffect(() => {
    if (!activeTab || activeTab.data) return;
    const { id, type } = activeTab;

    (async () => {
      try {
        if (type === 'table') {
          const data = await invoke<BackendTableData>('get_table_data', { tableName: id });
          const tableData: TunerTableData = {
            name: data.name,
            xAxis: data.x_bins,
            yAxis: data.y_bins,
            zValues: data.z_values,
            xLabel: data.x_axis_name || 'X',
            yLabel: data.y_axis_name || 'Y',
            xOutputChannel: data.x_output_channel ?? undefined,
            yOutputChannel: data.y_output_channel ?? undefined,
          };
          setTabs((prev) => prev.map((t) => (t.id === id ? { ...t, data: tableData } : t)));
        } else if (type === 'curve') {
          const data = await invoke<BackendCurveData>('get_curve_data', { curveName: id });
          const curveData: CurveData = {
            name: data.name,
            title: data.title,
            x_bins: data.x_bins,
            y_bins: data.y_bins,
            x_label: data.x_label,
            y_label: data.y_label,
            x_axis: data.x_axis ?? null,
            y_axis: data.y_axis ?? null,
            x_output_channel: data.x_output_channel ?? null,
            gauge: data.gauge ?? null,
            x_digits: data.x_digits ?? null,
            y_digits: data.y_digits ?? null,
          };

          let gaugeInfo: SimpleGaugeInfo | null = null;
          if (data.gauge) {
            try {
              gaugeInfo = await invoke<SimpleGaugeInfo>('get_gauge_config', {
                gaugeName: data.gauge,
              });
            } catch (gaugeErr) {
              console.warn(`[PopOutWindow] Failed to load gauge '${data.gauge}':`, gaugeErr);
            }
          }

          setTabs((prev) =>
            prev.map((t) => (t.id === id ? { ...t, data: curveData, gauge: gaugeInfo } : t)),
          );
        } else if (type === 'dialog') {
          const definition = await invoke<RendererDialogDef>('get_dialog_definition', {
            name: id,
          });
          setTabs((prev) => prev.map((t) => (t.id === id ? { ...t, data: definition } : t)));
        }
      } catch (e) {
        console.error('[PopOutWindow] Failed to fetch tab data:', e);
        setError(`Failed to load ${type}: ${e}`);
      }
    })();
  }, [activeTab?.id, activeTab?.type, activeTab?.data]);

  // Keep the tab in sync with edits made elsewhere.
  useEffect(() => {
    let unlisten: UnlistenFn | null = null;
    (async () => {
      try {
        unlisten = await listen<{ tabId: string; data: unknown }>('table:updated', (event) => {
          const { tabId, data } = event.payload;
          setTabs((prev) =>
            prev.some((t) => t.id === tabId)
              ? prev.map((t) => (t.id === tabId ? { ...t, data: data as PopOutTab['data'] } : t))
              : prev,
          );
        });
      } catch (e) {
        console.error('Failed to listen for table updates:', e);
      }
    })();
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  // Fetch constants for dialog context.
  useEffect(() => {
    if (activeTab?.type !== 'dialog') return;
    invoke<Record<string, number>>('get_all_constant_values')
      .then(setConstantValues)
      .catch(console.error);
  }, [activeTab?.type, activeTab?.id]);

  // Drop a tab from this window's model (no prompt, no event).
  const dropLocalTab = useCallback((tabId: string) => {
    // The window no longer shows it, so it must not keep claiming it.
    void releaseTab(tabId);
    const remaining = tabsRef.current.filter((t) => t.id !== tabId);
    setTabs(remaining);
    if (activeIdRef.current === tabId) {
      setActiveId(remaining[remaining.length - 1]?.id ?? null);
    }
    if (remaining.length === 0) {
      // Nothing left to show; close the window without re-running the
      // dock-all-on-close handler.
      void getCurrentWindow().destroy();
    }
  }, []);

  // Closing a tab sends it back to the main window.
  const dockTabBack = useCallback(
    async (tabId: string) => {
      const tab = tabsRef.current.find((t) => t.id === tabId);
      if (!tab) return;
      try {
        // Release before the main window claims it back.
        await releaseTab(tabId);
        await emitTo(MAIN_WINDOW_LABEL, 'tab:dock', {
          tabId: tab.id,
          type: tab.type,
          title: tab.title,
          data: tab.data,
        });
      } catch (e) {
        console.error('Failed to dock tab back:', e);
      }
      dropLocalTab(tabId);
    },
    [dropLocalTab],
  );

  // Ctrl+W and the tab's X close the view completely. Unlike the content
  // "Back" buttons and closing the window, the tab is not handed back to the
  // main window; the tune itself is untouched, so reopening it from the
  // sidebar brings it back.
  const closeTabCompletely = useCallback(
    (tabId: string) => {
      const tab = tabsRef.current.find((t) => t.id === tabId);
      if (!tab) return;
      if (tab.dirty || dirtyNowRef.current) {
        setPendingClose(tab);
        return;
      }
      dropLocalTab(tabId);
    },
    [dropLocalTab],
  );

  // Keep the main window's tab shortcuts working here: Ctrl+W closes the
  // active tab, Ctrl+Tab / Ctrl+Shift+Tab cycle the strip in on-screen order.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();
      if (key === 'w') {
        e.preventDefault();
        const id = activeIdRef.current;
        if (id) closeTabCompletely(id);
        return;
      }
      if (e.key === 'Tab') {
        e.preventDefault();
        const target = nextTabId(
          tabsRef.current,
          activeIdRef.current,
          e.shiftKey ? -1 : 1,
        );
        if (target) setActiveId(target);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [closeTabCompletely]);

  // Dragging a tab out: another window adopts it, or it opens in a new one.
  const handleTearOut = useCallback(
    async (tabId: string) => {
      const tab = tabsRef.current.find((t) => t.id === tabId);
      if (!tab) return;
      try {
        // Release before handing over: the target claims on arrival, and a
        // claim whose owner still shows the tab is refused. Without this a
        // popped-out tab could vanish instead of moving.
        tabDragLog('handoff:release', { window: windowLabel(), tab: tabId });
        await releaseTab(tabId);
        const moved = await transferTabToDropTarget({
          tab: {
            id: tab.id,
            title: tab.title,
            icon: tab.icon ?? iconForType(tab.type),
            dirty: tab.dirty,
          },
          content: {
            type: tab.type as TabContent['type'],
            data: tab.data as TabContent['data'],
            gauge: tab.gauge,
          },
        });
        tabDragLog('handoff:result', { window: windowLabel(), tab: tabId, moved });
        if (moved) {
          dropLocalTab(tabId);
        } else {
          // Dropped back in this window: keep it and take ownership back.
          await claimTab(tabId);
        }
      } catch (e) {
        // Handoff failed; take the tab back so it stays visible.
        await claimTab(tabId);
        console.error('Failed to move tab out of the window:', e);
      }
    },
    [dropLocalTab],
  );

  // Safety net for uniqueness in this window, mirroring the main window's
  // reconciler.
  const dropLocalTabRef = useRef(dropLocalTab);
  dropLocalTabRef.current = dropLocalTab;
  useEffect(() => {
    const reconcile = async () => {
      const owners = await tabOwners();
      const mine = windowLabel();
      for (const [tabId, owner] of Object.entries(owners)) {
        if (owner !== mine && tabsRef.current.some((t) => t.id === tabId)) {
          console.warn(`[tabs] ${tabId} is owned by ${owner}; dropping the local copy`);
          dropLocalTabRef.current(tabId);
        }
      }
    };
    const timer = window.setInterval(() => { void reconcile(); }, 3000);
    window.addEventListener('focus', reconcile);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', reconcile);
    };
  }, []);

  const handleTabReorder = useCallback((next: BarTab[]) => {
    setTabs((prev) => {
      const byId = new Map(prev.map((t) => [t.id, t]));
      return next
        .map((t) => byId.get(t.id))
        .filter((t): t is PopOutTab => Boolean(t));
    });
  }, []);

  // Closing the window docks every tab back rather than dropping them.
  useEffect(() => {
    const win = getCurrentWindow();
    let unlisten: UnlistenFn | undefined;
    (async () => {
      unlisten = await win.onCloseRequested(async (event) => {
        event.preventDefault();
        for (const tab of tabsRef.current) {
          await releaseTab(tab.id);
          await emitTo(MAIN_WINDOW_LABEL, 'tab:dock', {
            tabId: tab.id,
            type: tab.type,
            title: tab.title,
            data: tab.data,
          }).catch(() => {});
        }
        await releaseWindowTabs();
        await win.destroy();
      });
    })();
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  // Handle data changes and sync back to the main window
  const handleDataChange = useCallback(
    (newData: TunerTableData) => {
      const tabId = activeIdRef.current;
      if (!tabId) return;
      setTabs((prev) => prev.map((t) => (t.id === tabId ? { ...t, data: newData } : t)));
      emit('table:updated', {
        tabId,
        type: 'table',
        data: newData,
      }).catch(console.error);
    },
    [],
  );

  const handleCurveChange = useCallback((values: { xBins: number[]; yBins: number[] }) => {
    const tabId = activeIdRef.current;
    const tab = tabsRef.current.find((t) => t.id === tabId);
    if (!tabId || !tab || tab.type !== 'curve' || !tab.data) return;
    const curveData = tab.data as CurveData;
    const updatedData = {
      ...curveData,
      x_bins: values.xBins,
      y_bins: values.yBins,
    };
    setTabs((prev) =>
      prev.map((t) => (t.id === tabId ? { ...t, data: updatedData } : t)),
    );
    emit('table:updated', {
      tabId,
      type: 'curve',
      data: updatedData,
    }).catch(console.error);
  }, []);

  // Render the active tab's content.
  const renderContent = () => {
    if (!activeTab) return null;

    switch (activeTab.type) {
      case 'dashboard':
        return <TsDashboard isConnected={isConnected} />;

      case 'table':
        if (!activeTab.data) {
          return (
            <div className="popout-loading">
              <p>Loading table...</p>
            </div>
          );
        }
        return (
          <TableEditor
            data={activeTab.data as TunerTableData}
            onChange={handleDataChange}
            onBurn={() => {
              emit('action:burn', {}).catch(console.error);
            }}
          />
        );

      case 'curve':
        if (!activeTab.data) {
          return (
            <div className="popout-loading">
              <p>Loading curve...</p>
            </div>
          );
        }
        return (
          <CurveEditor
            data={activeTab.data as CurveData}
            embedded={false}
            simpleGaugeInfo={activeTab.gauge ?? undefined}
            onValuesChange={handleCurveChange}
            onBack={() => dockTabBack(activeTab.id)}
          />
        );

      case 'dialog':
        if (!activeTab.data) {
          return (
            <div className="popout-loading">
              <p>Loading dialog...</p>
            </div>
          );
        }
        return (
          <DialogRenderer
            definition={activeTab.data as RendererDialogDef}
            onBack={() => dockTabBack(activeTab.id)}
            openTable={(tableName) => {
              emit('action:openTable', { tableName }).catch(console.error);
            }}
            context={constantValues}
            displayTitle={activeTab.title}
            onUpdate={async () => {
              const values = await invoke<Record<string, number>>('get_all_constant_values');
              setConstantValues(values);
            }}
          />
        );

      case 'autotune':
        return (
          <AutoTune
            tableName={(activeTab.data as string) || ''}
            onClose={() => dockTabBack(activeTab.id)}
            isConnected={isConnected}
          />
        );

      case 'datalog':
        return <DataLogView />;

      case 'agent':
        return (
          <div style={{ display: 'flex', flexDirection: 'column', height: '100%', padding: '8px' }}>
            <AgentDock />
          </div>
        );

      default:
        return <div className="popout-unsupported">Unsupported content type</div>;
    }
  };

  if (loading) {
    return (
      <ThemeProvider>
        <div className="popout-window popout-loading">
          <p>Loading...</p>
        </div>
      </ThemeProvider>
    );
  }

  if (error) {
    return (
      <ThemeProvider>
        <div className="popout-window popout-error">
          <p>{error}</p>
          <button onClick={() => void getCurrentWindow().destroy()}>Close</button>
        </div>
      </ThemeProvider>
    );
  }

  const barTabs: BarTab[] = tabs.map((t) => ({
    id: t.id,
    title: t.title,
    icon: t.icon,
    dirty: t.dirty,
  }));

  return (
    <ThemeProvider>
      <div className="popout-window">
        {barTabs.length > 0 && (
          <TabBar
            tabs={barTabs}
            activeTabId={activeId}
            onTabSelect={setActiveId}
            onTabClose={closeTabCompletely}
            onTabPopout={handleTearOut}
            onTabReorder={handleTabReorder}
            dropTargetActive={tabDropTargetActive}
          />
        )}
        <div className="popout-content">{renderContent()}</div>
      </div>

      <UnsavedChangesDialog
        open={pendingClose !== null}
        tabTitle={pendingClose?.title ?? null}
        onCancel={() => setPendingClose(null)}
        onSave={async () => {
          const tab = pendingClose;
          setPendingClose(null);
          try {
            await invoke('save_tune', { path: null });
          } catch (e) {
            console.error('Failed to save tune:', e);
          }
          if (tab) dropLocalTab(tab.id);
        }}
        onDiscard={() => {
          const tab = pendingClose;
          setPendingClose(null);
          if (tab) dropLocalTab(tab.id);
        }}
      />
    </ThemeProvider>
  );
}
