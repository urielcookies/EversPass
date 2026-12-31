// src/stores/activePhotoSessionStore.ts

import { atom } from 'nanostores';
import { clamp, compact, differenceBy, last, maxBy, some, reject, uniqBy } from 'lodash-es';
import { getCoverPhoto } from '@/lib/albumCover';
import { canUseSmallPictures } from '@/lib/connection';
import { setPhotoCount } from '@/stores/sessionsStore';
import fetchPhotosForSession, { type PagedPhotoResponse, type PhotoRecord } from '@/services/fetchPhotosForSession';

interface ActivePhotoSessionStore {
  photos: PhotoRecord[];
  /** Added by others while someone is looking further down. They wait until asked for. */
  pendingPhotos: PhotoRecord[];
  isLoading: boolean;
  isLoadingMore: boolean; // For loading subsequent pages
  error: string | null;
  sessionId: string | null; // The ID of the currently active session
  page: number;
  perPage: number;
  totalPages: number;
  totalItems: number;
  sessionSize: number;
  totalDeviceSessionsSize: number;
  storageLimit?: number;
  /** Missing when the server doesn't know about pins yet. */
  pinned?: PhotoRecord[];
}

const $activePhotoSession = atom<ActivePhotoSessionStore>({
  photos: [],
  pendingPhotos: [],
  isLoading: false,
  isLoadingMore: false,
  error: null,
  sessionId: null,
  page: 0,
  perPage: 50,
  totalPages: 0,
  totalItems: 0,
  sessionSize: 0,
  totalDeviceSessionsSize: 0,
});

/** Photos that left the screen while the server still deletes them. */
const $deletedPhotoIds = atom<ReadonlySet<string>>(new Set());

const hidePhotos = (photoIds: string[]): void => $deletedPhotoIds.set(new Set([...$deletedPhotoIds.get(), ...photoIds]));

/** Puts photos back that couldn't be deleted. */
const unhidePhotos = (photoIds: string[]): void =>
  $deletedPhotoIds.set(new Set([...$deletedPhotoIds.get()].filter((id) => !photoIds.includes(id))));

const withoutDeleted = (photos: PhotoRecord[]): PhotoRecord[] => reject(photos, ({ id }) => $deletedPhotoIds.get().has(id));

/** Photos with a like on its way. The server's count can be from before it, so theirs stays as it is. */
const heldLikes = new Set<string>();

const holdPhotoLikes = (photoId: string): void => {
  heldLikes.add(photoId);
};

const releasePhotoLikes = (photoId: string): void => {
  heldLikes.delete(photoId);
};

const keepHeldLikes = (loaded: PhotoRecord[], shown: PhotoRecord[]): PhotoRecord[] => {
  if (heldLikes.size === 0) {
    return loaded;
  }
  const held = new Map(shown.filter(({ id }) => heldLikes.has(id)).map(({ id, likes }) => [id, likes]));
  return loaded.map((photo) => ({ ...photo, likes: held.get(photo.id) ?? photo.likes }));
};

interface KnownPhotos {
  photos: PhotoRecord[];
  totalItems: number;
  totalDeviceSessionsSize: number;
  storageLimit?: number;
  pinned?: PhotoRecord[];
}

/** What was last seen of each album, to show it right away while it loads again. */
const knownPhotos = new Map<string, KnownPhotos>();

/** Keeps only the first page, since the rest loads while scrolling. */
const rememberPhotos = (sessionId: string, { photos, ...totals }: KnownPhotos): void => {
  knownPhotos.set(sessionId, { ...totals, photos: photos.slice(0, $activePhotoSession.get().perPage) });
};

/** Puts what is known of an album on screen, and says how many photos it has if that is known. */
const showKnownPhotos = (sessionId: string): number | undefined => {
  const known = knownPhotos.get(sessionId);
  const store = $activePhotoSession.get();
  if (known && known.photos.length > 0 && store.sessionId !== sessionId) {
    const totalPages = Math.ceil(known.totalItems / store.perPage);
    $activePhotoSession.set({ ...store, ...known, pendingPhotos: [], sessionId, page: 1, totalPages, error: null });
  }
  return known?.totalItems;
};

/** Everything last seen of an album, or nothing when only part of it was. */
const getKnownPhotos = (sessionId: string): PhotoRecord[] | null => {
  const known = knownPhotos.get(sessionId);
  return known && known.photos.length === known.totalItems ? known.photos : null;
};

const getKnownPins = (sessionId: string): PhotoRecord[] | undefined => knownPhotos.get(sessionId)?.pinned;

const forgetPhotos = (sessionId: string): void => {
  knownPhotos.delete(sessionId);
};

const FIRST_SCREEN_COUNT = 8;

const loadImage = (source: string): Promise<void> => {
  const image = new Image();
  image.src = source;
  return image.decode().catch(() => undefined);
};

