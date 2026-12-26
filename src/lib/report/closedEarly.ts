import { AREAS, getPlace, type Area } from './places';

/** Written while a page is on the screen, and taken away when someone leaves it. */
const KEY = 'everspass-on-screen';
/** Held by every open page, because another tab isn't a page that closed. */
const LOCK = 'everspass-on-screen';

const write = (isOpen: boolean): void => {
  try {
    if (isOpen) {
      localStorage.setItem(KEY, getPlace().area);
    } else {
      localStorage.removeItem(KEY);
    }
  } catch {
    // Then nobody gets asked about it
  }
};

const check = async (): Promise<Area | null> => {
  try {
    const area = AREAS.find((item) => item === localStorage.getItem(KEY));
    if (!area || !navigator.locks) {
      return null;
    }
    const { held = [] } = await navigator.locks.query();
    if (held.some(({ name }) => name === LOCK)) {
      return null;
    }
    write(false);
    return area;
  } catch {
    return null;
  }
};

let checking: Promise<Area | null> | null = null;

/** Where the page closed by itself the last time, while someone was looking at it. It's only looked up once. */
export const findClosed = (): Promise<Area | null> => {
  checking ??= check();
  return checking;
};

/** Phones close pages in the background all the time, so only the ones on the screen count. */
export const watchForClosing = (): void => {
  void navigator.locks?.request(LOCK, { mode: 'shared' }, () => new Promise(() => undefined)).catch(() => undefined);
  const update = () => write(!document.hidden);
  update();
  document.addEventListener('visibilitychange', update);
  document.addEventListener('astro:page-load', update);
  window.addEventListener('pageshow', update);
  window.addEventListener('pagehide', () => write(false));
};
