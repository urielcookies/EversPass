import { getPlace } from './places';

/** The only things that are ever noted. They say what someone did, and never with what, so no name or text can get in. */
export type Step =
  | 'opened the page'
  | 'added photos'
  | 'a photo failed to upload'
  | 'tried the upload again'
  | 'opened Share'
  | 'saved photos'
  | 'deleted photos'
  | 'created an album'
  | 'opened a photo'
  | 'downloaded photos'
  | 'sent photos to an album'
  | 'sent a video to an album'
  | 'opened a video'
  | 'saved a project file'
  | 'opened a project file'
  | 'added clips'
  | 'deleted a clip'
  | 'split a clip'
  | 'froze a picture'
  | 'played'
  | 'used a style'
  | 'added an effect'
  | 'cut silences'
  | 'started captions'
  | 'finished captions'
  | 'changed the colors'
  | 'made clips steady'
  | 'cleaned a voice'
  | 'aligned clips by their sound'
  | 'recorded a voice'
  | 'matched two cameras'
  | 'opened Quick Pick'
  | 'opened Export'
  | 'started an export'
  | 'finished an export'
  | 'stopped an export'
  | 'switched to a lighter copy'
  | 'something failed';

interface Memory {
  steps: { step: string; at: number }[];
  error: string | null;
}

/**
 * Only on this device, and only for a while. A page that closed by itself takes everything else with it,
 * and Settings is another page.
 */
const KEY = 'everspass-last-steps';
const MOST_STEPS = 15;
const KEPT_MS = 30 * 60_000;
const LONGEST_ERROR = 600;

const read = (): Memory => {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Memory | null;
    if (saved && Array.isArray(saved.steps) && Date.now() - (saved.steps.at(-1)?.at ?? 0) < KEPT_MS) {
      return saved;
    }
  } catch {
    // Blocked in some private windows, and then steps only last as long as the page
  }
  return { steps: [], error: null };
};

let memory: Memory | null = null;

const getMemory = (): Memory => {
  memory ??= read();
  return memory;
};

const save = (next: Memory): void => {
  memory = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Still known until the page closes
  }
};

export const noteStep = (step: Step): void => {
  const { steps, error } = getMemory();
  const text = `${getPlace().name}: ${step}`;
  // Doing the same thing many times would push everything else out
  const others = steps.at(-1)?.step === text ? steps.slice(0, -1) : steps;
  save({ steps: [...others, { step: text, at: Date.now() }].slice(-MOST_STEPS), error });
};

/** Takes out everything after a ? or #, the names of albums and files kept in memory, and emails. */
const clean = (text: string): string =>
  text
    .replace(/[?#][^\s)'"]*/g, '')
    .replace(/\/(albums\/photos|app\/albums|albums|sessions|s)\/[^\s:)'"]+/g, '/$1/…')
    .replace(/blob:[^\s)'"]+/g, 'blob:…')
    .replace(/[^\s@'"]+@[^\s@'"]+/g, '…')
    .replace(/(['"])[^'"]*\.(jpe?g|png|webp|heic|avif|dng|arw|cr[23]|nef|raf|mp4|mov|m4v|mkv|webm|mp3|m4a|wav|cube)\1/gi, '…');

/** The browser's own words for what went wrong, with where in the code it was. */
export const noteError = (error: unknown): void => {
  const isError = error instanceof Error;
  if (isError && error.name === 'AbortError') {
    return;
  }
  const places = isError ? (error.stack ?? '').split('\n').filter((line) => /:\d+:\d+/.test(line)).slice(0, 3) : [];
  const text = isError ? [`${error.name}: ${error.message}`, ...places.map((line) => line.trim())].join('\n') : String(error);
  save({ ...getMemory(), error: clean(text).slice(0, LONGEST_ERROR) });
};

const describeAge = (at: number): string => {
  const seconds = Math.max(0, Math.round((Date.now() - at) / 1000));
  return seconds < 90 ? `${seconds} s` : `${Math.round(seconds / 60)} min`;
};

export const describeSteps = (): string[] => {
  const { steps, error } = getMemory();
  return [
    ...(steps.length > 0 ? ['Last steps:', ...steps.map(({ step, at }) => `  ${describeAge(at)} ago, ${step}`)] : []),
    ...(error ? [`Last error: ${error}`] : []),
  ];
};

/** After a report is sent, or when someone doesn't want to send one. */
export const forgetSteps = (): void => {
  memory = { steps: [], error: null };
  try {
    localStorage.removeItem(KEY);
  } catch {
    // There was nothing kept
  }
};
