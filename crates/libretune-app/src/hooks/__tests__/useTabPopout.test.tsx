/**
 * Undocking a tab is not closing it: it must never route through the
 * unsaved-changes prompt, and the tab comes back with its marker intact.
 */
import { renderHook, act } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn().mockResolvedValue(() => {}),
  emitTo: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn((cmd: string) =>
    cmd === 'claim_tab'
      ? Promise.resolve({ ok: true, owner: null })
      : Promise.resolve(undefined),
  ),
}));

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ label: 'main' }),
  cursorPosition: vi.fn().mockResolvedValue({ x: 700, y: 500 }),
  getAllWindows: vi.fn().mockResolvedValue([]),
}));

vi.mock('../../services/tabStripRegistry', () => ({
  stripUnderCursor: vi.fn().mockResolvedValue(null),
  cursorInStrip: vi.fn().mockResolvedValue(false),
  tabStripSnapshot: vi.fn().mockReturnValue([]),
}));

const created = vi.fn();
vi.mock('@tauri-apps/api/webviewWindow', () => ({
  // A normal function, not an arrow: the hook calls `new WebviewWindow(...)`.
  WebviewWindow: vi.fn().mockImplementation(function (label: string) {
    return {
      once: (event: string, cb: () => void) => {
        if (event === 'tauri://created') {
          created(label);
          cb();
        }
        return Promise.resolve();
      },
    };
  }),
}));

import { useTabPopout, type UseTabPopoutDeps } from '../useTabPopout';
import { emitTo } from '@tauri-apps/api/event';
import { getAllWindows } from '@tauri-apps/api/window';
import { stripUnderCursor } from '../../services/tabStripRegistry';
import { cursorInStrip } from '../../services/tabStripRegistry';

const emitToMock = emitTo as unknown as ReturnType<typeof vi.fn>;
const getAllWindowsMock = getAllWindows as unknown as ReturnType<typeof vi.fn>;
const stripUnderCursorMock = stripUnderCursor as unknown as ReturnType<typeof vi.fn>;
const cursorInStripMock = cursorInStrip as unknown as ReturnType<typeof vi.fn>;

function deps(overrides: Partial<UseTabPopoutDeps> = {}): UseTabPopoutDeps {
  return {
    tabs: [{ id: 'fuel', title: 'Fuel VE Table 1', icon: 'table', dirty: true }],
    tabContents: { fuel: { type: 'table', data: {} as never } },
    removeTab: vi.fn(),
    isDirty: () => true,
    showToast: vi.fn(),
    setTabs: vi.fn(),
    setTabContents: vi.fn(),
    setActiveTabId: vi.fn(),
    ...overrides,
  };
}

describe('useTabPopout', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('removes the tab without asking about unsaved changes', async () => {
    const removeTab = vi.fn();
    const { result } = renderHook(() => useTabPopout(deps({ removeTab })));

    await act(async () => {
      await result.current.handleTabPopout('fuel');
    });

    expect(created).toHaveBeenCalled();
    expect(removeTab).toHaveBeenCalledWith('fuel');
  });

  it('detaches when dropped inside the source window content', async () => {
    // The cursor is inside the source window, so there is no peer to adopt;
    // tearing out must still work without leaving the app.
    getAllWindowsMock.mockResolvedValueOnce([
      {
        label: 'main',
        outerPosition: async () => ({ x: 0, y: 0 }),
        outerSize: async () => ({ width: 1600, height: 1000 }),
      },
    ]);
    const removeTab = vi.fn();
    const { result } = renderHook(() => useTabPopout(deps({ removeTab })));

    await act(async () => {
      await result.current.handleTabPopout('fuel');
    });

    expect(created).toHaveBeenCalled();
    expect(removeTab).toHaveBeenCalledWith('fuel');
    expect(emitToMock).not.toHaveBeenCalled();
  });

  it("sends the tab when released over another window's tab strip", async () => {
    stripUnderCursorMock.mockResolvedValueOnce('popout-ve-abc');
    const removeTab = vi.fn();
    const { result } = renderHook(() => useTabPopout(deps({ removeTab })));

    await act(async () => {
      await result.current.handleTabPopout('fuel');
    });

    expect(emitToMock).toHaveBeenCalledWith(
      'popout-ve-abc',
      'window:adopt-tab',
      expect.objectContaining({
        tab: expect.objectContaining({ id: 'fuel' }),
      }),
    );
    expect(removeTab).toHaveBeenCalledWith('fuel');
  });

  it("keeps the tab when released over another window's content", async () => {
    // The strip is the only cross-window drop target; a drop on the target
    // content does nothing rather than guessing at a window that never
    // highlighted.
    getAllWindowsMock.mockResolvedValueOnce([
      {
        label: 'main',
        outerPosition: async () => ({ x: 0, y: 0 }),
        outerSize: async () => ({ width: 1600, height: 1000 }),
      },
      {
        label: 'popout-ve-abc',
        outerPosition: async () => ({ x: 400, y: 100 }),
        outerSize: async () => ({ width: 800, height: 700 }),
      },
    ]);
    const removeTab = vi.fn();
    const { result } = renderHook(() => useTabPopout(deps({ removeTab })));

    await act(async () => {
      await result.current.handleTabPopout('fuel');
    });

    expect(emitToMock).not.toHaveBeenCalled();
    expect(created).not.toHaveBeenCalled();
    expect(removeTab).not.toHaveBeenCalled();
  });

  it('keeps the tab when released back on its own tab strip', async () => {
    cursorInStripMock.mockResolvedValueOnce(true);
    const removeTab = vi.fn();
    const { result } = renderHook(() => useTabPopout(deps({ removeTab })));

    await act(async () => {
      await result.current.handleTabPopout('fuel');
    });

    expect(created).not.toHaveBeenCalled();
    expect(emitToMock).not.toHaveBeenCalled();
    expect(removeTab).not.toHaveBeenCalled();
  });
});
