/**
 * `DashboardView` — the v2 dashboard surface.
 *
 * Loads the whole gauge/dashboard library from the backend
 * (`lt_library`: creates the defaults on first run, then returns every
 * `.ltgauge` + `.ltdash` file), renders pages of gauge instances, and
 * offers a minimal layout designer (select, drag, delete, save).
 *
 * Property editing, the gauge library browser, presets and the Gauge
 * Studio arrive with the Phase-4 designer work; this phase is about
 * getting the app rendering from the new format.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import type {
  DashFile,
  GaugeFile,
  GaugeInstance,
  LayoutRect,
  Page,
} from '@libretune/gauge-core';
import GaugeCanvas from './GaugeCanvas';
import './dashboard.css';

interface LtDashEntry {
  name: string;
  path: string;
  dash: DashFile;
}

interface LtLibrary {
  gauges: GaugeFile[];
  dashboards: LtDashEntry[];
  gauges_dir: string;
  dashboards_dir: string;
}

interface DashboardViewProps {
  isConnected?: boolean;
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

export default function DashboardView({ isConnected = false }: DashboardViewProps) {
  const [library, setLibrary] = useState<LtLibrary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedPath, setSelectedPath] = useState('');
  const [pageIndex, setPageIndex] = useState(0);
  const [designerMode, setDesignerMode] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [selectedRef, setSelectedRef] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);

  // Load the library once (the backend creates defaults on first run).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const lib = await invoke<LtLibrary>('lt_library');
        if (cancelled) return;
        setLibrary(lib);

        let path = '';
        try {
          const settings = await invoke<{ selected_dashboard?: string }>('get_settings');
          const saved = settings.selected_dashboard;
          if (saved) {
            const match = lib.dashboards.find((d) => d.name === saved || d.path.endsWith(saved));
            if (match) path = match.path;
          }
        } catch {
          // Settings unavailable — fall through to the first dashboard.
        }
        if (!path) path = lib.dashboards[0]?.path ?? '';
        setSelectedPath(path);
      } catch (e) {
        if (!cancelled) setError(String(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Persist the selected dashboard name.
  useEffect(() => {
    if (!selectedPath || !library) return;
    const name = library.dashboards.find((d) => d.path === selectedPath)?.name;
    if (name) void invoke('update_setting', { key: 'selected_dashboard', value: name }).catch(() => {});
  }, [selectedPath, library]);

  const entry = library?.dashboards.find((d) => d.path === selectedPath) ?? null;
  const dash = entry?.dash ?? null;
  const safePageIndex = dash ? Math.min(pageIndex, Math.max(0, dash.pages.length - 1)) : 0;
  const page: Page | null = dash?.pages[safePageIndex] ?? null;

  const gaugesById = useMemo(
    () => new Map((library?.gauges ?? []).map((g) => [g.id, g])),
    [library],
  );

  const updateDash = useCallback(
    (next: DashFile) => {
      if (!library || !entry) return;
      setLibrary({
        ...library,
        dashboards: library.dashboards.map((d) =>
          d.path === entry.path ? { ...d, dash: next } : d,
        ),
      });
      setDirty(true);
    },
    [library, entry],
  );

  const save = useCallback(async () => {
    if (!entry) return;
    try {
      await invoke('ltdash_write', { path: entry.path, dash: entry.dash });
      setDirty(false);
    } catch (e) {
      setError(String(e));
    }
  }, [entry]);

  // --- minimal designer: drag to move --------------------------------------

  const onGaugePointerDown = useCallback(
    (e: React.PointerEvent, index: number) => {
      if (!designerMode || !page) return;
      e.preventDefault();
      e.stopPropagation();
      const item = page.items[index];
      if (!item) return;
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect || rect.width === 0 || rect.height === 0) return;
      setSelectedRef(item.gauge_ref);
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
      const items = page.items.map((it, i) =>
        i === drag.index ? { ...it, layout: { ...it.layout, x, y } } : it,
      );
      updateDash({
        ...dash,
        pages: dash.pages.map((p, i) => (i === safePageIndex ? { ...p, items } : p)),
      });
    },
    [dash, page, safePageIndex, updateDash],
  );

  const endDrag = useCallback(() => {
    dragRef.current = null;
  }, []);

  // Delete the selected instance in designer mode.
  useEffect(() => {
    if (!designerMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Delete' && e.key !== 'Backspace') return;
      if (!selectedRef || !dash || !page) return;
      const target = page.items.find((it) => it.gauge_ref === selectedRef);
      if (!target) return;
      e.preventDefault();
      updateDash({
        ...dash,
        pages: dash.pages.map((p, i) =>
          i === safePageIndex
            ? { ...p, items: p.items.filter((it) => it !== target) }
            : p,
        ),
      });
      setSelectedRef(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [designerMode, selectedRef, dash, page, safePageIndex, updateDash]);

  // Ctrl+S saves while the dashboard tab is focused.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void save();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [save]);

  if (error) {
    return (
      <div className="dashboard-view dashboard-error">
        <h3>Dashboard unavailable</h3>
        <p>{error}</p>
      </div>
    );
  }

  if (!library || !dash) {
    return <div className="dashboard-view dashboard-loading">Loading dashboard…</div>;
  }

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
            setSelectedRef(null);
            setDirty(false);
          }}
        >
          {library.dashboards.map((d) => (
            <option key={d.path} value={d.path}>
              {d.name}
            </option>
          ))}
        </select>
        <div className="dashboard-toolbar-spacer" />
        {dirty && <span className="dashboard-dirty" title="Unsaved changes">●</span>}
        <button
          type="button"
          className={designerMode ? 'dashboard-btn active' : 'dashboard-btn'}
          onClick={() => {
            setDesignerMode((v) => !v);
            setSelectedRef(null);
          }}
        >
          {designerMode ? 'Exit design' : 'Design'}
        </button>
        <button type="button" className="dashboard-btn" onClick={() => void save()} disabled={!dirty}>
          Save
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

      <div
        ref={containerRef}
        className={designerMode ? 'dashboard-canvas designer' : 'dashboard-canvas'}
        style={{ background: page?.background?.color ?? '#0b0e13' }}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerLeave={endDrag}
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
                designerMode && selectedRef === item.gauge_ref
                  ? 'dashboard-gauge selected'
                  : 'dashboard-gauge'
              }
              style={rectStyle(item.layout)}
              onPointerDown={(e) => onGaugePointerDown(e, i)}
            >
              <GaugeCanvas
                gauge={gauge}
                instance={item as GaugeInstance}
                dashboardDefaults={dash.defaults ?? null}
                isConnected={isConnected}
              />
            </div>
          );
        })}
        {page && page.items.length === 0 && (
          <div className="dashboard-empty">This page has no gauges yet.</div>
        )}
      </div>
    </div>
  );
}
