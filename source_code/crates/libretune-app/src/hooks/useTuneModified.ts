import { useCallback, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';

interface TuneInfo {
  modified: boolean;
  has_tune: boolean;
  /** Pages written to ECU RAM since the last burn (false when disconnected). */
  unburned?: boolean;
}

/** Poll backend tune modification state for toolbar burn indicator. */
export function useTuneModified(projectOpen: boolean) {
  const [tuneModified, setTuneModified] = useState(false);
  const [unburned, setUnburned] = useState(false);

  const refreshTuneModified = useCallback(async () => {
    if (!projectOpen) {
      setTuneModified(false);
      setUnburned(false);
      return;
    }
    try {
      const info = await invoke<TuneInfo>('get_tune_info');
      setTuneModified(info.has_tune && info.modified);
      setUnburned(info.has_tune && !!info.unburned);
    } catch {
      setTuneModified(false);
      setUnburned(false);
    }
  }, [projectOpen]);

  useEffect(() => {
    void refreshTuneModified();
    if (!projectOpen) return undefined;

    const interval = window.setInterval(() => {
      void refreshTuneModified();
    }, 1500);

    return () => window.clearInterval(interval);
  }, [projectOpen, refreshTuneModified]);

  return { tuneModified, unburned, refreshTuneModified };
}
