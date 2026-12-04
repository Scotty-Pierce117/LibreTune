import { describe, expect, it, vi } from 'vitest';
import { buildMenuItems, type BuildMenuItemsDeps } from '../buildMenuItems';
import type { BackendMenu } from '../../types/app';

// A minimal stand-in for i18next: labels are stable, readable strings so the
// assertions below don't depend on the real locale files.
const t = ((key: string) => key) as unknown as BuildMenuItemsDeps['t'];

const iniMenus: BackendMenu[] = [
  { name: 'fuelMenu', title: 'Fuel', items: [] },
  { name: 'ignitionMenu', title: 'Ignition', items: [] },
];

function baseDeps(overrides: Partial<BuildMenuItemsDeps> = {}): BuildMenuItemsDeps {
  return {
    t,
    currentProject: {
      name: 'Test',
      path: '/proj',
      signature: 'sig',
      has_tune: true,
      tune_modified: false,
      connection: { port: null, baud_rate: 115200, auto_connect: false },
    },
    tuneModified: false,
    connectionState: 'Disconnected',
    ecuType: 'Speeduino',
    iniCapabilities: null,
    backendMenus: iniMenus,
    theme: 'dark',
    sidebarVisible: true,
    showEcuMenus: true,
    setShowEcuMenus: vi.fn(),
    tabs: [],
    openTarget: vi.fn(),
    handleStdTarget: vi.fn(),
    openHelpTopic: vi.fn(),
    showToast: vi.fn(),
    closeProject: vi.fn(),
    handleCreateRestorePoint: vi.fn(),
    setConnectEcuWizardOpen: vi.fn(),
    setImportProjectOpen: vi.fn(),
    setSaveDialogOpen: vi.fn(),
    onSaveRequest: vi.fn(),
    setLoadDialogOpen: vi.fn(),
    setOnlineIniDialogOpen: vi.fn(),
    setBurnDialogOpen: vi.fn(),
    setFirmwareUpdateDialogOpen: vi.fn(),
    setRestorePointsOpen: vi.fn(),
    setTuneHistoryOpen: vi.fn(),
    setSettingsDialogOpen: vi.fn(),
    setMathChannelsDialogOpen: vi.fn(),
    setAfrDelayTestOpen: vi.fn(),
    setTpsCalibrationOpen: vi.fn(),
    setBaseMapDialogOpen: vi.fn(),
    setTableComparisonOpen: vi.fn(),
    setTuneFileDiffOpen: vi.fn(),
    setDynoOverlayOpen: vi.fn(),
    setPluginPanelOpen: vi.fn(),
    agentPanelVisible: false,
    setAgentPanelVisible: vi.fn(),
    setConnectionDialogOpen: vi.fn(),
    setUserManualOpen: vi.fn(),
    setUserManualSection: vi.fn(),
    setAboutDialogOpen: vi.fn(),
    setSidebarVisible: vi.fn(),
    setTheme: vi.fn(),
    setTabs: vi.fn(),
    setTabContents: vi.fn(),
    setActiveTabId: vi.fn(),
    ...overrides,
  };
}

type Menu = ReturnType<typeof buildMenuItems>[number];

const viewMenuOf = (deps: BuildMenuItemsDeps): Menu => {
  const view = buildMenuItems(deps).find((m) => m.id === 'view');
  if (!view) throw new Error('View menu missing from the generated menu bar');
  return view;
};

const viewItemsOf = (deps: BuildMenuItemsDeps) => viewMenuOf(deps).items ?? [];

const toggleItemOf = (deps: BuildMenuItemsDeps) => {
  const item = viewItemsOf(deps).find((i) => i.id === 'ecu-menus-in-top-bar');
  if (!item) throw new Error('"Show Tune Menus in Top Bar" item missing');
  return item;
};

describe('buildMenuItems — "Show Tune Menus in Top Bar"', () => {
  it('lives in the View menu next to the other layout toggles', () => {
    const item = toggleItemOf(baseDeps());

    expect(item).toBeDefined();
    expect(item.separator).toBeFalsy();
    // Right after "Toggle Sidebar", both being menu-bar chrome toggles.
    const ids = viewItemsOf(baseDeps()).map((i) => i.id);
    expect(ids.indexOf('ecu-menus-in-top-bar')).toBe(ids.indexOf('sidebar') + 1);
  });

  it('shows a checkmark matching the current setting', () => {
    expect(toggleItemOf(baseDeps({ showEcuMenus: true })).checked).toBe(true);
    expect(toggleItemOf(baseDeps({ showEcuMenus: false })).checked).toBe(false);
  });

  it('toggles the setting when clicked', () => {
    const setShowEcuMenus = vi.fn();

    toggleItemOf(baseDeps({ showEcuMenus: true, setShowEcuMenus })).onClick?.();
    expect(setShowEcuMenus).toHaveBeenCalledWith(false);

    setShowEcuMenus.mockClear();
    toggleItemOf(baseDeps({ showEcuMenus: false, setShowEcuMenus })).onClick?.();
    expect(setShowEcuMenus).toHaveBeenCalledWith(true);
  });

  it('is present even with no project loaded (view-only menus)', () => {
    const menus = buildMenuItems(baseDeps({ currentProject: null }));
    const view = menus.find((m) => m.id === 'view');
    expect(view).toBeDefined();
    expect((view?.items ?? []).some((i) => i.id === 'ecu-menus-in-top-bar')).toBe(true);
  });
});

