import { useEffect } from 'react';

/** Keeps the screen on, since one that turns off stops the work on phones. */
export const useAwake = (isBusy: boolean): void => {
  useEffect(() => {
    if (!isBusy) {
      return;
    }
    let lock: WakeLockSentinel | undefined;
    const keepAwake = () => {
      if (!document.hidden) {
        navigator.wakeLock
          ?.request('screen')
          .then((next) => {
            lock = next;
          })
          .catch(() => undefined);
      }
    };
    keepAwake();
    document.addEventListener('visibilitychange', keepAwake);
    return () => {
      document.removeEventListener('visibilitychange', keepAwake);
      void lock?.release().catch(() => undefined);
    };
  }, [isBusy]);
};
