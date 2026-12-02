import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

import { invoke } from '@tauri-apps/api/core';
import { useAutoConnect, type UseAutoConnectDeps } from '../useAutoConnect';

const DISCONNECTED = { state: 'Disconnected' } as UseAutoConnectDeps['status'];
const CONNECTED = { state: 'Connected' } as UseAutoConnectDeps['status'];

function project(autoConnect: boolean) {
  return {
    name: 'Test',
    path: '/proj',
    signature: 'sig',
    has_tune: true,
    tune_modified: false,
    connection: { port: 'COM6', baud_rate: 115200, auto_connect: autoConnect },
  } as unknown as UseAutoConnectDeps['currentProject'];
}

function deps(overrides: Partial<UseAutoConnectDeps> = {}): UseAutoConnectDeps {
  return {
    currentProject: project(true),
    lastSerialPort: 'COM6',
    status: DISCONNECTED,
    connecting: false,
    syncing: false,
    hold: false,
    connect: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

describe('useAutoConnect', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockResolvedValue(['COM6']);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('attaches to the remembered port once the ECU answers', async () => {
    const connect = vi.fn().mockResolvedValue(undefined);
    renderHook(() => useAutoConnect(deps({ connect })));

    await vi.advanceTimersByTimeAsync(500);

    expect(invoke).toHaveBeenCalledWith('get_serial_ports', { probe: false });
    expect(connect).toHaveBeenCalledWith(
      expect.objectContaining({ port: 'COM6', strictPort: true, silent: true }),
    );
  });

  it('never opens the port when the project has auto-connect off', async () => {
    const connect = vi.fn().mockResolvedValue(undefined);
    renderHook(() => useAutoConnect(deps({ currentProject: project(false), connect })));

    await vi.advanceTimersByTimeAsync(2000);

    expect(invoke).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
  });

  /**
   * Once a connection has succeeded in the session, the port is watched even
   * when the project setting is off. That is the ignition-off / ignition-on
   * case: the app reattaches when the ECU answers again.
   */
  it('watches the port after a successful connect even with the setting off', async () => {
    const connect = vi.fn().mockResolvedValue(undefined);
    renderHook(() =>
      useAutoConnect(deps({ currentProject: project(false), armed: true, connect })),
    );

    await vi.advanceTimersByTimeAsync(500);

    expect(connect).toHaveBeenCalledWith(
      expect.objectContaining({ port: 'COM6', strictPort: true, silent: true }),
    );
  });

  /**
   * Pressing Disconnect must mean disconnected. Without the hold, the poll
   * reopens the port a second later and the button looks broken.
   */
  it('stays quiet after a deliberate disconnect', async () => {
    const connect = vi.fn().mockResolvedValue(undefined);
    renderHook(() => useAutoConnect(deps({ hold: true, connect })));

    await vi.advanceTimersByTimeAsync(2000);

    expect(connect).not.toHaveBeenCalled();
  });

  it('does not poll while already connected', async () => {
    const connect = vi.fn().mockResolvedValue(undefined);
    renderHook(() => useAutoConnect(deps({ status: CONNECTED, connect })));

    await vi.advanceTimersByTimeAsync(2000);

    expect(connect).not.toHaveBeenCalled();
  });
});
