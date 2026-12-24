import { isEqual, orderBy, pick } from 'lodash-es';
import { getOutputSize } from './crop';
import { isRawName } from './rawDecoder';
import { getEdits, type EditorProject } from './storage';
import { DEFAULT_EDITS } from './types';

/** Stand in for a folder's id. Real ones start with a number. */
export const ALL_FOLDERS = 'all';
export const NO_FOLDER = 'none';
export const MAX_RATING = 5;

export type SortKey = 'added' | 'taken' | 'name' | 'rating';

export interface LibraryFilters {
  onlyFavorites: boolean;
  minRating: number;
  edits: 'any' | 'edited' | 'unedited';
  type: 'any' | 'raw' | 'other';
}

export interface LibraryView {
  folderId: string;
  search: string;
  filters: LibraryFilters;
  sort: SortKey;
  isReversed: boolean;
}

export const NO_FILTERS: LibraryFilters = { onlyFavorites: false, minRating: 0, edits: 'any', type: 'any' };

export const DEFAULT_VIEW: LibraryView = {
  folderId: ALL_FOLDERS,
  search: '',
  filters: NO_FILTERS,
  sort: 'added',
  isReversed: false,
};

/** Ignores capitals and accents, so "camion" finds "Camión". */
const simplify = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

/** Ids start with the time a photo was added. */
const getAddedAt = ({ id }: EditorProject): number => Number.parseInt(id, 10) || 0;

const isEdited = (project: EditorProject): boolean => {
  const parts = ['adjustments', 'crop', 'masks', 'spots'] as const;
  return !isEqual(pick(getEdits(project), parts), pick(DEFAULT_EDITS, parts));
};

/** Width divided by height as shown, with its crop. Unknown for photos that haven't been measured. */
export const getShownRatio = (project: EditorProject): number | undefined => {
  if (!project.ratio) {
    return undefined;
  }
  const { width, height } = getOutputSize(getEdits(project).crop, { width: project.ratio * 1000, height: 1000 });
  return width / height;
};

export const isInFolder = ({ folderId }: EditorProject, folder: string): boolean =>
  folder === ALL_FOLDERS || (folderId ?? NO_FOLDER) === folder;

export const countFilters = ({ onlyFavorites, minRating, edits, type }: LibraryFilters): number =>
  [onlyFavorites, minRating > 0, edits !== 'any', type !== 'any'].filter(Boolean).length;

const matches = (project: EditorProject, { folderId, filters }: LibraryView, search: string): boolean => {
  if (!isInFolder(project, folderId) || !simplify(project.name).includes(search)) {
    return false;
  }
  if ((filters.onlyFavorites && !project.isFavorite) || (project.rating ?? 0) < filters.minRating) {
    return false;
  }
  if (filters.type !== 'any' && isRawName(project.name) !== (filters.type === 'raw')) {
    return false;
  }
  return filters.edits === 'any' || isEdited(project) === (filters.edits === 'edited');
};

const sortPhotos = (projects: EditorProject[], sort: SortKey): EditorProject[] => {
  switch (sort) {
    case 'added':
      return projects;
    case 'taken':
      return orderBy(projects, (project) => project.takenAt ?? getAddedAt(project), 'desc');
    case 'name':
      // Counts numbers as numbers, so photo 9 comes before photo 10.
      return [...projects].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    case 'rating':
      return orderBy(projects, ({ rating }) => rating ?? 0, 'desc');
  }
};

/** The photos to show, in order. Expects the newest first, and keeps the open photo even if it no longer fits. */
export const organizePhotos = (projects: EditorProject[], view: LibraryView, openId?: string): EditorProject[] => {
  const search = simplify(view.search.trim());
  const sorted = sortPhotos(
    projects.filter((project) => project.id === openId || matches(project, view, search)),
    view.sort,
  );
  return view.isReversed ? [...sorted].reverse() : sorted;
};
