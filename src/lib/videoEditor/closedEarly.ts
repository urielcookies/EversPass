/** Written while a video is on the screen, and taken away when someone leaves it. */
const KEY = 'everspass-video-on-screen';
/** Held by every page with an open video, because another tab isn't a page that closed. */
const LOCK = 'everspass-video-on-screen';

const write = (isOpen: boolean): void => {
  try {
    if (isOpen) {
      localStorage.setItem(KEY, String(Date.now()));
    } else {
      localStorage.removeItem(KEY);
    }
  } catch {
    // Then nobody gets asked about it
  }
};

/** Whether the page closed by itself the last time, while someone was looking at a video. */
export const hasClosedEarly = async (): Promise<boolean> => {
  try {
    if (!localStorage.getItem(KEY) || !navigator.locks) {
      return false;
    }
    const { held = [] } = await navigator.locks.query();
    if (held.some(({ name }) => name === LOCK)) {
      return false;
    }
    write(false);
    return true;
  } catch {
    return false;
  }
};

/** Phones close pages in the background all the time, so only the ones on the screen count. */
export const watchForClosing = (): (() => void) => {
  let stop = () => {};
  const done = new Promise<void>((resolve) => {
    stop = resolve;
  });
  void navigator.locks?.request(LOCK, { mode: 'shared' }, () => done).catch(() => undefined);
  const handleVisibility = () => write(!document.hidden);
  const leave = () => write(false);
  handleVisibility();
  document.addEventListener('visibilitychange', handleVisibility);
  window.addEventListener('pagehide', leave);
  return () => {
    stop();
    leave();
    document.removeEventListener('visibilitychange', handleVisibility);
    window.removeEventListener('pagehide', leave);
  };
};
