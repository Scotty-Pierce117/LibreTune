/**
 * Diagnostics & High Speed Loggers.
 *
 * One surface for the firmware-native MS3 loggers and the existing
 * INI/definition-driven views. The native tab is only shown when the loaded
 * definition exposes the MS3 table set; otherwise the hub shows the existing
 * tooth / trigger-scope / composite views.
 */

import React, { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { NativeLoggerView } from "./NativeLoggerView";
import { ToothLoggerView } from "./ToothLoggerView";
import { CompositeLoggerView } from "./CompositeLoggerView";
import { TriggerScopeView } from "./TriggerScopeView";
import "./DiagnosticsView.css";

interface NativeLoggerInfo {
  name: string;
  label: string;
  table: number;
  kind: string;
  verified: boolean;
}

type DiagnosticsTab = "native" | "tooth" | "trigger" | "composite";

export const DiagnosticsView: React.FC = () => {
  const [tab, setTab] = useState<DiagnosticsTab>("tooth");
  const [hasNative, setHasNative] = useState(false);

  useEffect(() => {
    let cancelled = false;
    invoke<NativeLoggerInfo[]>("list_native_ms3_loggers")
      .then((loggers) => {
        if (cancelled) return;
        if (loggers.length > 0) {
          setHasNative(true);
          setTab("native");
        }
      })
      .catch(() => {
        if (!cancelled) setHasNative(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const tabs: Array<{ id: DiagnosticsTab; label: string }> = hasNative
    ? [
        { id: "native", label: "MS3 Native" },
        { id: "trigger", label: "Trigger Scope" },
      ]
    : [
        { id: "tooth", label: "Tooth" },
        { id: "trigger", label: "Trigger Scope" },
        { id: "composite", label: "Composite" },
      ];

  return (
    <div className="diagnostics-view">
      <div className="diagnostics-header">
        <h1>Diagnostics &amp; High Speed Loggers</h1>
        <div className="diagnostics-tabs" role="tablist" aria-label="Diagnostic loggers">
          {tabs.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              className={`diagnostics-tab ${tab === item.id ? "active" : ""}`}
              onClick={() => setTab(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      <div className="diagnostics-body" role="tabpanel">
        {tab === "native" && <NativeLoggerView />}
        {tab === "tooth" && <ToothLoggerView />}
        {tab === "trigger" && <TriggerScopeView />}
        {tab === "composite" && <CompositeLoggerView />}
      </div>
    </div>
  );
};

export default DiagnosticsView;
