import { parseISO } from 'date-fns';
import { compact, orderBy, reject, some, sum, uniqBy } from 'lodash-es';
import { isSlowConnection } from '@/lib/connection';
import { getWaitingAlbumIds } from '@/lib/savedUploads';
import type { PagedPhotoResponse, PhotoRecord } from '@/services/fetchPhotosForSession';
import type { SessionRecord } from '@/services/loadSessions';

// The last thing seen of each album, so it can still be looked at without internet.
const DATABASE_NAME = 'everspass-albums';
const DATABASE_VERSION = 1;
const ALBUMS = 'albums';
/** Gives what is on screen the internet first. */
const PICTURES_WAIT_MS = 4000;
const JUST_MADE_MS = 60_000;
const LISTS = 'lists';

interface SavedAlbum {
  id: string;
  record?: SessionRecord;
  photos?: PhotoRecord[];
  sessionSize?: number;
  totalDeviceSessionsSize?: number;
  storageLimit?: number;
  pinned?: PhotoRecord[];
}

interface SavedList {
  ownerId: string;
  items: SessionRecord[];
}

const openDatabase = (): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(ALBUMS, { keyPath: 'id' });
      request.result.createObjectStore(LISTS, { keyPath: 'ownerId' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

const runTransaction = async <T>(name: string, mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
  const database = await openDatabase();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction(name, mode);
      const request = run(transaction.objectStore(name));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
};

const readAlbum = (id: string): Promise<SavedAlbum | undefined> =>
  runTransaction(ALBUMS, 'readonly', (store) => store.get(id) as IDBRequest<SavedAlbum | undefined>);
const readAlbums = (): Promise<SavedAlbum[]> =>
  runTransaction(ALBUMS, 'readonly', (store) => store.getAll() as IDBRequest<SavedAlbum[]>);
const readLists = (): Promise<SavedList[]> =>
  runTransaction(LISTS, 'readonly', (store) => store.getAll() as IDBRequest<SavedList[]>);
const readList = (ownerId: string): Promise<SavedList | undefined> =>
  runTransaction(LISTS, 'readonly', (store) => store.get(ownerId) as IDBRequest<SavedList | undefined>);

const isExpired = ({ expires_at }: SessionRecord): boolean => parseISO(expires_at).getTime() <= Date.now();

let lastChange: Promise<unknown> = Promise.resolve();

/** One at a time, because the details and the photos of an album arrive together. A full phone only loses the copy. */
const queueChange = (change: () => Promise<unknown>): Promise<void> => {
  const next = lastChange.then(change).then(
    () => undefined,
    (error) => console.warn('Could not keep a copy for offline use:', error),
  );
  lastChange = next;
  return next;
};

const changeAlbum = (id: string, change: (album: SavedAlbum) => SavedAlbum): Promise<void> =>
  queueChange(async () => {
    const album = change((await readAlbum(id)) ?? { id });
    await runTransaction(ALBUMS, 'readwrite', (store) => store.put(album));
  });

export const tellWorker = (message: { type: string; [key: string]: unknown }): void => {
  // Never there while developing, and then this simply waits
  void navigator.serviceWorker?.ready.then(({ active }) => active?.postMessage(message));
};

const getPictures = (photos: PhotoRecord[]): string[] =>
  photos.flatMap(({ thumbnail_420_url, thumbnail_800_url, thumbnail_1200_url, video_thumbnail_url }) =>
    compact([thumbnail_420_url, thumbnail_800_url, thumbnail_1200_url, video_thumbnail_url]),
  );

/** Takes an album that is gone off this device, pictures included. */
export const forgetAlbum = (id: string): Promise<void> =>
  queueChange(async () => {
    const album = await readAlbum(id);
    await runTransaction(ALBUMS, 'readwrite', (store) => store.delete(id));
    tellWorker({ type: 'forget-pictures', addresses: getPictures(album?.photos ?? []) });
  });

export const saveSession = (record: SessionRecord): Promise<void> => changeAlbum(record.id, (album) => ({ ...album, record }));

export const saveList = (ownerId: string, items: SessionRecord[]): Promise<void> =>
  queueChange(async () => {
    await runTransaction(LISTS, 'readwrite', (store) => store.put({ ownerId, items }));
    const listed = new Set(items.map(({ id }) => id));
    const isDeleted = ({ id, record }: SavedAlbum) =>
      // One made while the list was loading isn't in it yet
      Boolean(record?.is_mine) && !listed.has(id) && Date.now() - parseISO(record?.created ?? '').getTime() > JUST_MADE_MS;
    (await readAlbums()).filter(isDeleted).forEach(({ id }) => void forgetAlbum(id));
  });

/** Replaces the part of the album that was just loaded, and keeps what was saved around it. */
export const savePhotoPage = (id: string, { items, page, totalItems, sessionSize, totalDeviceSessionsSize, storageLimit, pinned }: PagedPhotoResponse): Promise<void> =>
  changeAlbum(id, (album) => {
    const newest = items[0]?.created;
    const oldest = items.at(-1)?.created;
    const isWhole = page === 1 && items.length >= totalItems;
    const around = isWhole || !newest || !oldest
      ? []
      : reject(album.photos ?? [], ({ created }) => created >= oldest && (page === 1 || created <= newest));
    const ids = new Set(items.map((photo) => photo.id));
    const photos = orderBy([...items, ...around.filter((photo) => !ids.has(photo.id))], 'created', 'desc');
    const removed = (album.photos ?? []).filter((old) => !photos.some((photo) => photo.id === old.id));
    if (removed.length > 0) {
      tellWorker({ type: 'forget-pictures', addresses: getPictures(removed) });
    }
    if (!isSlowConnection) {
      // The ones further down weren't on screen yet
      const addresses = compact(items.map((photo) => (photo.media_type === 'video' ? photo.video_thumbnail_url : photo.thumbnail_800_url)));
      setTimeout(() => tellWorker({ type: 'keep-pictures', addresses }), PICTURES_WAIT_MS);
    }
    return { ...album, photos, sessionSize, totalDeviceSessionsSize, storageLimit, pinned };
  });

export const readSavedList = async (ownerId: string): Promise<SessionRecord[] | undefined> => {
  const list = await readList(ownerId).catch(() => undefined);
  const albums = await readAlbums().catch(() => []);
  // Albums made after the list was last loaded
  const made = compact(albums.map(({ record }) => record)).filter(({ is_mine }) => is_mine);
  const items = reject(uniqBy([...(list?.items ?? []), ...made], 'id'), isExpired);
  return list || items.length > 0 ? items : undefined;
};

export const readSavedSession = async (id: string): Promise<SessionRecord | undefined> => {
  // One that was only seen in the list can be opened too
  const listed = (await readLists().catch(() => [])).flatMap(({ items }) => items);
  const record = (await readAlbum(id).catch(() => undefined))?.record ?? listed.find((session) => session.id === id);
  return record && !isExpired(record) ? record : undefined;
};

export const readSavedPhotos = async (id: string, page: number, perPage: number): Promise<PagedPhotoResponse | undefined> => {
  const album = await readAlbum(id).catch(() => undefined);
  if (!album?.photos || (album.record && isExpired(album.record))) {
    return undefined;
  }
  const { photos, sessionSize = 0, totalDeviceSessionsSize = 0, storageLimit, pinned } = album;
  return {
    items: photos.slice((page - 1) * perPage, page * perPage),
    page,
    perPage,
    totalItems: photos.length,
    totalPages: Math.ceil(photos.length / perPage),
    sessionSize,
    totalDeviceSessionsSize,
    storageLimit,
    // Only the pictures of these are on this device
    pinned: pinned?.filter(({ id: pinnedId }) => some(photos, { id: pinnedId })),
  };
};

/** Albums delete themselves, so their copies have to as well. */
export const forgetExpiredAlbums = async (): Promise<void> => {
  const albums = await readAlbums().catch(() => []);
  const lists = await readLists().catch(() => []);
  const listed = new Map(lists.flatMap(({ items }) => items).map((record) => [record.id, record]));
  const expired = albums.filter(({ id, record = listed.get(id) }) => !record || isExpired(record));
  await Promise.all(expired.map(({ id }) => forgetAlbum(id)));
};

/** Nothing of an account stays behind for the next person after logging out. */
export const forgetAccount = async (): Promise<void> => {
  const lists = await readLists().catch(() => []);
  const accounts = lists.filter(({ ownerId }) => ownerId.startsWith('user_'));
  tellWorker({ type: 'forget-pages', addresses: ['/app'] });
  await Promise.all(accounts.flatMap(({ items }) => items).map(({ id }) => forgetAlbum(id)));
  await queueChange(() =>
    Promise.all(accounts.map(({ ownerId }) => runTransaction(LISTS, 'readwrite', (store) => store.delete(ownerId)))),
  );
};

/** Where public/sw.js keeps the photos themselves. */
const PICTURES = 'everspass-photos';

const getPictureSize = async (cache: Cache, request: Request): Promise<number> => {
  const response = await cache.match(request);
  return Number(response?.headers.get('content-length')) || (await response?.blob())?.size || 0;
};

/** In bytes. Albums without a photo saved don't count. */
export const getCopiesSize = async (): Promise<number> => {
  if (!(await caches.has(PICTURES))) {
    return 0;
  }
  const cache = await caches.open(PICTURES);
  const requests = await cache.keys();
  return sum(await Promise.all(requests.map((request) => getPictureSize(cache, request))));
};

/** Photos that are still waiting to upload need the details of their album, so those stay. */
export const clearCopies = async (): Promise<void> => {
  const waiting = await getWaitingAlbumIds();
  const albums = await readAlbums();
  await Promise.all(reject(albums, ({ id }) => waiting.includes(id)).map(({ id }) => forgetAlbum(id)));
  await queueChange(() => runTransaction(LISTS, 'readwrite', (store) => store.clear()));
  await caches.delete(PICTURES);
};
