import { useEffect } from 'react';

// Keeps the screen on while `enabled` (so the rest-timer beep isn't missed).
// Needs HTTPS. The browser drops the lock when the page is hidden, so it's
// re-requested when the page becomes visible again — and when the system
// drops it while visible (e.g. Low Power Mode turning on).
export function useWakeLock(enabled) {
  useEffect(() => {
    if (!enabled || !('wakeLock' in navigator)) return;
    let lock = null;
    let pending = false; // a request is in flight: don't start a second one
    let cancelled = false;

    async function request() {
      if (cancelled || pending || document.visibilityState !== 'visible' || (lock && !lock.released)) return;
      pending = true;
      try {
        const next = await navigator.wakeLock.request('screen');
        if (cancelled) {
          next.release().catch(() => {});
          return;
        }
        lock = next;
        lock.addEventListener('release', request);
      } catch {
        /* denied (e.g. battery saver) — ignore */
      } finally {
        pending = false;
      }
    }

    request();
    document.addEventListener('visibilitychange', request);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', request);
      lock?.removeEventListener('release', request);
      lock?.release().catch(() => {});
    };
  }, [enabled]);
}