/** Gets the cover and the photos on the first screen ready, so they all show together. */
const loadFirstImages = async (photos: PhotoRecord[], pinned?: PhotoRecord[]): Promise<void> => {
  const isVideo = ({ media_type }: PhotoRecord) => media_type === 'video';
  const cover = getCoverPhoto(photos, pinned);
  const sources = photos
    .slice(0, FIRST_SCREEN_COUNT)
    .map((photo) => (isVideo(photo) ? photo.video_thumbnail_url : (canUseSmallPictures && photo.thumbnail_420_url) || photo.thumbnail_800_url))
    .concat(cover && !isVideo(cover) ? cover.thumbnail_1200_url : []);
  await Promise.all(compact(sources).map(loadImage));
};

/** Starts loading an album's first photos when someone is about to open it. */
const warmUpPhotos = (sessionId: string): void => {
  const known = knownPhotos.get(sessionId);
  void loadFirstImages(known?.photos ?? [], known?.pinned);
};

/** The most photos the backend sends at once. */
const MAX_PER_REQUEST = 500;

interface FetchOptions {
  /** Keeps photos added by others aside instead of moving what is on screen. */
  isHoldingNew?: boolean;
}

/** A first page asked for while another fetch was running, which may have started before the newest photo. */
let queued: { sessionId: string; options: FetchOptions } | null = null;

/**
 * Fetches photos for a photo session. If the session ID is new, it clears
 * the old session's data. If it's the same session, it can fetch subsequent pages.
 * @param sessionId The ID of the session to display.
 * @param pageToFetch The page number to fetch. Defaults to 1, which also refreshes every page already loaded.
 */
const fetchPhotoSession = async (sessionId: string, pageToFetch: number = 1, options: FetchOptions = {}) => {
  const store = $activePhotoSession.get();
  const isNewSession = sessionId !== store.sessionId;
  const isFetchingFirstPage = pageToFetch === 1;

  // Prevent redundant fetches
  if (store.isLoading || store.isLoadingMore) {
    if (isFetchingFirstPage) {
      const isHoldingNew = Boolean(options.isHoldingNew) && (queued?.options.isHoldingNew ?? true);
      queued = { sessionId, options: { isHoldingNew } };
    }
    return;
  }

  // If it's a new session, we need to clear the old photos immediately for a clean UI transition
  const initialState = isNewSession ? { ...$activePhotoSession.get(), photos: [], pendingPhotos: [], pinned: undefined, sessionId, page: 0, totalPages: 0 } : store;
  
  // Set the appropriate loading state
  if (isFetchingFirstPage) {
    $activePhotoSession.set({ ...initialState, isLoading: true, error: null });
  } else {
    $activePhotoSession.set({ ...initialState, isLoadingMore: true, error: null });
  }

  try {
    const { perPage } = store;
    // Refreshing only the first page would drop the photos below it
    const pagesToRefresh = isNewSession ? 1 : clamp(store.page, 1, MAX_PER_REQUEST / perPage);
    const response: PagedPhotoResponse = await fetchPhotosForSession(
      sessionId,
      pageToFetch,
      isFetchingFirstPage ? perPage * pagesToRefresh : perPage,
    );
    const current = $activePhotoSession.get();
    // The album was closed or changed while this was loading
    if (current.sessionId !== sessionId) {
      return;
    }

    const oldestFetched = last(response.items)?.created;
    // New photos push the last ones past what was asked for, but they are still in the album
    const pushedOut =
      isFetchingFirstPage && response.totalItems > response.items.length
        ? current.photos.filter(({ created }) => oldestFetched && created < oldestFetched)
        : [];
    const loaded = isFetchingFirstPage
      ? [...response.items, ...pushedOut]
      : uniqBy([...current.photos, ...response.items], 'id');
    const newestShown = maxBy(current.photos, 'created')?.created;
    const added = differenceBy(loaded, current.photos, 'id').filter(({ created }) => newestShown && created > newestShown);
    const isHolding = Boolean(options.isHoldingNew) || !isFetchingFirstPage;
    const pendingPhotos = isHolding ? uniqBy([...added, ...(isFetchingFirstPage ? [] : current.pendingPhotos)], 'id') : [];

    $activePhotoSession.set({
      ...current,
      photos: keepHeldLikes(differenceBy(loaded, pendingPhotos, 'id'), current.photos),
      pendingPhotos,
      isLoading: false,
      isLoadingMore: false,
      error: null,
      page: isFetchingFirstPage ? Math.max(current.page, 1) : response.page,
      totalPages: Math.ceil(response.totalItems / perPage),
      totalItems: response.totalItems,
      sessionSize: response.sessionSize,
      totalDeviceSessionsSize: response.totalDeviceSessionsSize,
      storageLimit: response.storageLimit,
      pinned: response.pinned,
    });

  } catch (e: any) {
    // The album was closed or changed while this was loading
    if ($activePhotoSession.get().sessionId !== sessionId) {
      return;
    }
    $activePhotoSession.set({ ...$activePhotoSession.get(), isLoading: false, isLoadingMore: false, error: e.message });
  }

  if (queued) {
    const next = queued;
    queued = null;
    await fetchPhotoSession(next.sessionId, 1, next.options);
  }
}

