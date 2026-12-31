import { atom } from 'nanostores';
import { clamp, find, last } from 'lodash-es';
import { getShareKey, rememberAlbumKeys } from '@/lib/access';
import { markFinished } from '@/lib/installSuggestion';
import { readSavedSession } from '@/lib/savedAlbums';
import { forgetUpload, getSavedUpload, getSavedUploads, getWaitingAlbumIds, saveUpload } from '@/lib/savedUploads';
import { loadPhotosFromBackend } from '@/services/fetchPhotosForSession';
import { noteStep } from '@/lib/report/lastSteps';
import { sendPhoto, type SendResult } from '@/services/upload-photos';

/**
 * Uploads run here instead of inside a window, so they go on while people look around the site.
 * Each photo is also saved in the browser until it's in the album, so closing the page only pauses it.
 */

export type FailReason = 'full' | 'refused' | 'gone' | 'broken' | 'unreadable';

export interface PhotoUpload {
  id: string;
  albumId: string;
  name: string;
  size: number;
  status: 'waiting' | 'sending' | 'done' | 'failed';
  reason?: FailReason;
  /** A small copy to show until the album's own copy is there. */
  previewUrl?: string;
  ratio?: number;
  isVideo: boolean;
  /** Photos added together are counted together. */
  batch: number;
  addedAt: string;
  expiresAt: number;
  order: number;
  recordId?: string;
  /** It was in the album before it was added. */
  wasThere?: boolean;
  /** The album showed it already, so if it's missing later it was deleted. */
  isInAlbum?: boolean;
}

interface UploadsStore {
  items: PhotoUpload[];
  /** The internet or the server is away. It keeps trying. */
  isWaiting: boolean;
}

export const $uploads = atom<UploadsStore>({ items: [], isWaiting: false });
/** How much of the photo being sent has gone, from 0 to 1. Apart, because it changes many times a second. */
export const $sentShare = atom(0);

const RETRY_DELAYS = [2000, 5000, 10000, 20000, 30000];
const MAX_BROKEN_TRIES = 3;
/** Without any progress for this long, the connection is dead even if the phone hasn't noticed. */
const STALLED_MS = 45_000;
/** Once it's all sent, it still has to be saved, and a long video takes longer than a photo. */
const SAVING_MS = 30_000;
const SAVING_MS_PER_MB = 1000;
const MOST_SAVING_MS = 5 * 60_000;
/** Longer with every try, so a slow connection isn't cut off at the same point each time. */
const getSavingTime = (size: number, tries: number): number =>
  Math.min((SAVING_MS + (size / 1024 ** 2) * SAVING_MS_PER_MB) * 2 ** tries, MOST_SAVING_MS);
/** After coming back from another app, a dead connection shows sooner. */
const RETURN_GRACE_MS = 10_000;
const PREVIEW_WIDTH = 720;
const VIDEO_PREVIEW_MS = 5000;
const MOST_PER_PAGE = 500;

const files = new Map<string, Blob>();
const releases = new Map<string, () => void>();
const unsavedIds = new Set<string>();
let isRunning = false;
let batch = 0;
let order = Date.now();
let wakeUp: (() => void) | null = null;
let sending: { id: string; controller: AbortController; lastMoveAt: number; isAllSent: boolean } | null = null;
let screenLock: WakeLockSentinel | null = null;

const change = (id: string, changes: Partial<PhotoUpload>): void => {
  const store = $uploads.get();
  $uploads.set({ ...store, items: store.items.map((item) => (item.id === id ? { ...item, ...changes } : item)) });
};

const setWaiting = (isWaiting: boolean): void => {
  const store = $uploads.get();
  if (store.isWaiting !== isWaiting) {
    $uploads.set({ ...store, isWaiting });
  }
};

export const isActive = ({ status }: PhotoUpload): boolean => status === 'waiting' || status === 'sending';
const hasActive = (): boolean => $uploads.get().items.some(isActive);

/** Missing on pages opened by a plain address, like a phone on the same network. */
const createId = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');

const drawPreview = async (source: ImageBitmap | HTMLVideoElement, width: number, height: number): Promise<Blob | null> => {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(Math.min(width, PREVIEW_WIDTH));
  canvas.height = Math.round((canvas.width / width) * height);
  canvas.getContext('2d')?.drawImage(source, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82));
};

