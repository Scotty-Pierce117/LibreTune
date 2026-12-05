import { invoke } from "@tauri-apps/api/core";
import type { Tab } from "../components/tuner-ui";
import type { SimpleGaugeInfo } from "../components/curves/CurveEditor";
import type { DialogDefinition as RendererDialogDef } from "../components/dialogs/DialogRenderer";
import type { PinConfig } from "../components/hardware/PortEditor";
import {
  type BackendTableData,
  type BackendCurveData,
  type IniCapabilities,
  type TabContent,
  toTunerTableData,
  toCurveData,
} from "../types/app";
import { stripMenuMnemonic } from "../utils/menuMnemonic";
import { releaseTab } from "./tabOwnership";

export interface OpenTargetDeps {
  tabs: Tab[];
  tabContents: Record<string, TabContent>;
  iniCapabilities: IniCapabilities | null;
  setTabs: (tabs: Tab[]) => void;
  setTabContents: (contents: Record<string, TabContent>) => void;
  setActiveTabId: (id: string) => void;
  setPortEditorAssignments: React.Dispatch<React.SetStateAction<Record<string, PinConfig[]>>>;
  showToast: (msg: string, kind?: "info" | "success" | "error" | "warning") => void;
}

export async function openTargetImpl(
  deps: OpenTargetDeps,
  name: string,
  rawTitle?: string,
  highlightTerm?: string,
  pin = false,
): Promise<void> {
  // Tab titles come straight from INI menu labels, which carry access-key
  // markers ("&Setup", "T&ools"). A tab has no underline, so strip them or the
  // '&' shows up literally in the tab bar.
  const title = rawTitle === undefined ? undefined : stripMenuMnemonic(rawTitle);
  const {
    tabs, tabContents, iniCapabilities, setTabs, setTabContents, setActiveTabId,
    setPortEditorAssignments, showToast,
  } = deps;

  console.log("[openTarget] Opening:", name, "title:", title, "highlightTerm:", highlightTerm);

  // Check if already open
  const existingTab = tabs.find((t) => t.id === name);
  if (existingTab) {
    // Re-opening a preview tab from a double click pins it, the way double
    // clicking a file in the VS Code explorer opens it permanently.
    if (pin && existingTab.preview) {
      setTabs(tabs.map((t) => (t.id === name ? { ...t, preview: false } : t)));
    }
    setActiveTabId(name);
    return;
  }

  // VS Code-style preview tabs: a single click opens the tab in preview
  // (italic title) and the next single click *replaces* it rather than piling
  // up tabs. Double clicking the tab, double clicking the explorer item, or
  // editing its contents pins it.
  const previewIds = tabs.filter((t) => t.preview).map((t) => t.id);
  const baseTabs = tabs.filter((t) => !t.preview);
  const baseContents = { ...tabContents };
  for (const id of previewIds) {
    delete baseContents[id];
    // The preview tab is gone from this window, so it must stop owning the id -
    // otherwise a pop-out could never show it again.
    void releaseTab(id);
  }

  const openTab = (tab: Tab, content: TabContent) => {
    setTabs([...baseTabs, { ...tab, preview: !pin }]);
    setTabContents({ ...baseContents, [tab.id]: content });
    setActiveTabId(tab.id);
  };

  // Special built-in views
  if (name === "autotune") {
    openTab(
      { id: "autotune", title: "AutoTune", icon: "autotune" },
      { type: "autotune", data: "" },
    );
    return;
  }

  if (name === "datalog") {
    if (!iniCapabilities?.has_datalog_entries && !iniCapabilities?.has_output_channels) {
      showToast("Data Logging is not available for this ECU definition.", "warning");
      return;
    }
    openTab(
      { id: "datalog", title: "Data Logging", icon: "datalog" },
      { type: "datalog" },
    );
    return;
  }

  if (name === "console") {
    if (!iniCapabilities?.supports_console) {
      showToast("ECU Console is not available for this ECU definition.", "warning");
      return;
    }
    openTab(
      { id: "console", title: title || "ECU Console", icon: "terminal" },
      { type: "console" },
    );
    return;
  }

  if (name === "lua-console") {
    if (!iniCapabilities?.supports_console) {
      showToast("Lua Console is not available for this ECU definition.", "warning");
      return;
    }
    if (!iniCapabilities?.lua_script_constant) {
      showToast("This ECU definition has no luaScript constant.", "warning");
      return;
    }
    openTab(
      { id: "lua-console", title: title || "ECU Lua Editor", icon: "terminal" },
      { type: "lua-console" },
    );
    return;
  }

  if (name === "tooth-logger") {
    openTab(
      { id: "tooth-logger", title: title || "Tooth Logger", icon: "scope" },
      { type: "tooth-logger" },
    );
    return;
  }

  if (name === "composite-logger") {
    openTab(
      { id: "composite-logger", title: title || "Composite Logger", icon: "scope" },
      { type: "composite-logger" },
    );
    return;
  }

  if (name === "trigger-scope") {
    openTab(
      { id: "trigger-scope", title: title || "Trigger Oscilloscope", icon: "scope" },
      { type: "trigger-scope" },
    );
    return;
  }

  if (name === "diagnostics") {
    openTab(
      {
        id: "diagnostics",
        title: title || "Diagnostics & High Speed Loggers",
        icon: "scope",
      },
      { type: "diagnostics" },
    );
    return;
  }

  if (name === "datalog-viewer") {
    openTab(
      { id: "datalog-viewer", title: title || "Datalog Viewer", icon: "autotune" },
      { type: "datalog-viewer" },
    );
    return;
  }

  if (name === "och-status") {
    openTab(
      { id: "och-status", title: title || "Output Channel Status", icon: "dashboard" },
      { type: "och-status" },
    );
    return;
  }

  // Try table first
  let tableErr: unknown = null;
  try {
    const data = await invoke<BackendTableData>("get_table_data", { tableName: name });
    const tableData = toTunerTableData(data);

    const displayTitle = title && title !== name ? `${title} (${name})` : data.title || name;
    openTab(
      { id: name, title: displayTitle, icon: "table" },
      { type: "table", data: tableData },
    );
    return;
  } catch (err) {
    tableErr = err;
  }

  // Try curve second
  let curveErr: unknown = null;
  try {
    const data = await invoke<BackendCurveData>("get_curve_data", { curveName: name });
    const curveData = toCurveData(data);

    let gaugeInfo: SimpleGaugeInfo | null = null;
    if (data.gauge) {
      try {
        gaugeInfo = await invoke<SimpleGaugeInfo>("get_gauge_config", { gaugeName: data.gauge });
      } catch (gaugeErr) {
        console.warn(`[openTarget] Failed to load gauge '${data.gauge}':`, gaugeErr);
      }
    }

    const displayTitle = title && title !== name ? `${title} (${name})` : data.title || name;
    openTab(
      { id: name, title: displayTitle, icon: "curve" },
      { type: "curve", data: curveData, gauge: gaugeInfo },
    );
    return;
  } catch (err) {
    curveErr = err;
  }

  // Try dialog third
  let dialogErr: unknown = null;
  try {
    const def = await invoke<RendererDialogDef>("get_dialog_definition", { name });

    const displayTitle = title && title !== name ? `${title} (${name})` : def.title || name;
    openTab(
      { id: name, title: displayTitle, icon: "dialog" },
      { type: "dialog", data: def, highlightTerm },
    );
    return;
  } catch (err) {
    dialogErr = err;
  }

  // Try portEditor fourth
  try {
    const portEditor = await invoke<{ name: string; label: string; enable_condition?: string }>(
      "get_port_editor",
      { name },
    );

    try {
      const assignments = await invoke<PinConfig[]>("get_port_editor_assignments", { name: portEditor.name });
      setPortEditorAssignments(prev => ({ ...prev, [portEditor.name]: assignments }));
    } catch (assignErr) {
      console.warn("[openTarget] Failed to load port editor assignments:", assignErr);
      showToast("Failed to load saved port assignments", "warning");
    }

    const displayTitle = title && title !== name ? `${title} (${name})` : portEditor.label || name;
    openTab(
      { id: name, title: displayTitle, icon: "dialog" },
      { type: "portEditor", data: portEditor },
    );
    return;
  } catch (portErr) {
    const tableErrStr = tableErr instanceof Error ? tableErr.message : String(tableErr);
    const curveErrStr = curveErr instanceof Error ? curveErr.message : String(curveErr);
    const dialogErrStr = dialogErr instanceof Error ? dialogErr.message : String(dialogErr);
    console.error(
      "[openTarget] Failed to open target:", name,
      "table error:", tableErr,
      "curve error:", curveErr,
      "dialog error:", dialogErr,
      "portEditor error:", portErr,
    );

    const detail =
      !curveErrStr.includes("not found") && !curveErrStr.includes("Definition not loaded")
        ? curveErrStr
        : !dialogErrStr.includes("not found") && !dialogErrStr.includes("Definition not loaded")
          ? dialogErrStr
          : tableErrStr;

    if (tableErrStr.includes("Definition not loaded")) {
      showToast(`Please wait - INI definition is still loading...`, "warning");
    } else {
      showToast(`Could not open "${title || name}" - ${detail}`, "warning");
    }
  }
}
