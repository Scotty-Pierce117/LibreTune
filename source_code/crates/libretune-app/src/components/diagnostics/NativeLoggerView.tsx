/**
 * MS3-native Diagnostics view.
 *
 * Lists the firmware-native loggers (tables 0xF0-0xF3) and captures them
 * through `start_native_ms3_capture`. The layouts come from the fixtures in
 * issue #48; Sync-error is shown as unverified because its only capture is a
 * no-event, all-zero payload.
 */

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Download, Play, Square } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useToast } from "../../contexts/ToastContext";
import type { CurrentProject } from "../../types/app";
import "./NativeLoggerView.css";

interface NativeLoggerInfo {
  name: string;
  label: string;
  table: number;
  kind: string;
  verified: boolean;
}

interface LoggerRecord {
  index: number;
  fields: Record<string, number>;
}

interface CaptureStatus {
  logger: string;
  records: number;
  reads: number;
  emptyReads: number;
  running: boolean;
  note: string | null;
}

interface NativeEntry {
  index: number;
  time_us: number;
  sync: boolean;
  trigger: boolean;
  priLevel: boolean;
  secLevel: boolean;
  boundary: boolean;
}

const MAX_POINTS = 20_000;

function toEntry(record: LoggerRecord): NativeEntry {
  const time = record.fields.toothTime ?? record.fields.triggerTime ?? 0;
  return {
    index: record.index,
    time_us: Math.max(0, Math.round(time)),
    sync: (record.fields.sync ?? 0) !== 0,
    trigger: (record.fields.trigger ?? 0) !== 0,
    priLevel: (record.fields.priLevel ?? 0) !== 0,
    secLevel: (record.fields.secLevel ?? 0) !== 0,
    boundary: (record.fields.boundary ?? 0) !== 0,
  };
}