const previewVideo = async (file: File): Promise<PhotoPreview> => {
  const video = document.createElement('video');
  const url = URL.createObjectURL(file);
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(reject, VIDEO_PREVIEW_MS);
      video.onseeked = () => {
        clearTimeout(timer);
        resolve();
      };
      video.onerror = reject;
      video.onloadedmetadata = () => {
        video.currentTime = Math.min(0.1, video.duration / 2 || 0.1);
      };
      video.muted = true;
      video.playsInline = true;
      video.preload = 'auto';
      video.src = url;
      video.load();
    });
    const { videoWidth, videoHeight } = video;
    return { blob: await drawPreview(video, videoWidth, videoHeight), ratio: videoWidth / videoHeight };
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
};

export interface PhotoPreview {
  blob: Blob | null;
  ratio?: number;
}

const previews = new WeakMap<Blob, Promise<PhotoPreview>>();
let lastPreview: Promise<unknown> = Promise.resolve();

/** Makes the small copy one photo at a time, because many full photos at once can crash a phone's browser. */
export const getPreview = (file: File): Promise<PhotoPreview> => {
  const known = previews.get(file);
  if (known) {
    return known;
  }
  const make = async (): Promise<PhotoPreview> => {
    try {
      if (file.type.startsWith('video/')) {
        return await previewVideo(file);
      }
      const bitmap = await createImageBitmap(file, { resizeWidth: PREVIEW_WIDTH, resizeQuality: 'medium' });
      const { width, height } = bitmap;
      const blob = await drawPreview(bitmap, width, height);
      bitmap.close();
      return { blob, ratio: width / height };
    } catch {
      // Some kinds of photos can't be shown here, but they still upload fine
      return { blob: null };
    }
  };
  const preview = lastPreview.then(make);
  lastPreview = preview;
  previews.set(file, preview);
  return preview;
};

/** Keeps a second tab from sending the same photo. The browser lets go of it when this tab closes. */
const claim = (id: string): Promise<boolean> =>
  new Promise((resolve) => {
    if (!navigator.locks) {
      resolve(true);
      return;
    }
    navigator.locks
      .request(`everspass-upload-${id}`, { ifAvailable: true }, (lock) => {
        resolve(lock !== null);
        return lock ? new Promise<void>((release) => releases.set(id, release)) : undefined;
      })
      .catch(() => resolve(true));
  });

const letGo = (id: string): void => {
  files.delete(id);
  unsavedIds.delete(id);
  releases.get(id)?.();
  releases.delete(id);
  forgetUpload(id).catch(() => {});
};

const save = async (item: PhotoUpload, file: Blob, preview: Blob | null, ratio?: number): Promise<void> => {
  const { id, albumId, name, expiresAt } = item;
  try {
    await saveUpload({ id, albumId, name, file, preview, ratio, expiresAt, order: item.order });
    unsavedIds.delete(id);
  } catch (error) {
    // No room left on the phone. It still uploads, as long as the page stays open.
    console.error('Could not save a photo for later:', error);
  }
  // It can finish or be stopped while it was still being saved
  if (!files.has(id)) {
    forgetUpload(id).catch(() => {});
  }
};

/** The copy in the browser is still there when the phone took back the original. */
const getReadableFile = async (id: string): Promise<Blob | null> => {
  const candidates = [files.get(id), (await getSavedUpload(id).catch(() => undefined))?.file];
  for (const file of candidates) {
    try {
      await file?.slice(0, 1).arrayBuffer();
      if (file) {
        return file;
      }
    } catch {
      // Tries the other copy
    }
  }
  return null;
};

/** Two guests can have different photos with the same name, and the album only takes a name once. */
const isSamePhoto = async (item: PhotoUpload, recordId?: string): Promise<{ isSame: boolean; recordId?: string }> => {
  for (let page = 1; ; page += 1) {
    const { items, totalItems } = await loadPhotosFromBackend(item.albumId, page, MOST_PER_PAGE);
    const existing = items.find(({ id, originalFilename }) => id === recordId || originalFilename === item.name);
    if (existing) {
      return { isSame: existing.size === item.size, recordId: existing.id };
    }
    if (items.length === 0 || page * MOST_PER_PAGE >= totalItems) {
      return { isSame: true, recordId };
    }
  }
};

/** Always the same new name for the same photo, so trying again can't add it twice. */
const addSizeToName = ({ name, size }: PhotoUpload): string => {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? `${name.slice(0, dot)}-${size}${name.slice(dot)}` : `${name}-${size}`;
};

const pause = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    wakeUp = () => {
      clearTimeout(timer);
      resolve();
    };
  });

