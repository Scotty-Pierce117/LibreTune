/**
 * Gauge Studio — full-window editing surface for one gauge.
 *
 * Big live preview driven by the engine's test signals (so the real
 * motion, zones and thresholds are exercised), the tabbed inspector, and
 * quick signal buttons. Opened from the dashboard designer; closing
 * returns to the dashboard with edits preserved in memory.
 */

import { useCallback, useMemo, useState } from 'react';
import {
  TEST_SIGNAL_LABELS,
  createTestSignal,
  type DashDefaults,
  type GaugeFile,
  type GaugeInstance,
  type LayerDefaults,
  type TestSignalKind,
} from '@libretune/gauge-core';
import GaugeCanvas from './GaugeCanvas';
import Inspector from './inspector/Inspector';

interface GaugeStudioProps {
  gauge: GaugeFile;
  dashboardDefaults?: DashDefaults | null;
  appDefaults?: LayerDefaults | null;
  onChange: (next: GaugeFile) => void;
  onClose: () => void;
}

export default function GaugeStudio({
  gauge,
  dashboardDefaults = null,
  appDefaults = null,
  onChange,
  onClose,
}: GaugeStudioProps) {
  const [signal, setSignal] = useState<TestSignalKind>('step');

  const signalFn = useMemo(
    () => createTestSignal(signal, gauge.data.range.min, gauge.data.range.max, { periodMs: 2200 }),
    [signal, gauge.data.range.min, gauge.data.range.max],
  );
  const valueProvider = useCallback(() => signalFn(performance.now()), [signalFn]);

  const previewInstance = useMemo<GaugeInstance>(
    () => ({
      gauge_ref: gauge.id,
      layout: { x: 0, y: 0, w: 1, h: 1 },
      anchor: null,
      z: 0,
    }),
    [gauge.id],
  );

  return (
    <div className="studio-overlay" role="dialog" aria-modal="true" aria-label="Gauge Studio">
      <div className="studio-panel">
        <header className="studio-header">
          <h3>
            Gauge Studio <span className="studio-gauge-name">{gauge.name}</span>
          </h3>
          <div className="studio-header-actions">
            <span className="studio-hint">Edits stay in memory until you save the dashboard.</span>
            <button type="button" className="dashboard-btn" onClick={onClose}>
              Close
            </button>
          </div>
        </header>

        <div className="studio-body">
          <div className="studio-preview">
            <div className="studio-preview-canvas">
              <GaugeCanvas
                gauge={gauge}
                instance={previewInstance}
                dashboardDefaults={dashboardDefaults}
                appDefaults={appDefaults}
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
          </div>

          <div className="studio-inspector">
            <Inspector gauge={gauge} onChange={onChange} showLayout={false} />
          </div>
        </div>
      </div>
    </div>
  );
}