function buildCsv(rows: NativeEntry[]): string {
  const lines = ["Index,Time (us),Sync,Trigger,PriLevel,SecLevel,Boundary"];
  for (const row of rows) {
    lines.push(
      [
        row.index,
        row.time_us,
        row.sync ? 1 : 0,
        row.trigger ? 1 : 0,
        row.priLevel ? 1 : 0,
        row.secLevel ? 1 : 0,
        row.boundary ? 1 : 0,
      ].join(","),
    );
  }
  return lines.join("\n");
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

export const NativeLoggerView: React.FC = () => {
  const [loggers, setLoggers] = useState<NativeLoggerInfo[]>([]);
  const [selectedName, setSelectedName] = useState<string>("");
  const [entries, setEntries] = useState<NativeEntry[]>([]);
  const [isCapturing, setIsCapturing] = useState(false);
  const [captureSeconds, setCaptureSeconds] = useState(10);
  const [teethPerRev, setTeethPerRev] = useState(34);
  const [error, setError] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const entriesRef = useRef<NativeEntry[]>([]);
  const capturingRef = useRef(false);
  const { showToast } = useToast();

  const selected = loggers.find((logger) => logger.name === selectedName) ?? null;

  useEffect(() => {
    let cancelled = false;
    invoke<NativeLoggerInfo[]>("list_native_ms3_loggers")
      .then((available) => {
        if (cancelled) return;
        setLoggers(available);
        const firstVerified = available.find((logger) => logger.verified) ?? available[0];
        setSelectedName(firstVerified?.name ?? "");
      })
      .catch((err) => {
        if (!cancelled) setError(String(err));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    // Leaving the tab must not leave a native capture running in the
    // background, but only stop it if this view is the one that started it.
    return () => {
      if (capturingRef.current) {
        void invoke("stop_native_ms3_capture").catch(() => undefined);
      }
    };
  }, []);

  useEffect(() => {
    let unlisten: (() => void) | null = null;
    const setup = async () => {
      unlisten = await listen<LoggerRecord[]>("tooth-log-records", (event) => {
        const mapped = event.payload.map(toEntry);
        setEntries((previous) => {
          const next = previous.concat(mapped);
          const capped = next.length > MAX_POINTS ? next.slice(-MAX_POINTS) : next;
          entriesRef.current = capped;
          return capped;
        });
      });
    };
    setup();
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || entries.length === 0) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const width = canvas.width;
    const height = canvas.height;
    const padding = 40;
    ctx.fillStyle = "#1a1a2e";
    ctx.fillRect(0, 0, width, height);

    const isComposite = selected?.kind === "composite";
    const plotBottom = isComposite ? Math.round(height * 0.55) : height - padding;
    const plotHeight = plotBottom - padding;
    const times = entries.map((entry) => entry.time_us);
    const maxTime = Math.max(...times, 1);

    // Time bars.
    const barWidth = Math.max(1, (width - padding * 2) / entries.length - 1);
    entries.forEach((entry, index) => {
      const x = padding + (width - padding * 2) * (index / entries.length);
      const barHeight = (entry.time_us / maxTime) * plotHeight;
      ctx.fillStyle = entry.boundary ? "#fbbf24" : "#4ade80";
      ctx.fillRect(x, plotBottom - barHeight, barWidth, barHeight);
    });

    // Axes and labels.
    ctx.strokeStyle = "#888";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(padding, padding);
    ctx.lineTo(padding, plotBottom);
    ctx.lineTo(width - padding, plotBottom);
    ctx.stroke();

    ctx.fillStyle = "#aaa";
    ctx.font = "12px monospace";
    ctx.textAlign = "right";
    ctx.fillText(`${maxTime.toFixed(0)} us`, padding - 5, padding + 4);
    ctx.fillText("0 us", padding - 5, plotBottom);

    ctx.textAlign = "center";
    ctx.fillStyle = "#fff";
    ctx.font = "14px sans-serif";
    ctx.fillText(
      isComposite ? "Native composite events (us)" : "Native intervals (us)",
      width / 2,
      20,
    );

    if (!isComposite) return;

    // Flag lanes below the time bars.
    const lanes: Array<{
      key: "sync" | "trigger" | "secLevel" | "priLevel";
      label: string;
      color: string;
    }> = [
      { key: "sync", label: "Sync", color: "#4ec9b0" },
      { key: "trigger", label: "Trigger", color: "#d7ba7d" },
      { key: "secLevel", label: "SecLevel", color: "#569cd6" },
      { key: "priLevel", label: "PriLevel", color: "#c586c0" },
    ];
    const laneHeight = (height - plotBottom - 8) / lanes.length;
    lanes.forEach((lane, laneIndex) => {
      const top = plotBottom + laneIndex * laneHeight;
      ctx.fillStyle = "#888";
      ctx.textAlign = "left";
      ctx.font = "11px monospace";
      ctx.fillText(lane.label, 8, top + laneHeight - 4);
      entries.forEach((entry, index) => {
        if (!entry[lane.key]) return;
        const x = padding + (width - padding * 2) * (index / entries.length);
        ctx.fillStyle = lane.color;
        ctx.fillRect(x, top + 2, Math.max(1, barWidth), Math.max(2, laneHeight - 6));
      });
    });
  }, [entries, selected]);

  const handleCapture = useCallback(async () => {
    if (!selected) return;
    if (!selected.verified) {
      setError(
        `${selected.label} is unverified: the only capture is a no-event, all-zero payload. A sync-loss fixture is required.`,
      );
      return;
    }

    setIsCapturing(true);
    capturingRef.current = true;
    setError(null);
    setEntries([]);
    entriesRef.current = [];

    try {
      const status = await invoke<CaptureStatus>("start_native_ms3_capture", {
        loggerName: selected.name,
        maxSeconds: captureSeconds,
      });
      if (status.note) setError(status.note);
      if (status.records === 0) {
        setError(status.note ?? "No records captured. The engine must be turning.");
      }

      const rows = entriesRef.current;
      if (rows.length > 0) {
        try {
          const project = await invoke<CurrentProject | null>("get_current_project");
          if (project) {
            const now = new Date();
            const p2 = (value: number) => String(value).padStart(2, "0");
            const stamp = `${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}_${p2(now.getHours())}.${p2(now.getMinutes())}.${p2(now.getSeconds())}`;
            const path = `${project.path}/datalogs/ms3_${selected.name}_${stamp}.csv`;
            await invoke("write_text_file", { path, contents: buildCsv(rows) });
            showToast(`Saved ${rows.length} records to ${path}`, "success");
          }
        } catch (saveErr) {
          showToast(`Auto-save failed: ${saveErr}`, "error");
        }
      }
    } catch (err) {
      setError(String(err));
    } finally {
      capturingRef.current = false;
      setIsCapturing(false);
    }
  }, [captureSeconds, selected, showToast]);

  const handleStop = useCallback(async () => {
    try {
      await invoke("stop_native_ms3_capture");
    } catch (err) {
      console.error("Failed to stop native capture:", err);
    }
    setIsCapturing(false);
  }, []);

  const handleExport = useCallback(() => {
    if (entries.length === 0) return;
    const blob = new Blob([buildCsv(entries)], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `ms3_${selected?.name ?? "native"}_capture.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  }, [entries, selected]);

  const times = entries.map((entry) => entry.time_us);
  const medianTime = median(times);
  const durationMs = times.reduce((sum, value) => sum + value, 0) / 1000;
  const toothRpm =
    selected?.kind === "tooth" && medianTime > 0
      ? 60_000_000 / (medianTime * teethPerRev)
      : null;

  const handleLoggerChange = (name: string) => {
    setSelectedName(name);
    setEntries([]);
    entriesRef.current = [];
    setError(null);
  };

  return (
    <div className="native-logger-view">
      <div className="native-logger-header">
        <div className="native-logger-title">
          <h2>MS3 Native Loggers</h2>
          <span className="native-logger-badge">0xF0-0xF3</span>
        </div>
        <div className="native-logger-controls">
          {loggers.length > 0 && (
            <select
              className="native-logger-picker"
              aria-label="Native logger"
              value={selectedName}
              onChange={(event) => handleLoggerChange(event.target.value)}
              disabled={isCapturing}
            >
              {loggers.map((logger) => (
                <option key={logger.name} value={logger.name}>
                  {logger.label}
                  {logger.verified ? "" : " (unverified)"}
                </option>
              ))}
            </select>
          )}
          <label className="native-logger-field">
            for
            <input
              type="number"
              min={1}
              max={600}
              value={captureSeconds}
              disabled={isCapturing}
              onChange={(event) =>
                setCaptureSeconds(Math.max(1, parseInt(event.target.value, 10) || 1))
              }
            />
            s
          </label>
          {selected?.kind === "tooth" && (
            <label
              className="native-logger-field"
              title="Crank teeth per revolution, used to derive rpm from the tooth intervals."
            >
              teeth/rev
              <input
                type="number"
                min={1}
                max={360}
                value={teethPerRev}
                onChange={(event) =>
                  setTeethPerRev(Math.max(1, parseInt(event.target.value, 10) || 1))
                }
              />
            </label>
          )}
          <button
            className={`native-logger-capture ${isCapturing ? "capturing" : ""}`}
            onClick={isCapturing ? handleStop : handleCapture}
            disabled={!selected || !selected.verified}
            title={
              selected && !selected.verified
                ? "Sync-error has no verified layout until a sync-loss event is captured"
                : undefined
            }
          >
            {isCapturing ? (
              <>
                <Square size={14} fill="currentColor" /> Stop
              </>
            ) : (
              <>
                <Play size={14} fill="currentColor" /> Capture
              </>
            )}
          </button>
          <button
            className="native-logger-export"
            onClick={handleExport}
            disabled={entries.length === 0}
          >
            <Download size={14} /> Export CSV
          </button>
        </div>
      </div>

      {error && <div className="native-logger-error">{error}</div>}

      {selected && !selected.verified ? (
        <div className="native-logger-warning">
          <h3>{selected.label} is unverified</h3>
          <p>
            Table <code>0x{selected.table.toString(16).toUpperCase()}</code> answered the
            read, but the payload was entirely zero and TunerStudio wrote no CSV. A
            capture containing an actual sync-loss event is still required before this
            logger can be decoded.
          </p>
          <p className="hint">
            No fake layout is offered. The verified native loggers are Tooth, Trigger and
            Composite.
          </p>
        </div>
      ) : (
        <>
          <div className="native-logger-stats">
            <div className="stat">
              <span className="stat-label">Logger:</span>
              <span className="stat-value">{selected?.label ?? "—"}</span>
            </div>
            <div className="stat">
              <span className="stat-label">Table:</span>
              <span className="stat-value">
                {selected ? `0x${selected.table.toString(16).toUpperCase()}` : "—"}
              </span>
            </div>
            <div className="stat">
              <span className="stat-label">Records:</span>
              <span className="stat-value">{entries.length.toLocaleString()}</span>
            </div>
            <div className="stat">
              <span className="stat-label">Median:</span>
              <span className="stat-value">{medianTime.toFixed(0)} us</span>
            </div>
            <div className="stat">
              <span className="stat-label">Duration:</span>
              <span className="stat-value">{durationMs.toFixed(1)} ms</span>
            </div>
            {toothRpm !== null && (
              <div className="stat">
                <span className="stat-label">RPM ({teethPerRev} teeth/rev):</span>
                <span className="stat-value">{toothRpm.toFixed(0)}</span>
              </div>
            )}
            {selected?.kind === "trigger" && medianTime > 0 && (
              <div className="stat">
                <span className="stat-label">Event rate:</span>
                <span className="stat-value">
                  {(1_000_000 / medianTime).toFixed(1)} Hz
                </span>
              </div>
            )}
          </div>

          <div className="native-logger-canvas-container">
            <canvas ref={canvasRef} width={900} height={420} className="native-logger-canvas" />
            {entries.length === 0 && !isCapturing && (
              <div className="native-logger-empty">
                <p>No native capture yet. Click Capture with the engine running.</p>
                <p className="hint">
                  Reads are polled about once per second; the first zero-filled buffer is
                  discarded.
                </p>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};

export default NativeLoggerView;
