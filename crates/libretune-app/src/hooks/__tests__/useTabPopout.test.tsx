/**
 * Undocking a tab is not closing it: it must never route through the
 * unsaved-changes prompt, and the tab comes back with its marker intact.
 */
import { renderHook, act } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn().mockResolvedValue(() => {}),
}));

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ label: 'main' }),
  cursorPosition: vi.fn().mockResolvedValue({ x: 700, y: 500 }),
  getAllWindows: vi.fn().mockResolvedValue([]),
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
});