const send = async (item: PhotoUpload, file: Blob, tries: number): Promise<SendResult> => {
  const controller = new AbortController();
  const current = { id: item.id, controller, lastMoveAt: Date.now(), isAllSent: false };
  sending = current;
  $sentShare.set(0);
  const watch = setInterval(() => {
    if (Date.now() - current.lastMoveAt > (current.isAllSent ? getSavingTime(file.size, tries) : STALLED_MS)) {
      controller.abort();
    }
  }, 2000);
  try {
    return await sendPhoto({
      sessionId: item.albumId,
      file,
      name: item.name,
      signal: controller.signal,
      onSent: (bytes) => {
        current.lastMoveAt = Date.now();
        current.isAllSent = bytes >= file.size;
        // Still being saved after it's all sent, so it isn't done yet
        $sentShare.set(clamp(bytes / Math.max(file.size, 1), 0, 0.95));
        setWaiting(false);
      },
    });
  } finally {
    clearInterval(watch);
    sending = null;
  }
};

const fail = (id: string, reason: FailReason): void => {
  noteStep('a photo failed to upload');
  change(id, { status: 'failed', reason });
  // These can't work later either, so they shouldn't come back with the next visit
  if (reason !== 'broken') {
    forgetUpload(id).catch(() => {});
  }
};

/** Stays with one photo until it's in the album, refused, or stopped. */
const uploadOne = async (id: string): Promise<void> => {
  let awayTries = 0;
  let brokenTries = 0;
  let hasTried = false;
  while (true) {
    const item = find($uploads.get().items, { id });
    if (!item || !isActive(item)) {
      return;
    }
    const file = await getReadableFile(id);
    if (!file) {
      fail(id, 'unreadable');
      return;
    }
    change(id, { status: 'sending' });
    let result = await send(item, file, awayTries);
    // Stopped while it was on its way
    if (!find($uploads.get().items, { id })) {
      return;
    }
    if (result.status === 'exists') {
      try {
        const { isSame, recordId } = await isSamePhoto(item, result.recordId);
        if (!isSame) {
          change(id, { name: addSizeToName(item) });
          continue;
        }
        result = { status: 'exists', recordId };
      } catch {
        result = { status: 'unreachable' };
      }
    }
    if (result.status === 'added' || result.status === 'exists') {
      setWaiting(false);
      markFinished();
      change(id, { status: 'done', recordId: result.recordId, wasThere: result.status === 'exists' && !hasTried });
      letGo(id);
      return;
    }
    hasTried = true;
    if (result.status === 'unreachable') {
      setWaiting(true);
      await pause(RETRY_DELAYS[Math.min(awayTries, RETRY_DELAYS.length - 1)]);
      awayTries += 1;
    } else if (result.status === 'broken' && brokenTries < MAX_BROKEN_TRIES - 1) {
      brokenTries += 1;
      await pause(RETRY_DELAYS[0]);
    } else {
      setWaiting(false);
      fail(id, result.status);
      return;
    }
  }
};

const keepScreenOn = async (): Promise<void> => {
  if (!isRunning || document.visibilityState !== 'visible' || (screenLock && !screenLock.released)) {
    return;
  }
  try {
    screenLock = await navigator.wakeLock?.request('screen') ?? null;
    if (!isRunning) {
      await screenLock?.release();
    }
  } catch {
    // Phones low on battery refuse, and the upload works without it
  }
};

const run = async (): Promise<void> => {
  if (isRunning) {
    return;
  }
  isRunning = true;
  void keepScreenOn();
  try {
    for (let next = $uploads.get().items.find(isActive); next; next = $uploads.get().items.find(isActive)) {
      await uploadOne(next.id);
    }
  } finally {
    isRunning = false;
    setWaiting(false);
    void screenLock?.release().catch(() => {});
    screenLock = null;
  }
};

const startBatch = (): number => {
  if (!hasActive()) {
    batch += 1;
  }
  return batch;
};

export const addUploads = (albumId: string, expiresAt: string, picked: File[]): void => {
  noteStep('added photos');
  const currentBatch = startBatch();
  const added = picked.map((file): PhotoUpload => {
    order += 1;
    return {
      id: createId(),
      albumId,
      name: file.name,
      size: file.size,
      status: 'waiting',
      isVideo: file.type.startsWith('video/'),
      batch: currentBatch,
      addedAt: new Date().toISOString(),
      expiresAt: new Date(expiresAt).getTime(),
      order,
    };
  });
  added.forEach(({ id }, index) => {
    files.set(id, picked[index]);
    unsavedIds.add(id);
    void claim(id);
  });
  const store = $uploads.get();
  $uploads.set({ ...store, items: [...store.items, ...added] });
  void run();

  void (async () => {
    // Saved first without pictures, since closing the page can come at any moment
    for (const [index, item] of added.entries()) {
      if (files.has(item.id)) {
        await save(item, picked[index], null);
      }
    }
    for (const [index, item] of added.entries()) {
      const { blob, ratio } = await getPreview(picked[index]);
      if (find($uploads.get().items, { id: item.id })) {
        change(item.id, { ratio, previewUrl: blob ? URL.createObjectURL(blob) : undefined });
      }
      if (blob && files.has(item.id)) {
        await save(item, picked[index], blob, ratio);
      }
    }
  })();
};

