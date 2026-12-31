import { atom } from 'nanostores';

const HIDDEN_KEY = 'everspass-video-editor-hidden-tools';

/** Tools that have another name now than when someone turned them off. */
const NEW_NAMES: Record<string, string> = { 'Shaky video': 'Stabilize', 'Save as template': 'Save as text template' };

const readHidden = (): string[] => {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? '[]');
    return Array.isArray(saved) ? saved.filter((name): name is string => typeof name === 'string').map((name) => NEW_NAMES[name] ?? name) : [];
  } catch {
    // Missing on the server, and blocked in some private windows
    return [];
  }
};

/** The tools someone turned off, by their English name. It's about the buttons, so a video never changes with it. */
export const $hiddenTools = atom<readonly string[]>(readHidden());

export const showTool = (name: string, isShown: boolean): void => {
  if ($hiddenTools.get().includes(name) !== isShown) {
    return;
  }
  const others = $hiddenTools.get().filter((hidden) => hidden !== name);
  const next = isShown ? others : [...others, name];
  $hiddenTools.set(next);
  try {
    localStorage.setItem(HIDDEN_KEY, JSON.stringify(next));
  } catch {
    // Still used until the page closes
  }
};
