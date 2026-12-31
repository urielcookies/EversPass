import axios from 'axios';

declare global {
  interface Window {
    /** The page started without internet, so the login comes later. */
    everspassStartedOffline?: boolean;
  }
}

let isUsingSaved = false;

/** What is on screen can be older than what the backend has. */
export const isShowingSaved = (): boolean => isUsingSaved;

export const hasStartedOffline = (): boolean => window.everspassStartedOffline === true;

export const isOffline = (): boolean => !navigator.onLine || hasStartedOffline();

/** Shows a short note at the top of the page. See scripts/offline.ts. */
export const NOTE_EVENT = 'everspass:note';

/** For big files that are only downloaded once someone wants what they do. */
export const FIRST_TIME = 'This needs internet the first time. After that it works offline.';

/** For things that can't work without internet. Says so, and tells whether to stop. */
export const mustStopOffline = (message: string): boolean => {
  if (isOffline()) {
    window.dispatchEvent(new CustomEvent<string>(NOTE_EVENT, { detail: message }));
    return true;
  }
  return false;
};

const isOutOfReach = (error: unknown): boolean =>
  isOffline() || (axios.isAxiosError(error) && (error.response?.status ?? 503) >= 500);

/** The backend's answer, or the last one kept on this device when there is no way to reach it. */
export const loadOrSaved = async <T>(load: () => Promise<T>, readSaved: () => Promise<T | undefined>): Promise<T> => {
  const useSaved = async (): Promise<T | undefined> => {
    const saved = await readSaved();
    if (saved !== undefined) {
      isUsingSaved = true;
    }
    return saved;
  };
  if (!navigator.onLine) {
    const saved = await useSaved();
    if (saved !== undefined) {
      return saved;
    }
  }
  try {
    const loaded = await load();
    isUsingSaved = false;
    return loaded;
  } catch (error) {
    const saved = isOutOfReach(error) ? await useSaved() : undefined;
    if (saved === undefined) {
      throw error;
    }
    return saved;
  }
};
