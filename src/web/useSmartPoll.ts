import { useEffect, useRef } from 'react';

/**
 * Visibility-aware, non-overlapping polling hook with AbortController cleanup.
 */
export function useSmartPoll(
  callback: (signal: AbortSignal) => Promise<void> | void,
  intervalMs: number,
  enabled = true,
  runImmediately = false,
) {
  const cbRef = useRef(callback);
  cbRef.current = callback;

  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    let timer: number | undefined;
    let activeAbort: AbortController | null = null;

    const schedule = () => {
      if (disposed) return;
      timer = window.setTimeout(() => {
        void tick();
      }, intervalMs);
    };

    const tick = async () => {
      if (disposed) return;
      if (document.hidden) {
        schedule();
        return;
      }
      activeAbort?.abort();
      const ctrl = new AbortController();
      activeAbort = ctrl;
      try {
        await cbRef.current(ctrl.signal);
      } catch {
        /* individual callbacks handle errors */
      } finally {
        if (!disposed) schedule();
      }
    };

    const onVisibility = () => {
      if (!document.hidden && !disposed) {
        if (timer !== undefined) window.clearTimeout(timer);
        void tick();
      }
    };

    document.addEventListener('visibilitychange', onVisibility);
    if (runImmediately) void tick();
    else schedule();

    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisibility);
      if (timer !== undefined) window.clearTimeout(timer);
      activeAbort?.abort();
    };
  }, [intervalMs, enabled, runImmediately]);
}
