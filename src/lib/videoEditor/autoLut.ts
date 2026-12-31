import { atom } from 'nanostores';

const KEY = 'everspass-video-editor-auto-lut';

const readChoice = (): string => {
  try {
    return localStorage.getItem(KEY) ?? '';
  } catch {
    // Missing on the server, and blocked in some private windows
    return '';
  }
};

/** The base LUT that new log clips get by themselves, or nothing until someone chooses one. */
export const $autoLut = atom<string>(readChoice());

export const setAutoLut = (id: string): void => {
  $autoLut.set(id);
  try {
    localStorage.setItem(KEY, id);
  } catch {
    // Still used until the page closes
  }
};
