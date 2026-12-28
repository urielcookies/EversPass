import { atom } from 'nanostores';

/** Simple shows what most people need. Pro shows every control. Both edit the same video. */
export const EDITOR_MODES = ['simple', 'pro'] as const;
export type EditorMode = (typeof EDITOR_MODES)[number];

const MODE_KEY = 'everspass-video-editor-mode';

const readMode = (): EditorMode => {
  try {
    const saved = EDITOR_MODES.find((mode) => mode === localStorage.getItem(MODE_KEY));
    // Computers have room for every control, so they begin there until someone chooses
    return saved ?? (window.matchMedia('(pointer: fine)').matches ? 'pro' : 'simple');
  } catch {
    // Missing on the server, and blocked in some private windows
    return 'simple';
  }
};

export const $editorMode = atom<EditorMode>(readMode());

export const changeEditorMode = (mode: EditorMode): void => {
  $editorMode.set(mode);
  try {
    localStorage.setItem(MODE_KEY, mode);
  } catch {
    // Still used until the page closes
  }
};
