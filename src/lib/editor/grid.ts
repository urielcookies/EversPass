import { atom } from 'nanostores';

export const GRIDS = ['off', 'thirds', 'diagonals'] as const;
export type Grid = (typeof GRIDS)[number];

/** Cropping and editing each have their own. */
type Grids = Record<'crop' | 'edit', Grid>;

export const GRID_LABELS: Record<Grid, string> = { off: 'Off', thirds: 'Thirds', diagonals: 'Diagonals' };

const GRIDS_KEY = 'everspass-grids';
const DEFAULT_GRIDS: Grids = { crop: 'thirds', edit: 'off' };

const readGrids = (): Grids => {
  try {
    const saved = JSON.parse(localStorage.getItem(GRIDS_KEY) ?? '{}');
    return {
      crop: GRIDS.find((grid) => grid === saved?.crop) ?? DEFAULT_GRIDS.crop,
      edit: GRIDS.find((grid) => grid === saved?.edit) ?? DEFAULT_GRIDS.edit,
    };
  } catch {
    // Missing on the server, and blocked in some private windows.
    return DEFAULT_GRIDS;
  }
};

export const $grids = atom<Grids>(readGrids());

export const changeGrids = (change: Partial<Grids>): void => {
  const grids = { ...$grids.get(), ...change };
  $grids.set(grids);
  try {
    localStorage.setItem(GRIDS_KEY, JSON.stringify(grids));
  } catch {
    // Still used until the page closes.
  }
};
