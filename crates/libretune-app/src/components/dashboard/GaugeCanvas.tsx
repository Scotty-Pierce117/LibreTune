/**
 * `GaugeCanvas` — React wrapper around the engine's `GaugeHost`.
 *
 * Owns only what is genuinely React's job: the canvas element, the
 * ResizeObserver, and the frame loop (capped by the user's refresh-rate
 * setting and idling to 10 Hz when motion settles). Pixels, motion, peak
 * tracking and the static-layer cache all live in `GaugeHost`.
 *
 * Channel data is read imperatively from the Zustand store through the
 * `ChannelSource` seam — no React re-render per sample, matching the
 * pre-overhaul performance model.
 */

import { useEffect, useRef } from 'react';
import {
  GaugeHost,
  type ChannelSource,
  type DashDefaults,
  type GaugeFile,
  type GaugeInstance,
  type LayerDefaults,
} from '@libretune/gauge-core';
import { useRealtimeStore } from '../../stores/realtimeStore';
import { getRefreshHz } from '../gauges/renderSettings';

/** Store-backed channel source (case-insensitive lookup). */
const storeChannelSource: ChannelSource = {
  getValue: (channel) => {
    const channels = useRealtimeStore.getState().channels;
    if (channels[channel] !== undefined) return channels[channel];
    const lower = channel.toLowerCase();
    for (const key of Object.keys(channels)) {
      if (key.toLowerCase() === lower) return channels[key];
    }
    return undefined;
  },
};

interface GaugeCanvasProps {
  gauge: GaugeFile;
  instance: GaugeInstance;
  dashboardDefaults?: DashDefaults | null;
  appDefaults?: LayerDefaults | null;
  isConnected?: boolean;
  /** Overrides the channel (designer preview / Studio test signals). */
  valueProvider?: (() => number | undefined) | null;
}

export default function GaugeCanvas({
  gauge,
  instance,
  dashboardDefaults = null,
  appDefaults = null,
  valueProvider = null,
}: GaugeCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const host = new GaugeHost({
      canvas,
      gauge,
      instance,
      dashboardDefaults,
      appDefaults,
      channelSource: storeChannelSource,
      valueProvider,
    });

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      host.resize(rect.width, rect.height, window.devicePixelRatio || 1);
      kick();
    };

    let raf: number | null = null;
    let idle: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;
    let lastDraw = 0;

    const draw = (now: number) => {
      raf = null;
      if (disposed) return;
      // Per-gauge refresh override, else the app-wide cap (10–30 Hz).
      const hz = host.refreshHz ?? getRefreshHz();
      const interval = 1000 / Math.max(1, hz);
      if (now - lastDraw < interval - 1) {
        raf = requestAnimationFrame(draw);
        return;
      }
      lastDraw = now;
      const animating = host.render(now);
      if (animating) {
        raf = requestAnimationFrame(draw);
      } else {
        // Settled: idle, then check again for new channel data.
        idle = setTimeout(kick, 100);
      }
    };

    function kick() {
      if (disposed || raf !== null) return;
      if (idle) {
        clearTimeout(idle);
        idle = null;
      }
      raf = requestAnimationFrame(draw);
    }

    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();

    return () => {
      disposed = true;
      observer.disconnect();
      host.dispose();
      if (raf !== null) cancelAnimationFrame(raf);
      if (idle) clearTimeout(idle);
    };
  }, [gauge, instance, dashboardDefaults, appDefaults, valueProvider]);

  return <canvas ref={canvasRef} className="gauge-canvas" />;
}