describe('buildMenuItems — ECU menu zone', () => {
  const ids = (deps: BuildMenuItemsDeps) => buildMenuItems(deps).map((m) => m.id);

  it('shows the INI tuning menus in the bar when enabled', () => {
    const topLevel = ids(baseDeps({ showEcuMenus: true }));

    expect(topLevel).toContain('fuelMenu');
    expect(topLevel).toContain('ignitionMenu');
    // Dividers wrap the ECU zone, so no dangling separator before Help.
    expect(topLevel).toEqual(
      expect.arrayContaining(['menubar-sep-ecu', 'fuelMenu', 'ignitionMenu', 'menubar-sep-help', 'help'])
    );
  });

  it('drops the whole ECU zone (and its dividers) when disabled', () => {
    const topLevel = ids(baseDeps({ showEcuMenus: false }));

    expect(topLevel).not.toContain('fuelMenu');
    expect(topLevel).not.toContain('ignitionMenu');
    expect(topLevel).not.toContain('menubar-sep-ecu');
    expect(topLevel).not.toContain('menubar-sep-help');
    // The app menus and Help are untouched.
    expect(topLevel).toEqual(['file', 'edit', 'view', 'tools', 'help']);
  });
});

describe('buildMenuItems — INI enable/visibility state', () => {
  const fuelMenu = (items: BackendMenu['items']): BackendMenu[] => [
    { name: 'fuelMenu', title: 'Fuel', items },
  ];

  const fuelItems = (deps: BuildMenuItemsDeps) =>
    buildMenuItems(deps).find((menu) => menu.id === 'fuelMenu')?.items ?? [];

  it('omits entries whose visibility expression is false', () => {
    const items = fuelItems(
      baseDeps({
        backendMenus: fuelMenu([
          { type: 'Table', label: 'Duty', target: 'boostctlDutys', enabled: true, visible: true },
          {
            type: 'Table',
            label: 'Target',
            target: 'boostctlTargs',
            enabled: true,
            visible: false,
            visibility_condition: 'boost_ctl_settings_cl',
          },
          { type: 'Dialog', label: 'Boost', target: 'boost', enabled: true, visible: true },
        ]),
      }),
    );

    expect(items.map((item) => item.id)).toEqual(['boostctlDutys', 'boost']);
  });

  it('greys a disabled entry and exposes its enable expression as a tooltip', () => {
    const items = fuelItems(
      baseDeps({
        backendMenus: fuelMenu([
          {
            type: 'Table',
            label: 'Boost Control Duty Table',
            target: 'boostctlDutys',
            enabled: false,
            enabled_condition: 'boost_ctl_settings_on',
            visible: true,
          },
        ]),
      }),
    );

    expect(items[0]).toMatchObject({
      disabled: true,
      tooltip: 'Requires: boost_ctl_settings_on',
    });
  });

  it('greys a disabled entry without an expression with a generic tooltip', () => {
    const items = fuelItems(
      baseDeps({
        backendMenus: fuelMenu([
          { type: 'Table', label: 'Unavailable', target: 'missing', enabled: false, visible: true },
        ]),
      }),
    );

    expect(items[0]).toMatchObject({ disabled: true, tooltip: 'Unavailable' });
  });
});

describe('buildMenuItems — save actions', () => {
  const fileItems = (deps: BuildMenuItemsDeps) =>
    buildMenuItems(deps).find((menu) => menu.id === 'file')?.items ?? [];

  it('Save honours the save-dialog preference, Save As always opens the dialog', () => {
    const onSaveRequest = vi.fn();
    const setSaveDialogOpen = vi.fn();
    const items = fileItems(baseDeps({ onSaveRequest, setSaveDialogOpen }));

    items.find((item) => item.id === 'save')?.onClick?.();
    expect(onSaveRequest).toHaveBeenCalledTimes(1);
    expect(setSaveDialogOpen).not.toHaveBeenCalled();

    items.find((item) => item.id === 'saveas')?.onClick?.();
    expect(setSaveDialogOpen).toHaveBeenCalledWith(true);
  });
});