/** Picks up what was left from an earlier visit to this album. */
export const resumeUploads = async (albumId: string): Promise<void> => {
  const saved = await getSavedUploads(albumId).catch(() => []);
  for (const { id, name, file, preview, ratio, expiresAt, order: savedOrder } of saved) {
    const isKnown = () => Boolean(find($uploads.get().items, { id }));
    // The other tab can have finished it since the list was read
    if (isKnown() || !(await claim(id)) || isKnown()) {
      continue;
    }
    if (!(await getSavedUpload(id).catch(() => undefined))) {
      releases.get(id)?.();
      continue;
    }
    files.set(id, file);
    const store = $uploads.get();
    const item: PhotoUpload = {
      id,
      albumId,
      name,
      size: file.size,
      status: 'waiting',
      isVideo: file.type.startsWith('video/'),
      batch: startBatch(),
      addedAt: new Date().toISOString(),
      expiresAt,
      order: savedOrder,
      ratio,
      previewUrl: preview ? URL.createObjectURL(preview) : undefined,
    };
    $uploads.set({ ...store, items: [...store.items, item] });
  }
  void run();
};

/** Goes on with every album, also when none of them is open. */
export const resumeAllUploads = async (): Promise<void> => {
  for (const albumId of await getWaitingAlbumIds().catch(() => [])) {
    const record = await readSavedSession(albumId);
    if (record && !getShareKey(albumId, record.access ?? 'VIEWER')) {
      rememberAlbumKeys(record);
    }
    // Without a key it would be refused, so it waits until the album is opened
    if (record) {
      await resumeUploads(albumId);
    }
  }
};

export const retryUploads = (ids: string[]): void => {
  noteStep('tried the upload again');
  const nextBatch = startBatch();
  ids.forEach((id) => change(id, { status: 'waiting', reason: undefined, batch: nextBatch }));
  void run();
};

const removeItems = (removed: PhotoUpload[]): void => {
  const store = $uploads.get();
  $uploads.set({ ...store, items: store.items.filter((item) => !removed.includes(item)) });
  removed.forEach(({ id, previewUrl }) => {
    letGo(id);
    if (sending?.id === id) {
      sending.controller.abort();
    }
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
    }
  });
};

export const removeUpload = (id: string): void => removeItems($uploads.get().items.filter((item) => item.id === id));

/** Photos that already made it stay in the album. */
export const stopUploads = (albumId: string): void => {
  removeItems($uploads.get().items.filter((item) => item.albumId === albumId && isActive(item)));
  wakeUp?.();
};

export const markInAlbum = (recordIds: Set<string>): void => {
  const store = $uploads.get();
  const isNew = ({ recordId, isInAlbum }: PhotoUpload) => Boolean(recordId && !isInAlbum && recordIds.has(recordId));
  if (store.items.some(isNew)) {
    $uploads.set({ ...store, items: store.items.map((item) => (isNew(item) ? { ...item, isInAlbum: true } : item)) });
  }
};

/** Photos added together last, for the message about them. */
export const getLastBatch = (items: PhotoUpload[], albumId: string): PhotoUpload[] => {
  const inAlbum = items.filter((item) => item.albumId === albumId);
  return inAlbum.filter((item) => item.batch === last(inAlbum)?.batch || isActive(item));
};

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => wakeUp?.());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      wakeUp?.();
      if (sending && !sending.isAllSent) {
        sending.lastMoveAt = Date.now() - STALLED_MS + RETURN_GRACE_MS;
      }
      void keepScreenOn();
    }
  });
  // Saved photos go on by themselves later. Only the ones that couldn't be saved would be lost.
  window.addEventListener('beforeunload', (event) => {
    // The tabs ask too, but changing tabs doesn't close the page
    if (event.isTrusted && unsavedIds.size > 0 && hasActive()) {
      event.preventDefault();
    }
  });
}
