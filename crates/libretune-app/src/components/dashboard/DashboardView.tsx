/**
 * `DashboardView` — the v2 dashboard surface and designer.
 *
 * Loads the whole gauge/dashboard library from the backend (`lt_library`),
 * renders pages of gauge instances, and provides the design workflow:
 * gauge library + drag-to-place, the tabbed inspector (gauge file or
 * per-placement overrides), layers/z-order, undo/redo, Gauge Studio, the
 * app-wide Defaults Studio, and bundle import/export with channel remap.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { open, save as saveDialog } from '@tauri-apps/plugin-dialog';
import type {
  DashFile,
  GaugeFile,
  GaugeInstance,
  LayerDefaults,
  LayoutRect,
  MotionSpec,
  Page,
  StyleTokens,
} from '@libretune/gauge-core';
import GaugeCanvas from './GaugeCanvas';
import GaugeStudio from './GaugeStudio';
import DefaultsStudio from './DefaultsStudio';
import ChannelRemapDialog from './ChannelRemapDialog';
import Inspector from './inspector/Inspector';
import { previewValue } from './previewValues';
import {
  buildBundle,
  findChannelMismatches,
  parseBundle,
  parseGaugeFile,
  serializeBundle,
  slug,
  uniquePath,
  type ChannelMismatch,
  type DashBundle,
} from './dashboardIO';
import './dashboard.css';

interface LtGaugeEntry {
  path: string;
  gauge: GaugeFile;
}

interface LtDashEntry {
  name: string;
  path: string;
  dash: DashFile;
}

interface LtLibrary {
  gauges: LtGaugeEntry[];
  dashboards: LtDashEntry[];
  gauges_dir: string;
  dashboards_dir: string;
}

interface ChannelInfo {
  name: string;
}

interface PendingImport {
  bundle: DashBundle;
  mismatches: ChannelMismatch[];
}

interface DragState {
  index: number;
  startX: number;
  startY: number;
  origX: number;
  origY: number;
  width: number;
  height: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function rectStyle(layout: LayoutRect): React.CSSProperties {
  return {
    left: `${layout.x * 100}%`,
    top: `${layout.y * 100}%`,
    width: `${layout.w * 100}%`,
    height: `${layout.h * 100}%`,
  };
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function isEmptyTokens(value: unknown): boolean {
  return !value || JSON.stringify(value) === '{}';
}

/** Default data binding per renderer family for a brand-new gauge. */
function templateData(rendererId: string): GaugeFile['data'] {
  const needsPercent =
    rendererId === 'h-bar' ||
    rendererId === 'v-bar' ||
    rendererId === 'segmented-bar' ||
    rendererId === 'led';
  return {
    channel: needsPercent ? 'tps' : 'rpm',
    fallbacks: [],
    units: needsPercent ? '%' : 'rpm',
    range: needsPercent ? { min: 0, max: 100 } : { min: 0, max: 8000 },
    warn: null,
    crit: null,
    low_warn: null,
    low_crit: null,
    digits: 0,
    peak_hold: null,
    enabled_condition: null,
  };
}

