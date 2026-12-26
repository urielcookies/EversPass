import { getBasePath } from '@/i18n';

/** The parts of the app a problem can be in. */
export const AREAS = ['albums', 'photo', 'video', 'other'] as const;
export type Area = (typeof AREAS)[number];

interface Place {
  /** For reports, which are always read in English. The address itself is never used, because an album's address opens it. */
  name: string;
  area: Area;
}

const PLACES: [RegExp, Place][] = [
  [/^\/(albums|app|dashboard|sessions)\/?$/, { name: 'Albums list', area: 'albums' }],
  [/^\/(albums|app|sessions|s)\//, { name: 'An album', area: 'albums' }],
  [/^\/editor/, { name: 'Photo editor', area: 'photo' }],
  [/^\/video-editor/, { name: 'Video editor', area: 'video' }],
  [/^\/settings/, { name: 'Settings', area: 'other' }],
];

export const getPlace = (): Place => {
  const path = getBasePath(window.location.pathname);
  return PLACES.find(([pattern]) => pattern.test(path))?.[1] ?? { name: 'Another page', area: 'other' };
};
