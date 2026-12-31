import { groupBy, orderBy, partition } from 'lodash-es';
import { Input } from 'mediabunny';
import { atom } from 'nanostores';
import type { OpenMedia } from './media';
import type { Media } from './types';

export const SORT_KEYS = ['date', 'name', 'camera', 'length'] as const;
export type SortKey = (typeof SORT_KEYS)[number];

export interface MediaSort {
  key: SortKey;
  isDescending: boolean;
}

const SORT_STORE = 'everspass-video-editor-sort';
const FIRST_SORT: MediaSort = { key: 'date', isDescending: false };

const readSort = (): MediaSort => {
  try {
    const { key, isDescending }: Partial<MediaSort> = JSON.parse(localStorage.getItem(SORT_STORE) ?? '{}');
    return key && SORT_KEYS.includes(key) ? { key, isDescending: isDescending === true } : FIRST_SORT;
  } catch {
    // Missing on the server, and blocked in some private windows
    return FIRST_SORT;
  }
};

export const $mediaSort = atom<MediaSort>(readSort());

export const changeMediaSort = (sort: MediaSort): void => {
  $mediaSort.set(sort);
  try {
    localStorage.setItem(SORT_STORE, JSON.stringify(sort));
  } catch {
    // Still used until the page closes
  }
};

export interface MediaGroup {
  /** Only when it's sorted by camera. Null means the files don't say which one. */
  camera?: string | null;
  items: Media[];
}

const byName = (a: Media, b: Media): number => a.name.localeCompare(b.name, undefined, { numeric: true });

const sortBy = (media: readonly Media[], get: (item: Media) => number | null | undefined, isDescending: boolean): Media[] => {
  // What nobody knows goes last both ways
  const [known, unknown] = partition([...media].sort(byName), (item) => typeof get(item) === 'number');
  return [...orderBy(known, get, isDescending ? 'desc' : 'asc'), ...unknown];
};

/** The list in the order someone chose, with one group for each camera when they sort by that. */
export const sortMedia = (media: readonly Media[], { key, isDescending }: MediaSort): MediaGroup[] => {
  if (media.length === 0) {
    return [];
  }
  if (key === 'camera') {
    const [named, others] = partition(sortBy(media, ({ filmedAt }) => filmedAt, false), ({ camera }) => Boolean(camera));
    const cameras = groupBy(named, 'camera');
    const names = Object.keys(cameras).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    return [
      ...(isDescending ? names.reverse() : names).map((camera) => ({ camera, items: cameras[camera] })),
      ...(others.length > 0 ? [{ camera: null, items: others }] : []),
    ];
  }
  if (key === 'name') {
    const sorted = [...media].sort(byName);
    return [{ items: isDescending ? sorted.reverse() : sorted }];
  }
  return [{ items: sortBy(media, key === 'date' ? ({ filmedAt }) => filmedAt : ({ duration }) => duration, isDescending) }];
};

/** Cameras without a clock write a date from long before there were any of these files. */
const EARLIEST = Date.UTC(1995, 0);
const isDate = (time: number): boolean => time >= EARLIEST;
/** The file's own date is from when the camera stopped, which can be this much later. */
const LONGEST_CLIP_MS = 45 * 60_000;
/** Where photos say when they were taken. */
const PHOTO_BYTES = 128 * 1024;

const readVideoDate = async (input: Input, saved: number | null): Promise<number | null> => {
  const tags = await input.getMetadataTags();
  if (tags.date && isDate(tags.date.getTime())) {
    return tags.date.getTime();
  }
  const made = 'creationTime' in tags && tags.creationTime instanceof Date ? tags.creationTime : null;
  if (!made || !isDate(made.getTime())) {
    return null;
  }
  // It should be in UTC, but some cameras write what their clock says. The file's own date gives that away.
  const byClock = new Date(made.getUTCFullYear(), made.getUTCMonth(), made.getUTCDate(), made.getUTCHours(), made.getUTCMinutes(), made.getUTCSeconds()).getTime();
  const isByClock = saved !== null && Math.abs(byClock - saved) < Math.min(LONGEST_CLIP_MS, Math.abs(made.getTime() - saved));
  return isByClock ? byClock : made.getTime();
};

const readPhotoDate = async (file: Blob): Promise<number | null> => {
  const text = new TextDecoder('latin1').decode(await file.slice(0, PHOTO_BYTES).arrayBuffer());
  // An edited photo has more than one, and the first of them is when it was taken
  const dates = [...text.matchAll(/((?:19|20)\d\d):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/g)]
    .map(([, year, month, day, hour, minute, second]) => new Date(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second)).getTime())
    .filter(isDate);
  return dates.length > 0 ? Math.min(...dates) : null;
};

/** Sony cameras also write what their clock showed, near the end of the file. */
const CLOCK_BYTES = 128 * 1024;

/** What the camera's clock showed. Its time zone is often left wrong, so only the clock counts. */
const readClock = async (file: Blob): Promise<number | null> => {
  const text = new TextDecoder('latin1').decode(await file.slice(Math.max(0, file.size - CLOCK_BYTES)).arrayBuffer());
  const [, year, month, day, hour, minute, second] = (/<CreationDate\s+value="(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)/.exec(text) ?? []).map(Number);
  const time = new Date(year, month - 1, day, hour, minute, second).getTime();
  return isDate(time) ? time : null;
};

const getSavedAt = (file: Blob): number | null => (file instanceof File && isDate(file.lastModified) ? file.lastModified : null);

/** When it was filmed, in milliseconds, or null when the file doesn't say. */
export const readFilmedAt = async ({ input, video, original, picture }: OpenMedia, file: Blob): Promise<number | null> => {
  const reading = picture ? readPhotoDate(file) : (video || original) && input instanceof Input ? readClock(file).then((time) => time ?? readVideoDate(input, getSavedAt(file))) : null;
  return (await reading?.catch(() => null)) ?? null;
};

/** When it was filmed, in milliseconds, or the file's own date when it doesn't say. */
export const findFilmedAt = async (open: OpenMedia, file: Blob): Promise<number | null> => (await readFilmedAt(open, file)) ?? getSavedAt(file);
