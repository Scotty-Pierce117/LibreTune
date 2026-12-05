/**
 * The tab dirty dot follows "unburned" (ECU RAM differs from flash) when a
 * connection exists, and the file delta otherwise. The hook has to expose both
 * so App can pick the right one.
 */
import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

import { invoke } from '@tauri-apps/api/core';
import { useTuneModified } from '../useTuneModified';

const invokeMock = invoke as unknown as ReturnType<typeof vi.fn>;

describe('useTuneModified', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it('reports file-modified and unburned separately', async () => {
    invokeMock.mockResolvedValue({ has_tune: true, modified: true, unburned: true });

    const { result } = renderHook(() => useTuneModified(true));

    await waitFor(() => expect(result.current.tuneModified).toBe(true));
    expect(result.current.unburned).toBe(true);
  });

  it('treats a missing unburned field as false', async () => {
    // Older backend payloads during a rolling restart.
    invokeMock.mockResolvedValue({ has_tune: true, modified: true });

    const { result } = renderHook(() => useTuneModified(true));

    await waitFor(() => expect(result.current.tuneModified).toBe(true));
    expect(result.current.unburned).toBe(false);
  });

  it('reports nothing modified when no project is open', async () => {
    const { result } = renderHook(() => useTuneModified(false));

    expect(result.current.tuneModified).toBe(false);
    expect(result.current.unburned).toBe(false);
    expect(invokeMock).not.toHaveBeenCalled();
  });
});
