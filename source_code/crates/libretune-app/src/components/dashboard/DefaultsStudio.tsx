/**
 * Defaults Studio — edit the app-level cascade layer.
 *
 * These style/motion partials sit *above* the built-in family defaults and
 * *below* dashboard and gauge files: changing them retunes every gauge
 * that didn't override that token, without touching any dashboard.
 *
 * Persisted as a JSON blob in app settings (`gauge_defaults`).
 */

import { useCallback, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  TEST_SIGNAL_LABELS,
  createTestSignal,
  type GaugeFile,
  type GaugeInstance,
  type LayerDefaults,
  type TestSignalKind,
} from '@libretune/gauge-core';
import GaugeCanvas from './GaugeCanvas';
import Inspector from './inspector/Inspector';

interface DefaultsStudioProps {
  initial: LayerDefaults;
  onSaved: (defaults: LayerDefaults) => void;
  onClose: () => void;
}

const PREVIEW_RENDERERS = [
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
];

export default function DefaultsStudio({ initial, onSaved, onClose }: DefaultsStudioProps) {
  const [style, setStyle] = useState(initial.style ?? {});
  const [motion, setMotion] = useState(initial.motion ?? {});
  const [previewRenderer, setPreviewRenderer] = useState('analog-dial');
  const [signal, setSignal] = useState<TestSignalKind>('step');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const previewGauge = useMemo<GaugeFile>(
    () => ({
      schema_version: 2,
      id: '01J8DASHPRVW000000000000',
      name: 'Defaults preview',
      data: {
        channel: 'rpm',
        fallbacks: [],
        units: 'rpm',
        range: { min: 0, max: 8000 },
        warn: 6500,
        crit: 7400,
        low_warn: null,
        low_crit: null,
        digits: 0,
        peak_hold: null,
        enabled_condition: null,
      },
      // Empty own style/motion so the preview shows only the defaults layer.
      renderer: { id: previewRenderer },
    }),
    [previewRenderer],
  );

  const previewInstance = useMemo<GaugeInstance>(
    () => ({ gauge_ref: previewGauge.id, layout: { x: 0, y: 0, w: 1, h: 1 }, anchor: null, z: 0 }),
    [previewGauge.id],
  );

  const signalFn = useMemo(
    () => createTestSignal(signal, 0, 8000, { periodMs: 2200 }),
    [signal],
  );
  const valueProvider = useCallback(() => signalFn(performance.now()), [signalFn]);

  const carrier = useMemo<GaugeFile>(
    () => ({ ...previewGauge, style, motion }),
    [previewGauge, style, motion],
  );

  const save = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const bundle: LayerDefaults = { style, motion };
      await invoke('update_setting', {
        key: 'gauge_defaults',
        value: JSON.stringify(bundle),
      });
      onSaved(bundle);
      onClose();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }, [style, motion, onSaved, onClose]);

  return (
    <div className="studio-overlay" role="dialog" aria-modal="true" aria-label="Gauge defaults">
      <div className="studio-panel">
        <header className="studio-header">
          <h3>
            Gauge defaults <span className="studio-gauge-name">app-wide cascade layer</span>
          </h3>
          <div className="studio-header-actions">
            <select
              className="dashboard-select"
              value={previewRenderer}
              onChange={(e) => setPreviewRenderer(e.target.value)}
              title="Preview renderer"
            >
              {PREVIEW_RENDERERS.map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </select>
            <button type="button" className="dashboard-btn" onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="dashboard-btn active"
              onClick={() => void save()}
              disabled={busy}
            >
              {busy ? 'Saving…' : 'Save defaults'}
            </button>
          </div>
        </header>

        {error && <div className="remap-error">{error}</div>}

        <div className="studio-body">
          <div className="studio-preview">
            <div className="studio-preview-canvas">
              <GaugeCanvas
                gauge={previewGauge}
                instance={previewInstance}
                appDefaults={{ style, motion }}
                valueProvider={valueProvider}
              />
            </div>
            <div className="studio-signals">
              {TEST_SIGNAL_LABELS.map(({ kind, label }) => (
                <button
                  key={kind}
                  type="button"
                  className={signal === kind ? 'insp-preset active' : 'insp-preset'}
                  onClick={() => setSignal(kind)}
                >
                  {label}
                </button>
              ))}
            </div>
            <p className="insp-hint">
              Gauges and dashboards that set a value always win; these defaults
              fill the rest. The preview gauge has no style of its own, so it
              shows exactly this layer.
            </p>
          </div>

          <div className="studio-inspector">
            <Inspector
              mode="override"
              gauge={carrier}
              onChange={(next) => {
                setStyle(next.style ?? {});
                setMotion(next.motion ?? {});
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
