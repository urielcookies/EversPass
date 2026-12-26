/** When to suggest installing: only to people who keep coming back, after they finished something, and only once. */
const KEY = 'everspass-install';
const DAYS_NEEDED = 3;
export const FINISHED_EVENT = 'everspass:finished';

interface InstallMemory {
  /** Different days someone used their own albums or an editor. */
  days: string[];
  hasFinished?: boolean;
  /** Shown already, whatever the answer was. */
  isDone?: boolean;
}

const read = (): InstallMemory => {
  try {
    const saved: Partial<InstallMemory> = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return { ...saved, days: Array.isArray(saved.days) ? saved.days : [] };
  } catch {
    return { days: [] };
  }
};

const save = (memory: InstallMemory): void => {
  try {
    localStorage.setItem(KEY, JSON.stringify(memory));
  } catch {
    // Then it's never suggested
  }
};

export const rememberDay = (): void => {
  const memory = read();
  const today = new Date().toDateString();
  if (!memory.isDone && !memory.days.includes(today) && memory.days.length < DAYS_NEEDED) {
    save({ ...memory, days: [...memory.days, today] });
  }
};

/** Something was added or saved, so this isn't in the middle of anything. */
export const markFinished = (): void => {
  const memory = read();
  if (!memory.isDone && !memory.hasFinished) {
    save({ ...memory, hasFinished: true });
  }
  window.dispatchEvent(new Event(FINISHED_EVENT));
};

export const canSuggestInstall = (): boolean => {
  const { days, hasFinished, isDone } = read();
  return !isDone && Boolean(hasFinished) && days.length >= DAYS_NEEDED;
};

export const stopSuggesting = (): void => save({ ...read(), isDone: true });
