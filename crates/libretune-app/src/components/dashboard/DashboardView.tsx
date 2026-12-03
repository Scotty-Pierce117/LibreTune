/**
 * `DashboardView` — the v2 dashboard surface and designer.
 *
 * Loads the whole gauge/dashboard library from the backend (`lt_library`),
 * renders pages of gauge instances, and provides the design workflow:
 * gauge library management, the tabbed inspector, drag-to-move, the
 * per-instance Layout tab, and Gauge Studio for a big live preview.
 *
 * Gauges are shared: editing a gauge file updates every dashboard that
 * references it. Edits stay in memory (dirty indicators) until Save writes
 * the changed `.ltgauge`/`.ltdash` files.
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
import GaugeStudio from './GaugeStudio';
import Inspector from './inspector/Inspector';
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

function slug(name: string): string {
  const out = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return out || 'gauge';
}

function dirSeparator(dir: string): string {
  return dir.includes('\\') ? '\\' : '/';
}

function uniqueGaugePath(dir: string, name: string, existing: readonly string[]): string {
  const sep = dirSeparator(dir);
  const base = slug(name);
  const lower = existing.map((p) => p.toLowerCase());
  let candidate = `${dir}${sep}${base}.ltgauge`;
  let n = 2;
  while (lower.includes(candidate.toLowerCase())) {
    candidate = `${dir}${sep}${base}-${n}.ltgauge`;
    n += 1;
  }
  return candidate;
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
  const [error, setError] = useState<string | null>(null);
  const [selectedPath, setSelectedPath] = useState('');
  const [pageIndex, setPageIndex] = useState(0);
  const [designerMode, setDesignerMode] = useState(false);
  const [selectedGaugeId, setSelectedGaugeId] = useState<string | null>(null);
  const [selectedInstanceIndex, setSelectedInstanceIndex] = useState<number | null>(null);
  const [studioOpen, setStudioOpen] = useState(false);
  const [dirtyGauges, setDirtyGauges] = useState<ReadonlySet<string>>(new Set());
  const [dirtyDashes, setDirtyDashes] = useState<ReadonlySet<string>>(new Set());
  const [newRenderer, setNewRenderer] = useState('analog-dial');
  const [busy, setBusy] = useState(false);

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
  const selectedGauge = selectedGaugeId ? (gaugesById.get(selectedGaugeId) ?? null) : null;
  const selectedInstance =
    selectedInstanceIndex != null && page ? (page.items[selectedInstanceIndex] ?? null) : null;
  const dirty = dirtyGauges.size > 0 || dirtyDashes.size > 0;

  const markGaugeDirty = (id: string) =>
    setDirtyGauges((prev) => new Set(prev).add(id));
  const markDashDirty = (path: string) =>
    setDirtyDashes((prev) => new Set(prev).add(path));

  // --- mutations ----------------------------------------------------------

  const updateDash = useCallback(
    (next: DashFile) => {
      if (!library || !entry) return;
      setLibrary({
        ...library,
        dashboards: library.dashboards.map((d) =>
          d.path === entry.path ? { ...d, dash: next } : d,
        ),
      });
      markDashDirty(entry.path);
    },
    [library, entry],
  );

  const updateGauge = useCallback(
    (id: string, next: GaugeFile) => {
      if (!library) return;
      setLibrary({
        ...library,
        gauges: library.gauges.map((g) => (g.gauge.id === id ? { ...g, gauge: next } : g)),
      });
      markGaugeDirty(id);
    },
    [library],
  );

  const updateInstance = useCallback(
    (index: number, next: GaugeInstance) => {
      if (!dash || !page) return;
      updateDash({
        ...dash,
        pages: dash.pages.map((p, i) =>
          i === safePageIndex
            ? { ...p, items: p.items.map((it, ii) => (ii === index ? next : it)) }
            : p,
        ),
      });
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
      const id = await invoke<string>('lt_new_id');
      const name = `${newRenderer} gauge`;
      const path = uniqueGaugePath(
        library.gauges_dir,
        name,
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
  }, [library, newRenderer]);

  const duplicateGauge = useCallback(async () => {
    if (!library || !selectedGauge) return;
    try {
      const id = await invoke<string>('lt_new_id');
      const name = `${selectedGauge.name} copy`;
      const path = uniqueGaugePath(
        library.gauges_dir,
        name,
        library.gauges.map((g) => g.path),
      );
      const clone = JSON.parse(JSON.stringify(selectedGauge)) as GaugeFile;
      clone.id = id;
      clone.name = name;
      setLibrary({ ...library, gauges: [...library.gauges, { path, gauge: clone }] });
      markGaugeDirty(id);
      setSelectedGaugeId(id);
    } catch (e) {
      setError(String(e));
    }
  }, [library, selectedGauge]);

  const deleteGauge = useCallback(async () => {
    if (!library || !selectedGauge) return;
    const referenced = library.dashboards.some((d) =>
      d.dash.pages.some((p) => p.items.some((it) => it.gauge_ref === selectedGauge.id)),
    );
    if (referenced && !window.confirm(`"${selectedGauge.name}" is used by a dashboard. Delete it anyway?`)) {
      return;
    }
    const gaugeEntry = library.gauges.find((g) => g.gauge.id === selectedGauge.id);
    try {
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
  }, [library, selectedGauge]);

  const addSelectedToPage = useCallback(() => {
    if (!dash || !page || !selectedGauge) return;
    const instance: GaugeInstance = {
      gauge_ref: selectedGauge.id,
      layout: { x: 0.08, y: 0.08, w: 0.26, h: 0.26 },
      anchor: null,
      z: 0,
    };
    updateDash({
      ...dash,
      pages: dash.pages.map((p, i) =>
        i === safePageIndex ? { ...p, items: [...p.items, instance] } : p,
      ),
    });
    setSelectedInstanceIndex(page.items.length);
  }, [dash, page, selectedGauge, safePageIndex, updateDash]);

  // --- designer drag ------------------------------------------------------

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
      updateInstance(drag.index, { ...item, layout: { ...item.layout, x, y } });
    },
    [dash, page, updateInstance],
  );

  const endDrag = useCallback(() => {
    dragRef.current = null;
  }, []);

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

  // Delete key removes the selected placement.
  useEffect(() => {
    if (!designerMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Delete' && e.key !== 'Backspace') return;
      if (selectedInstanceIndex == null) return;
      const target = e.target as HTMLElement | null;
      if (target && /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName)) return;
      e.preventDefault();
      removeSelectedInstance();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [designerMode, selectedInstanceIndex, removeSelectedInstance]);

  // Ctrl+S saves.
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
            setSelectedInstanceIndex(null);
          }}
        >
          {library.dashboards.map((d) => (
            <option key={d.path} value={d.path}>
              {d.name}
            </option>
          ))}
        </select>
        <div className="dashboard-toolbar-spacer" />
        {dirty && (
          <span className="dashboard-dirty" title="Unsaved changes">
            ●
          </span>
        )}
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
                style={rectStyle(item.layout)}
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
                  isConnected={isConnected}
                />
              </div>
            );
          })}
          {page && page.items.length === 0 && (
            <div className="dashboard-empty">This page has no gauges yet.</div>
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
                    className={selectedGaugeId === g.gauge.id ? 'gauge-list-item active' : 'gauge-list-item'}
                    onClick={() => {
                      setSelectedGaugeId(g.gauge.id);
                      setSelectedInstanceIndex(null);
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
                  Open Studio
                </button>
              </div>
              {selectedInstanceIndex != null && (
                <button type="button" className="dashboard-btn danger" onClick={removeSelectedInstance}>
                  Remove from page
                </button>
              )}
            </section>

            {selectedGauge ? (
              <section className="sidebar-section inspector-section">
                <Inspector
                  gauge={selectedGauge}
                  onChange={(next) => updateGauge(selectedGauge.id, next)}
                  instance={selectedInstance}
                  onInstanceChange={(next) => {
                    if (selectedInstanceIndex != null) updateInstance(selectedInstanceIndex, next);
                  }}
                />
              </section>
            ) : (
              <p className="sidebar-hint">Select a gauge to edit it, or a placement on the canvas for its layout.</p>
            )}
          </aside>
        )}
      </div>

      {studioOpen && selectedGauge && (
        <GaugeStudio
          gauge={selectedGauge}
          dashboardDefaults={dash.defaults ?? null}
          onChange={(next) => updateGauge(selectedGauge.id, next)}
          onClose={() => setStudioOpen(false)}
        />
      )}
    </div>
  );
}