export default function DashboardView({ isConnected = false }: DashboardViewProps) {
  const [library, setLibrary] = useState<LtLibrary | null>(null);
  const [appDefaults, setAppDefaults] = useState<LayerDefaults>({});
  const [error, setError] = useState<string | null>(null);
  const [selectedPath, setSelectedPath] = useState('');
  const [pageIndex, setPageIndex] = useState(0);
  const [designerMode, setDesignerMode] = useState(false);
  const [previewValues, setPreviewValues] = useState(false);
  const [selectedGaugeId, setSelectedGaugeId] = useState<string | null>(null);
  const [selectedInstanceIndex, setSelectedInstanceIndex] = useState<number | null>(null);
  const [instanceEditing, setInstanceEditing] = useState<'gauge' | 'instance'>('gauge');
  const [studioOpen, setStudioOpen] = useState(false);
  const [defaultsOpen, setDefaultsOpen] = useState(false);
  const [dirtyGauges, setDirtyGauges] = useState<ReadonlySet<string>>(new Set());
  const [dirtyDashes, setDirtyDashes] = useState<ReadonlySet<string>>(new Set());
  const [newRenderer, setNewRenderer] = useState('analog-dial');
  const [busy, setBusy] = useState(false);
  const [availableChannels, setAvailableChannels] = useState<string[]>([]);
  const [pendingImport, setPendingImport] = useState<PendingImport | null>(null);

  // Undo/redo: whole-library snapshots (small JSON documents).
  const [history, setHistory] = useState<LtLibrary[]>([]);
  const [future, setFuture] = useState<LtLibrary[]>([]);

  const containerRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);

  // --- load ---------------------------------------------------------------

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const lib = await invoke<LtLibrary>('lt_library');
        if (cancelled) return;
        setLibrary(lib);

        try {
          const settings = await invoke<{
            selected_dashboard?: string;
            gauge_defaults?: string;
          }>('get_settings');
          const saved = settings.selected_dashboard;
          if (saved) {
            const match = lib.dashboards.find((d) => d.name === saved || d.path.endsWith(saved));
            if (match) setSelectedPath(match.path);
          }
          if (settings.gauge_defaults) {
            try {
              setAppDefaults(JSON.parse(settings.gauge_defaults) as LayerDefaults);
            } catch {
              setAppDefaults({});
            }
          }
        } catch {
          // Settings unavailable — fall through.
        }
        setSelectedPath((prev) => prev || lib.dashboards[0]?.path || '');

        try {
          const channels = await invoke<ChannelInfo[]>('get_available_channels');
          setAvailableChannels(channels.map((c) => c.name));
        } catch {
          setAvailableChannels([]);
        }
      } catch (e) {
        if (!cancelled) setError(String(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Refresh the library when the post-processing commands write files
  // (e.g. an applied AI gauge proposal or a bundle import from elsewhere).
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    (async () => {
      try {
        const { listen } = await import('@tauri-apps/api/event');
        unlisten = await listen('gauge:library_changed', () => {
          void (async () => {
            try {
              const lib = await invoke<LtLibrary>('lt_library');
              setLibrary(lib);
              setSelectedPath((prev) =>
                lib.dashboards.some((d) => d.path === prev)
                  ? prev
                  : (lib.dashboards[0]?.path ?? ''),
              );
            } catch (e) {
              setError(String(e));
            }
          })();
        });
      } catch {
        // Not running under Tauri (tests) — nothing to listen to.
      }
    })();
    return () => unlisten?.();
  }, []);

  useEffect(() => {
    if (!selectedPath || !library) return;
    const name = library.dashboards.find((d) => d.path === selectedPath)?.name;
    if (name) void invoke('update_setting', { key: 'selected_dashboard', value: name }).catch(() => {});
  }, [selectedPath, library]);

  // --- derived ------------------------------------------------------------

  const entry = library?.dashboards.find((d) => d.path === selectedPath) ?? null;
  const dash = entry?.dash ?? null;
  const safePageIndex = dash ? Math.min(pageIndex, Math.max(0, dash.pages.length - 1)) : 0;
  const page: Page | null = dash?.pages[safePageIndex] ?? null;

  const gaugesById = useMemo(
    () => new Map((library?.gauges ?? []).map((g) => [g.gauge.id, g.gauge])),
    [library],
  );
  // Preview providers, memoized by gauge id so the canvases are not rebuilt on
  // every DashboardView render. Stable identity is what the GaugeHost effect
  // keys on; a fresh closure per render would respawn the renderers.
  const previewProviders = useMemo(() => {
    if (!previewValues || !library) return null;
    return new Map(
      library.gauges.map(({ gauge }) => [
        gauge.id,
        () => previewValue(gauge.data.channel, performance.now()),
      ]),
    );
  }, [previewValues, library]);
  const selectedGauge = selectedGaugeId ? (gaugesById.get(selectedGaugeId) ?? null) : null;
  const selectedInstance =
    selectedInstanceIndex != null && page ? (page.items[selectedInstanceIndex] ?? null) : null;
  const dirty = dirtyGauges.size > 0 || dirtyDashes.size > 0;

  const markGaugeDirty = (id: string) => setDirtyGauges((prev) => new Set(prev).add(id));
  const markDashDirty = (path: string) => setDirtyDashes((prev) => new Set(prev).add(path));

  const snapshot = useCallback(() => {
    if (!library) return;
    setHistory((prev) => {
      const next = [...prev, clone(library)];
      return next.length > 50 ? next.slice(next.length - 50) : next;
    });
    setFuture([]);
  }, [library]);

  const undo = useCallback(() => {
    setHistory((prev) => {
      if (prev.length === 0 || !library) return prev;
      const previous = prev[prev.length - 1];
      setFuture((f) => [...f, clone(library)]);
      setLibrary(previous);
      return prev.slice(0, -1);
    });
  }, [library]);

  const redo = useCallback(() => {
    setFuture((prev) => {
      if (prev.length === 0 || !library) return prev;
      const next = prev[prev.length - 1];
      setHistory((h) => [...h, clone(library)]);
      setLibrary(next);
      return prev.slice(0, -1);
    });
  }, [library]);

  // --- mutations ----------------------------------------------------------

  const updateDash = useCallback(
    (next: DashFile, record = true) => {
      if (!library || !entry) return;
      if (record) snapshot();
      setLibrary({
        ...library,
        dashboards: library.dashboards.map((d) =>
          d.path === entry.path ? { ...d, dash: next } : d,
        ),
      });
      markDashDirty(entry.path);
    },
    [library, entry, snapshot],
  );

  const updateGauge = useCallback(
    (id: string, next: GaugeFile, record = true) => {
      if (!library) return;
      if (record) snapshot();
      setLibrary({
        ...library,
        gauges: library.gauges.map((g) => (g.gauge.id === id ? { ...g, gauge: next } : g)),
      });
      markGaugeDirty(id);
    },
    [library, snapshot],
  );

  const updateInstance = useCallback(
    (index: number, next: GaugeInstance, record = true) => {
      if (!dash || !page) return;
      updateDash(
        {
          ...dash,
          pages: dash.pages.map((p, i) =>
            i === safePageIndex
              ? { ...p, items: p.items.map((it, ii) => (ii === index ? next : it)) }
              : p,
          ),
        },
        record,
      );
    },
    [dash, page, safePageIndex, updateDash],
  );

  const save = useCallback(async () => {
    if (!library) return;
    setBusy(true);
    try {
      for (const id of dirtyGauges) {
        const gaugeEntry = library.gauges.find((g) => g.gauge.id === id);
        if (gaugeEntry) {
          await invoke('ltgauge_write', { path: gaugeEntry.path, gauge: gaugeEntry.gauge });
        }
      }
      for (const path of dirtyDashes) {
        const dashEntry = library.dashboards.find((d) => d.path === path);
        if (dashEntry) {
          await invoke('ltdash_write', { path: dashEntry.path, dash: dashEntry.dash });
        }
      }
      setDirtyGauges(new Set());
      setDirtyDashes(new Set());
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }, [library, dirtyGauges, dirtyDashes]);

  // --- gauge library ------------------------------------------------------

  const createGauge = useCallback(async () => {
    if (!library) return;
    try {
      snapshot();
      const id = await invoke<string>('lt_new_id');
      const name = `${newRenderer} gauge`;
      const path = uniquePath(
        library.gauges_dir,
        name,
        'ltgauge',
        library.gauges.map((g) => g.path),
      );
      const gauge: GaugeFile = {
        schema_version: 2,
        id,
        name,
        data: templateData(newRenderer),
        renderer: { id: newRenderer },
      };
      setLibrary({ ...library, gauges: [...library.gauges, { path, gauge }] });
      markGaugeDirty(id);
      setSelectedGaugeId(id);
      setSelectedInstanceIndex(null);
    } catch (e) {
      setError(String(e));
    }
  }, [library, newRenderer, snapshot]);

  const duplicateGauge = useCallback(async () => {
    if (!library || !selectedGauge) return;
    try {
      snapshot();
      const id = await invoke<string>('lt_new_id');
      const name = `${selectedGauge.name} copy`;
      const path = uniquePath(
        library.gauges_dir,
        name,
        'ltgauge',
        library.gauges.map((g) => g.path),
      );
      const copy = clone(selectedGauge);
      copy.id = id;
      copy.name = name;
      setLibrary({ ...library, gauges: [...library.gauges, { path, gauge: copy }] });
      markGaugeDirty(id);
      setSelectedGaugeId(id);
    } catch (e) {
      setError(String(e));
    }
  }, [library, selectedGauge, snapshot]);

  const deleteGauge = useCallback(async () => {
    if (!library || !selectedGauge) return;
    const referenced = library.dashboards.some((d) =>
      d.dash.pages.some((p) => p.items.some((it) => it.gauge_ref === selectedGauge.id)),
    );
    if (
      referenced &&
      !window.confirm(`"${selectedGauge.name}" is used by a dashboard. Delete it anyway?`)
    ) {
      return;
    }
    const gaugeEntry = library.gauges.find((g) => g.gauge.id === selectedGauge.id);
    try {
      snapshot();
      if (gaugeEntry) await invoke('lt_delete_file', { path: gaugeEntry.path });
      setLibrary({
        ...library,
        gauges: library.gauges.filter((g) => g.gauge.id !== selectedGauge.id),
      });
      setDirtyGauges((prev) => {
        const next = new Set(prev);
        next.delete(selectedGauge.id);
        return next;
      });
      setSelectedGaugeId(null);
      setStudioOpen(false);
    } catch (e) {
      setError(String(e));
    }
  }, [library, selectedGauge, snapshot]);

  const addInstance = useCallback(
    (gaugeId: string, layout: LayoutRect) => {
      if (!dash || !page) return;
      const instance: GaugeInstance = {
        gauge_ref: gaugeId,
        layout,
        anchor: null,
        z: page.items.length,
      };
      updateDash({
        ...dash,
        pages: dash.pages.map((p, i) =>
          i === safePageIndex ? { ...p, items: [...p.items, instance] } : p,
        ),
      });
      setSelectedInstanceIndex(page.items.length);
    },
    [dash, page, safePageIndex, updateDash],
  );

  const addSelectedToPage = useCallback(() => {
    if (!selectedGauge) return;
    addInstance(selectedGauge.id, { x: 0.08, y: 0.08, w: 0.26, h: 0.26 });
  }, [selectedGauge, addInstance]);

  // --- import / export ----------------------------------------------------

  const exportGauge = useCallback(async () => {
    if (!selectedGauge) return;
    try {
      const path = await saveDialog({
        defaultPath: `${slug(selectedGauge.name)}.ltgauge`,
        filters: [{ name: 'LibreTune gauge', extensions: ['ltgauge'] }],
      });
      if (!path) return;
      await invoke('lt_write_text_file', {
        path,
        contents: JSON.stringify(selectedGauge, null, 2),
      });
    } catch (e) {
      setError(String(e));
    }
  }, [selectedGauge]);

  const exportDashboard = useCallback(async () => {
    if (!dash) return;
    try {
      const path = await saveDialog({
        defaultPath: `${slug(dash.name)}.ltdashbundle`,
        filters: [{ name: 'LibreTune dashboard bundle', extensions: ['ltdashbundle'] }],
      });
      if (!path) return;
      const referenced = new Set<string>();
      for (const p of dash.pages) for (const item of p.items) referenced.add(item.gauge_ref);
      const gauges = (library?.gauges ?? [])
        .filter((g) => referenced.has(g.gauge.id))
        .map((g) => g.gauge);
      await invoke('lt_write_text_file', {
        path,
        contents: serializeBundle(buildBundle(dash, gauges)),
      });
    } catch (e) {
      setError(String(e));
    }
  }, [dash, library]);

  const finalizeImport = useCallback(
    async (bundle: DashBundle, mapping: Record<string, string | null>) => {
      if (!library) return;
      snapshot();
      const idMap = new Map<string, string>();
      const existingIds = new Set(library.gauges.map((g) => g.gauge.id));
      const newGauges: LtGaugeEntry[] = [];
      const allPaths = library.gauges.map((g) => g.path);

      for (const gauge of bundle.gauges) {
        let id = gauge.id;
        if (existingIds.has(id)) {
          id = await invoke<string>('lt_new_id');
        }
        existingIds.add(id);
        idMap.set(gauge.id, id);

        const mappedChannel = mapping[gauge.id];
        const imported: GaugeFile = {
          ...clone(gauge),
          id,
          data: mappedChannel ? { ...gauge.data, channel: mappedChannel } : gauge.data,
        };
        const path = uniquePath(library.gauges_dir, imported.name, 'ltgauge', allPaths);
        allPaths.push(path);
        await invoke('ltgauge_write', { path, gauge: imported });
        newGauges.push({ path, gauge: imported });
      }

      const importedDash: DashFile = {
        ...clone(bundle.dash),
        pages: bundle.dash.pages.map((p) => ({
          ...p,
          items: p.items.map((item) => ({
            ...item,
            gauge_ref: idMap.get(item.gauge_ref) ?? item.gauge_ref,
          })),
        })),
      };
      const dashPath = uniquePath(
        library.dashboards_dir,
        importedDash.name,
        'ltdash',
        library.dashboards.map((d) => d.path),
      );
      await invoke('ltdash_write', { path: dashPath, dash: importedDash });

      setLibrary({
        ...library,
        gauges: [...library.gauges, ...newGauges],
        dashboards: [
          ...library.dashboards,
          { name: importedDash.name, path: dashPath, dash: importedDash },
        ],
      });
      setSelectedPath(dashPath);
      setPageIndex(0);
      setPendingImport(null);
    },
    [library, snapshot],
  );

  const importDashboard = useCallback(async () => {
    try {
      const picked = await open({
        multiple: false,
        filters: [{ name: 'LibreTune dashboard bundle', extensions: ['ltdashbundle', 'json'] }],
      });
      if (!picked || Array.isArray(picked)) return;
      const text = await invoke<string>('lt_read_text_file', { path: picked });
      const bundle = parseBundle(text);
      const mismatches = findChannelMismatches(bundle.gauges, availableChannels);
      if (mismatches.length > 0) {
        setPendingImport({ bundle, mismatches });
        return;
      }
      await finalizeImport(bundle, {});
    } catch (e) {
      setError(String(e));
    }
  }, [availableChannels, finalizeImport]);

  const importGauge = useCallback(async () => {
    if (!library) return;
    try {
      const picked = await open({
        multiple: false,
        filters: [{ name: 'LibreTune gauge', extensions: ['ltgauge', 'json'] }],
      });
      if (!picked || Array.isArray(picked)) return;
      const text = await invoke<string>('lt_read_text_file', { path: picked });
      const incoming = parseGaugeFile(text);
      const mismatches = findChannelMismatches([incoming], availableChannels);
      if (mismatches.length > 0) {
        // Reuse the remap dialog with a one-gauge bundle.
        setPendingImport({
          bundle: {
            kind: 'ltdashbundle',
            schema_version: 2,
            dash: {
              schema_version: 2,
              name: 'Imported gauge',
              pages: [{ id: 'import', name: 'Import', items: [] }],
            },
            gauges: [incoming],
          },
          mismatches,
        });
        return;
      }
      snapshot();
      const id = library.gauges.some((g) => g.gauge.id === incoming.id)
        ? await invoke<string>('lt_new_id')
        : incoming.id;
      const gauge: GaugeFile = { ...incoming, id };
      const path = uniquePath(
        library.gauges_dir,
        gauge.name,
        'ltgauge',
        library.gauges.map((g) => g.path),
      );
      await invoke('ltgauge_write', { path, gauge });
      setLibrary({ ...library, gauges: [...library.gauges, { path, gauge }] });
      setSelectedGaugeId(gauge.id);
    } catch (e) {
      setError(String(e));
    }
  }, [library, availableChannels, snapshot]);

  // --- designer interactions ---------------------------------------------

  const onGaugePointerDown = useCallback(
    (e: React.PointerEvent, index: number) => {
      if (!designerMode || !page) return;
      e.preventDefault();
      e.stopPropagation();
      const item = page.items[index];
      if (!item) return;
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect || rect.width === 0 || rect.height === 0) return;
      setSelectedGaugeId(item.gauge_ref);
      setSelectedInstanceIndex(index);
      dragRef.current = {
        index,
        startX: e.clientX,
        startY: e.clientY,
        origX: item.layout.x,
        origY: item.layout.y,
        width: rect.width,
        height: rect.height,
      };
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    },
    [designerMode, page],
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || !dash || !page) return;
      const item = page.items[drag.index];
      if (!item) return;
      const snap = (v: number) => Math.round(v * 100) / 100;
      const x = clamp(snap(drag.origX + (e.clientX - drag.startX) / drag.width), 0, 1 - item.layout.w);
      const y = clamp(snap(drag.origY + (e.clientY - drag.startY) / drag.height), 0, 1 - item.layout.h);
      if (x === item.layout.x && y === item.layout.y) return;
      updateInstance(drag.index, { ...item, layout: { ...item.layout, x, y } }, false);
    },
    [dash, page, updateInstance],
  );

  const endDrag = useCallback(() => {
    if (dragRef.current) snapshot();
    dragRef.current = null;
  }, [snapshot]);

  const removeSelectedInstance = useCallback(() => {
    if (!dash || !page || selectedInstanceIndex == null) return;
    updateDash({
      ...dash,
      pages: dash.pages.map((p, i) =>
        i === safePageIndex
          ? { ...p, items: p.items.filter((_, ii) => ii !== selectedInstanceIndex) }
          : p,
      ),
    });
    setSelectedInstanceIndex(null);
  }, [dash, page, selectedInstanceIndex, safePageIndex, updateDash]);

  const raiseInstance = useCallback(
    (index: number, delta: number) => {
      if (!page) return;
      const item = page.items[index];
      if (!item) return;
      updateInstance(index, { ...item, z: clamp((item.z ?? 0) + delta, 0, 999) });
    },
    [page, updateInstance],
  );

  const onCanvasDrop = useCallback(
    (e: React.DragEvent) => {
      if (!designerMode) return;
      e.preventDefault();
      const gaugeId = e.dataTransfer.getData('application/x-lt-gauge');
      if (!gaugeId) return;
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect || rect.width === 0 || rect.height === 0) return;
      const w = 0.26;
      const h = 0.26;
      const x = clamp((e.clientX - rect.left) / rect.width - w / 2, 0, 1 - w);
      const y = clamp((e.clientY - rect.top) / rect.height - h / 2, 0, 1 - h);
      addInstance(gaugeId, { x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100, w, h });
    },
    [designerMode, addInstance],
  );

  // Keyboard: delete placement, undo/redo, save.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = !!target && /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName);
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void save();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !typing) {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y' && !typing) {
        e.preventDefault();
        redo();
        return;
      }
      if (designerMode && (e.key === 'Delete' || e.key === 'Backspace') && !typing) {
        if (selectedInstanceIndex == null) return;
        e.preventDefault();
        removeSelectedInstance();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [designerMode, selectedInstanceIndex, removeSelectedInstance, save, undo, redo]);

  // --- render -------------------------------------------------------------

  if (error) {
    return (
      <div className="dashboard-view dashboard-error">
        <h3>Dashboard unavailable</h3>
        <p>{error}</p>
        <button type="button" className="dashboard-btn" onClick={() => setError(null)}>
          Dismiss
        </button>
      </div>
    );
  }

  if (!library || !dash) {
    return <div className="dashboard-view dashboard-loading">Loading dashboard…</div>;
  }

  const overrideCarrier: GaugeFile | null =
    selectedGauge && selectedInstance && instanceEditing === 'instance'
      ? {
          ...selectedGauge,
          style: selectedInstance.style_overrides ?? {},
          motion: selectedInstance.motion_overrides ?? {},
        }
      : null;

  return (
    <div className="dashboard-view">
      <div className="dashboard-toolbar">
        <h3 className="dashboard-title">{dash.name}</h3>
        <select
          className="dashboard-select"
          value={selectedPath}
          onChange={(e) => {
            setSelectedPath(e.target.value);
            setPageIndex(0);
            setSelectedInstanceIndex(null);
            setSelectedGaugeId(null);
          }}
        >
          {library.dashboards.map((d) => (
            <option key={d.path} value={d.path}>
              {d.name}
            </option>
          ))}
        </select>
        <div className="dashboard-toolbar-spacer" />
        <button type="button" className="dashboard-btn" onClick={undo} disabled={history.length === 0} title="Undo (Ctrl+Z)">
          Undo
        </button>
        <button type="button" className="dashboard-btn" onClick={redo} disabled={future.length === 0} title="Redo (Ctrl+Shift+Z)">
          Redo
        </button>
        <button type="button" className="dashboard-btn" onClick={() => void exportDashboard()}>
          Export…
        </button>
        <button type="button" className="dashboard-btn" onClick={() => void importDashboard()}>
          Import…
        </button>
        <button type="button" className="dashboard-btn" onClick={() => setDefaultsOpen(true)}>
          Defaults…
        </button>
        {dirty && (
          <span className="dashboard-dirty" title="Unsaved changes">
            ●
          </span>
        )}
        <button
          type="button"
          className={previewValues ? 'dashboard-btn active' : 'dashboard-btn'}
          onClick={() => setPreviewValues((v) => !v)}
          title="Feed plausible synthetic values to every gauge (design review without an ECU)"
        >
          {previewValues ? 'Preview on' : 'Preview'}
        </button>
        <button
          type="button"
          className={designerMode ? 'dashboard-btn active' : 'dashboard-btn'}
          onClick={() => {
            setDesignerMode((v) => !v);
            setSelectedInstanceIndex(null);
          }}
        >
          {designerMode ? 'Exit design' : 'Design'}
        </button>
        <button type="button" className="dashboard-btn" onClick={() => void save()} disabled={!dirty || busy}>
          {busy ? 'Saving…' : 'Save'}
        </button>
      </div>

      {dash.pages.length > 1 && (
        <div className="dashboard-pages">
          {dash.pages.map((p, i) => (
            <button
              key={p.id}
              type="button"
              className={i === safePageIndex ? 'dashboard-page active' : 'dashboard-page'}
              onClick={() => setPageIndex(i)}
            >
              {p.name}
            </button>
          ))}
        </div>
      )}

      <div className={designerMode ? 'dashboard-main designer' : 'dashboard-main'}>
        <div
          ref={containerRef}
          className="dashboard-canvas"
          style={{ background: page?.background?.color ?? '#0b0e13' }}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerLeave={endDrag}
          onDragOver={(e) => {
            if (designerMode) e.preventDefault();
          }}
          onDrop={onCanvasDrop}
        >
          {page?.items.map((item, i) => {
            const gauge = gaugesById.get(item.gauge_ref);
            if (!gauge) {
              return (
                <div key={`missing-${i}`} className="dashboard-gauge missing" style={rectStyle(item.layout)}>
                  <span>Missing gauge</span>
                  <code>{item.gauge_ref.slice(0, 8)}</code>
                </div>
              );
            }
            return (
              <div
                key={`${item.gauge_ref}-${i}`}
                className={
                  designerMode && selectedInstanceIndex === i
                    ? 'dashboard-gauge designer selected'
                    : designerMode
                      ? 'dashboard-gauge designer'
                      : 'dashboard-gauge'
                }
                style={{ ...rectStyle(item.layout), zIndex: item.z ?? 0 }}
                onPointerDown={(e) => onGaugePointerDown(e, i)}
                onDoubleClick={() => {
                  if (!designerMode) return;
                  setSelectedGaugeId(item.gauge_ref);
                  setSelectedInstanceIndex(i);
                  setStudioOpen(true);
                }}
              >
                <GaugeCanvas
                  gauge={gauge}
                  instance={item}
                  dashboardDefaults={dash.defaults ?? null}
                  appDefaults={appDefaults}
                  isConnected={isConnected}
                  valueProvider={previewProviders?.get(gauge.id) ?? null}
                />
              </div>
            );
          })}
          {page && page.items.length === 0 && (
            <div className="dashboard-empty">
              This page has no gauges yet.{designerMode ? ' Drag a gauge from the library.' : ''}
            </div>
          )}
        </div>

        {designerMode && (
          <aside className="dashboard-sidebar">
            <section className="sidebar-section">
              <h4>Gauges</h4>
              <div className="gauge-list">
                {library.gauges.map((g) => (
                  <button
                    key={g.gauge.id}
                    type="button"
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData('application/x-lt-gauge', g.gauge.id);
                      e.dataTransfer.effectAllowed = 'copy';
                    }}
                    className={selectedGaugeId === g.gauge.id ? 'gauge-list-item active' : 'gauge-list-item'}
                    onClick={() => {
                      setSelectedGaugeId(g.gauge.id);
                      setSelectedInstanceIndex(null);
                      setInstanceEditing('gauge');
                    }}
                  >
                    <span>{g.gauge.name}</span>
                    <em>{g.gauge.renderer.id}</em>
                  </button>
                ))}
              </div>
              <div className="gauge-list-actions">
                <select
                  className="dashboard-select"
                  value={newRenderer}
                  onChange={(e) => setNewRenderer(e.target.value)}
                >
                  {[
                    'analog-dial',
                    'tach',
                    'arc-sweep',
                    'round',
                    'fuel-meter',
                    'h-bar',
                    'v-bar',
                    'segmented-bar',
                    'digital-readout',
                    'trend',
                    'histogram',
                    'led',
                  ].map((id) => (
                    <option key={id} value={id}>
                      {id}
                    </option>
                  ))}
                </select>
                <button type="button" className="dashboard-btn" onClick={() => void createGauge()}>
                  New
                </button>
                <button
                  type="button"
                  className="dashboard-btn"
                  onClick={() => void duplicateGauge()}
                  disabled={!selectedGauge}
                >
                  Duplicate
                </button>
                <button
                  type="button"
                  className="dashboard-btn danger"
                  onClick={() => void deleteGauge()}
                  disabled={!selectedGauge}
                >
                  Delete
                </button>
              </div>
              <div className="gauge-list-actions">
                <button
                  type="button"
                  className="dashboard-btn"
                  onClick={addSelectedToPage}
                  disabled={!selectedGauge}
                >
                  Add to page
                </button>
                <button
                  type="button"
                  className="dashboard-btn"
                  onClick={() => setStudioOpen(true)}
                  disabled={!selectedGauge}
                >
                  Studio
                </button>
                <button
                  type="button"
                  className="dashboard-btn"
                  onClick={() => void exportGauge()}
                  disabled={!selectedGauge}
                >
                  Export gauge…
                </button>
                <button type="button" className="dashboard-btn" onClick={() => void importGauge()}>
                  Import gauge…
                </button>
              </div>
            </section>

            {page && page.items.length > 0 && (
              <section className="sidebar-section">
                <h4>Layers</h4>
                <div className="layer-list">
                  {[...page.items]
                    .map((item, index) => ({ item, index }))
                    .sort((a, b) => (b.item.z ?? 0) - (a.item.z ?? 0))
                    .map(({ item, index }) => (
                      <div
                        key={`${item.gauge_ref}-${index}`}
                        className={selectedInstanceIndex === index ? 'layer-row active' : 'layer-row'}
                      >
                        <button
                          type="button"
                          className="layer-name"
                          onClick={() => {
                            setSelectedInstanceIndex(index);
                            setSelectedGaugeId(item.gauge_ref);
                          }}
                        >
                          {gaugesById.get(item.gauge_ref)?.name ?? 'Missing'}
                        </button>
                        <span className="layer-z">z {item.z ?? 0}</span>
                        <button type="button" className="insp-link" onClick={() => raiseInstance(index, 1)} title="Raise">
                          ↑
                        </button>
                        <button type="button" className="insp-link" onClick={() => raiseInstance(index, -1)} title="Lower">
                          ↓
                        </button>
                      </div>
                    ))}
                </div>
                {selectedInstanceIndex != null && (
                  <button type="button" className="dashboard-btn danger" onClick={removeSelectedInstance}>
                    Remove from page
                  </button>
                )}
              </section>
            )}

            {selectedGauge && (
              <section className="sidebar-section inspector-section">
                {selectedInstance && (
                  <div className="editing-toggle">
                    <span>Editing:</span>
                    <button
                      type="button"
                      className={instanceEditing === 'gauge' ? 'insp-preset active' : 'insp-preset'}
                      onClick={() => setInstanceEditing('gauge')}
                    >
                      Gauge
                    </button>
                    <button
                      type="button"
                      className={instanceEditing === 'instance' ? 'insp-preset active' : 'insp-preset'}
                      onClick={() => setInstanceEditing('instance')}
                    >
                      This placement
                    </button>
                  </div>
                )}
                {instanceEditing === 'instance' && overrideCarrier ? (
                  <Inspector
                    mode="override"
                    gauge={overrideCarrier}
                    onChange={(next) => {
                      if (selectedInstanceIndex == null) return;
                      const styleOverrides = isEmptyTokens(next.style) ? null : (next.style as StyleTokens);
                      const motionOverrides = isEmptyTokens(next.motion) ? null : (next.motion as MotionSpec);
                      updateInstance(selectedInstanceIndex, {
                        ...selectedInstance!,
                        style_overrides: styleOverrides,
                        motion_overrides: motionOverrides,
                      });
                    }}
                  />
                ) : (
                  <Inspector
                    gauge={selectedGauge}
                    onChange={(next) => updateGauge(selectedGauge.id, next)}
                    instance={selectedInstance}
                    onInstanceChange={(next) => {
                      if (selectedInstanceIndex == null) return;
                      updateInstance(selectedInstanceIndex, next);
                    }}
                  />
                )}
              </section>
            )}

            {!selectedGauge && (
              <p className="sidebar-hint">
                Select a gauge to edit it, or drag one onto the canvas.
              </p>
            )}
          </aside>
        )}
      </div>

      {studioOpen && selectedGauge && (
        <GaugeStudio
          gauge={selectedGauge}
          dashboardDefaults={dash.defaults ?? null}
          appDefaults={appDefaults}
          onChange={(next) => updateGauge(selectedGauge.id, next)}
          onClose={() => setStudioOpen(false)}
        />
      )}

      {defaultsOpen && (
        <DefaultsStudio
          initial={appDefaults}
          onSaved={(next) => setAppDefaults(next)}
          onClose={() => setDefaultsOpen(false)}
        />
      )}

      {pendingImport && (
        <ChannelRemapDialog
          mismatches={pendingImport.mismatches}
          availableChannels={availableChannels}
          onCancel={() => setPendingImport(null)}
          onConfirm={(mapping) => {
            const pending = pendingImport;
            setPendingImport(null);
            if (pending.bundle.dash.pages[0]?.id === 'import' && pending.bundle.dash.pages[0]?.items.length === 0) {
              // Single-gauge import path: write just the gauge.
              void (async () => {
                if (!library) return;
                try {
                  snapshot();
                  const incoming = pending.bundle.gauges[0];
                  if (!incoming) return;
                  const mapped = mapping[incoming.id];
                  const gauge: GaugeFile = {
                    ...incoming,
                    id: library.gauges.some((g) => g.gauge.id === incoming.id)
                      ? await invoke<string>('lt_new_id')
                      : incoming.id,
                    data: mapped ? { ...incoming.data, channel: mapped } : incoming.data,
                  };
                  const path = uniquePath(
                    library.gauges_dir,
                    gauge.name,
                    'ltgauge',
                    library.gauges.map((g) => g.path),
                  );
                  await invoke('ltgauge_write', { path, gauge });
                  setLibrary({ ...library, gauges: [...library.gauges, { path, gauge }] });
                  setSelectedGaugeId(gauge.id);
                } catch (e) {
                  setError(String(e));
                }
              })();
            } else {
              void finalizeImport(pending.bundle, mapping);
            }
          }}
        />
      )}
    </div>
  );
}

interface DashboardViewProps {
  isConnected?: boolean;
}