/**
 * Fetches the next page for the currently active photo session, if one exists.
 */
const fetchNextPageForActiveSession = async () => {
  const store = $activePhotoSession.get();
  
  // Exit if we're already loading or if there are no more pages
  if (store.isLoading || store.isLoadingMore || !store.sessionId || store.page >= store.totalPages) {
    return;
  }
  
  const nextPage = store.page + 1;
  await fetchPhotoSession(store.sessionId, nextPage);
}

/** Loads the rest of the album, for things that need every photo. */
const fetchAllPhotos = async (): Promise<PhotoRecord[]> => {
  while (true) {
    const { isLoading, isLoadingMore, page, totalPages, photos, error } = $activePhotoSession.get();
    if (error) {
      throw new Error(error);
    }
    if (isLoading || isLoadingMore) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    } else if (page >= totalPages) {
      return withoutDeleted(photos);
    } else {
      await fetchNextPageForActiveSession();
    }
  }
};

/** Adds the photos that were waiting to the ones on screen. */
const showPendingPhotos = () => {
  const store = $activePhotoSession.get();
  $activePhotoSession.set({ ...store, photos: uniqBy([...store.pendingPhotos, ...store.photos], 'id'), pendingPhotos: [] });
};

/** Shows a like right away, before the server confirms it. */
const changePhotoLikes = (photoId: string, change: 1 | -1) => {
  const store = $activePhotoSession.get();
  $activePhotoSession.set({
    ...store,
    photos: store.photos.map((photo) =>
      photo.id === photoId ? { ...photo, likes: Math.max(photo.likes + change, 0) } : photo,
    ),
  });
};

/** What the server counted, which includes everyone's likes. */
const setPhotoLikes = (photoId: string, likes: number) => {
  const store = $activePhotoSession.get();
  $activePhotoSession.set({
    ...store,
    photos: store.photos.map((photo) => (photo.id === photoId ? { ...photo, likes } : photo)),
  });
};

/** Shows the album's cover as it's going to be. */
const setPinnedPhotos = (sessionId: string, pinned: PhotoRecord[]) => {
  const store = $activePhotoSession.get();
  if (store.sessionId === sessionId) {
    $activePhotoSession.set({ ...store, pinned });
  }
};

/** Takes a deleted photo off the screen without waiting for the live update. */
const removePhoto = (photoId: string) => {
  const store = $activePhotoSession.get();
  if (!some(store.photos, { id: photoId })) {
    return;
  }
  $activePhotoSession.set({
    ...store,
    photos: reject(store.photos, { id: photoId }),
    totalItems: Math.max(store.totalItems - 1, 0),
  });
};

/**
 * Clears all photos from the store and resets relevant pagination data.
 */
const clearPhotos = () => {
  queued = null;
  const { sessionId, photos: loaded, page, totalItems: loadedTotal, totalDeviceSessionsSize, storageLimit, pinned } = $activePhotoSession.get();
  if (sessionId && page > 0) {
    const photos = withoutDeleted(loaded);
    const totalItems = loadedTotal - (loaded.length - photos.length);
    rememberPhotos(sessionId, { photos, totalItems, totalDeviceSessionsSize, storageLimit, pinned });
    setPhotoCount(sessionId, totalItems);
  }
  $activePhotoSession.set({
    ...$activePhotoSession.get(),
    photos: [],
    pendingPhotos: [],
    page: 0,
    totalPages: 0,
    totalItems: 0,
    sessionSize: 0,
    totalDeviceSessionsSize: 0,
    storageLimit: undefined,
    pinned: undefined,
    sessionId: null, // Optionally clear the sessionId if clearing photos implies no active session
    isLoading: false, // Ensure loading states are reset
    isLoadingMore: false,
    error: null,
  });
};


export { $activePhotoSession, $deletedPhotoIds, hidePhotos, unhidePhotos, fetchPhotoSession, fetchNextPageForActiveSession, fetchAllPhotos, showPendingPhotos, changePhotoLikes, setPhotoLikes, holdPhotoLikes, releasePhotoLikes, removePhoto, clearPhotos, rememberPhotos, forgetPhotos, getKnownPhotos, getKnownPins, setPinnedPhotos, showKnownPhotos, loadFirstImages, warmUpPhotos }; // Export the new method
export type { PhotoRecord, ActivePhotoSessionStore };
