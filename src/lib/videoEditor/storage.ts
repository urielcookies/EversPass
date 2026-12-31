import { compact, groupBy, mapValues, omit, orderBy, sumBy } from 'lodash-es';
import { convertProject, getVersionFor, isNewer, ProjectError } from './convertProject';
import type { Lut } from './cube';
import type { OwnFont } from './fonts';
import type { Cutout, Media, VideoProject } from './types';

// Its own database, so it never touches the photo editor's.
const DATABASE_NAME = 'everspass-video-editor';
/** Has to go up with the first change of the format, see STEPS in convertProject. */
const DATABASE_VERSION = 3;
const PROJECTS = 'projects';
const MEDIA = 'media';
const FILES = 'files';
const LUTS = 'luts';
const STORES = [PROJECTS, MEDIA, FILES, LUTS];

/** A copy of the file, or a link to the original where the browser allows it. */
interface StoredFile {
  id: string;
  file?: Blob;
  link?: FileSystemFileHandle;
  cutout?: Cutout;
  font?: OwnFont;
}

/** Cutouts are with the files, under the name of their project, so all of them can be found and deleted together. */
const getCutoutKey = (projectId: string, id = ''): string => `cutout:${projectId}:${id}`;
const getCutoutKeys = (projectId: string): IDBKeyRange => IDBKeyRange.bound(getCutoutKey(projectId), getCutoutKey(projectId, '\uffff'));

/** Fonts someone added are with the files too, because a store of their own would need a new database version. */
const getFontKey = (id = ''): string => `font:${id}`;

const openDatabase = (): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      STORES.filter((store) => !request.result.objectStoreNames.contains(store)).forEach((store) =>
        request.result.createObjectStore(store, { keyPath: 'id' }),
      );
    };
    request.onsuccess = () => resolve(request.result);
    // A newer version of the page raised the number
    request.onerror = () => reject(request.error?.name === 'VersionError' ? new ProjectError('newer', { cause: request.error }) : request.error);
  });

const runTransaction = async <T>(
  stores: string[],
  mode: IDBTransactionMode,
  run: (transaction: IDBTransaction) => IDBRequest<T> | void,
): Promise<T | undefined> => {
  const database = await openDatabase();
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const transaction = database.transaction(stores, mode);
      const request = run(transaction);
      transaction.oncomplete = () => resolve(request ? request.result : undefined);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
};

/** One that can't be opened is still in the list, so it can't look like it was deleted. */
const toListed = (saved: VideoProject): VideoProject => {
  try {
    return convertProject(saved);
  } catch (error) {
    return { ...saved, timeline: { shape: 'landscape', tracks: [], clips: [] }, problem: error instanceof ProjectError ? error.problem : 'broken' };
  }
};

export const listProjects = async (): Promise<VideoProject[]> => {
  const projects = await runTransaction<VideoProject[]>([PROJECTS], 'readonly', (transaction) =>
    transaction.objectStore(PROJECTS).getAll(),
  );
  return orderBy((projects ?? []).map(toListed), 'updatedAt', 'desc');
};

export const saveProject = async (project: VideoProject): Promise<void> => {
  await runTransaction([PROJECTS], 'readwrite', (transaction) => {
    transaction.objectStore(PROJECTS).put({ ...project, version: getVersionFor(project.timeline) });
  });
};

/** A late save must not bring back a project that was just deleted, or replace one that a newer version of the page saved. */
export const updateProject = async (id: string, changes: Partial<VideoProject>): Promise<void> => {
  let problem: unknown;
  await runTransaction([PROJECTS], 'readwrite', (transaction) => {
    const store = transaction.objectStore(PROJECTS);
    const request: IDBRequest<VideoProject | undefined> = store.get(id);
    request.onsuccess = () => {
      const saved = request.result;
      if (!saved) {
        return;
      }
      try {
        const next = { ...convertProject(saved), ...changes, updatedAt: Date.now() };
        store.put({ ...next, version: getVersionFor(next.timeline) });
      } catch (error) {
        problem = error;
        transaction.abort();
      }
    };
  }).catch((error: unknown) => {
    throw problem ?? error;
  });
};

export const listMedia = async (projectId: string): Promise<Media[]> => {
  const media = await runTransaction<Media[]>([MEDIA], 'readonly', (transaction) =>
    transaction.objectStore(MEDIA).getAll(),
  );
  return orderBy((media ?? []).filter((item) => item.projectId === projectId), 'id');
};

/** Someone took it out of the list. It only goes for good when the video closes, so undo can still bring its clips back. */
export type StoredMedia = Media & { isRemoved?: boolean };
export const isRemoved = (media: StoredMedia): boolean => media.isRemoved === true;

/** Deletes what was taken out of the list and isn't in the video. */
export const clearRemoved = async (projectId: string): Promise<void> => {
  const removed = (await listMedia(projectId)).filter(isRemoved);
  if (removed.length === 0) {
    return;
  }
  await runTransaction([PROJECTS, MEDIA, FILES], 'readwrite', (transaction) => {
    const request: IDBRequest<VideoProject | undefined> = transaction.objectStore(PROJECTS).get(projectId);
    request.onsuccess = () => {
      const saved = request.result && toListed(request.result);
      if (!saved || saved.problem) {
        return;
      }
      const { clips, styledFrom = [] } = saved.timeline;
      const used = new Set([...clips, ...styledFrom].map(({ mediaId }) => mediaId));
      removed.forEach((item) => {
        if (used.has(item.id)) {
          transaction.objectStore(MEDIA).put(omit(item, 'isRemoved'));
        } else {
          transaction.objectStore(MEDIA).delete(item.id);
          transaction.objectStore(FILES).delete(item.id);
        }
      });
    };
  });
};

export const saveMedia = async (media: Media): Promise<void> => {
  await runTransaction([MEDIA], 'readwrite', (transaction) => {
    transaction.objectStore(MEDIA).put(media);
  });
};

export const saveFile = async (id: string, file: Blob): Promise<void> => {
  await runTransaction([FILES], 'readwrite', (transaction) => {
    transaction.objectStore(FILES).put({ id, file } satisfies StoredFile);
  });
};

export const saveLink = async (id: string, link: FileSystemFileHandle): Promise<void> => {
  await runTransaction([FILES], 'readwrite', (transaction) => {
    transaction.objectStore(FILES).put({ id, link } satisfies StoredFile);
  });
};

export const deleteFile = async (id: string): Promise<void> => {
  await runTransaction([FILES], 'readwrite', (transaction) => {
    transaction.objectStore(FILES).delete(id);
  });
};

export const loadFile = (id: string): Promise<StoredFile | undefined> =>
  runTransaction<StoredFile | undefined>([FILES], 'readonly', (transaction) => transaction.objectStore(FILES).get(id));

export const saveCutout = async (projectId: string, cutout: Cutout): Promise<void> => {
  await runTransaction([FILES], 'readwrite', (transaction) => {
    transaction.objectStore(FILES).put({ id: getCutoutKey(projectId, cutout.id), cutout } satisfies StoredFile);
  });
};

export const listCutouts = async (projectId: string): Promise<Cutout[]> =>
  compact(((await runTransaction<StoredFile[]>([FILES], 'readonly', (transaction) => transaction.objectStore(FILES).getAll(getCutoutKeys(projectId)))) ?? []).map(({ cutout }) => cutout));

export const deleteCutouts = async (projectId: string, ids: string[]): Promise<void> => {
  await runTransaction([PROJECTS, FILES], 'readwrite', (transaction) => {
    const request: IDBRequest<VideoProject | undefined> = transaction.objectStore(PROJECTS).get(projectId);
    request.onsuccess = () => {
      if (request.result && isNewer(request.result)) {
        return;
      }
      ids.forEach((id) => transaction.objectStore(FILES).delete(getCutoutKey(projectId, id)));
    };
  });
};

/** Color tables of all projects. Their projects are written on them. */
export const listLuts = async (): Promise<Lut[]> =>
  orderBy((await runTransaction<Lut[]>([LUTS], 'readonly', (transaction) => transaction.objectStore(LUTS).getAll())) ?? [], ({ name }) => name.toLowerCase());

export const saveLut = async (lut: Lut): Promise<void> => {
  await runTransaction([LUTS], 'readwrite', (transaction) => {
    transaction.objectStore(LUTS).put(lut);
  });
};

export const deleteLut = async (id: string): Promise<void> => {
  await runTransaction([LUTS], 'readwrite', (transaction) => {
    transaction.objectStore(LUTS).delete(id);
  });
};

/** Fonts belong to the person too. */
export const listOwnFonts = async (): Promise<OwnFont[]> =>
  orderBy(
    compact(((await runTransaction<StoredFile[]>([FILES], 'readonly', (transaction) => transaction.objectStore(FILES).getAll(IDBKeyRange.bound(getFontKey(), getFontKey('\uffff'))))) ?? []).map(({ font }) => font)),
    ({ name }) => name.toLowerCase(),
  );

export const saveOwnFont = async (font: OwnFont): Promise<void> => {
  await runTransaction([FILES], 'readwrite', (transaction) => {
    transaction.objectStore(FILES).put({ id: getFontKey(font.id), font } satisfies StoredFile);
  });
};

export const deleteOwnFont = (id: string): Promise<void> => deleteFile(getFontKey(id));

export interface SpaceUsed {
  /** Everything a video keeps in this browser, in bytes. */
  total: number;
  /** The part that is copies of its clips. */
  copies: number;
}

/** How much room each video takes, by its id. */
export const measureProjects = async (): Promise<Record<string, SpaceUsed>> => {
  const [media, files] = await Promise.all([
    runTransaction<Media[]>([MEDIA], 'readonly', (transaction) => transaction.objectStore(MEDIA).getAll()),
    runTransaction<StoredFile[]>([FILES], 'readonly', (transaction) => transaction.objectStore(FILES).getAll()),
  ]);
  const sizes = new Map((files ?? []).map(({ id, file }) => [id, file?.size ?? 0]));
  const outlines = (files ?? []).filter(({ cutout }) => cutout);
  return mapValues(groupBy(media ?? [], 'projectId'), (items, projectId) => {
    const own = outlines.filter(({ id }) => id.startsWith(getCutoutKey(projectId)));
    const copies = sumBy(items, ({ id }) => sizes.get(id) ?? 0);
    return { copies, total: copies + sumBy(own, ({ cutout }) => cutout?.masks.length ?? 0) + sumBy(items, ({ strip, copy, peaks }) => (strip?.size ?? 0) + (copy?.size ?? 0) + (peaks?.length ?? 0)) };
  });
};

/** Removes the copies of a video's clips. The edits stay, and wait for the same files. */
export const removeCopies = async (projectId: string): Promise<void> => {
  const media = await listMedia(projectId);
  await runTransaction([FILES], 'readwrite', (transaction) => {
    const store = transaction.objectStore(FILES);
    media.forEach(({ id }) => {
      const request: IDBRequest<StoredFile | undefined> = store.get(id);
      request.onsuccess = () => {
        if (request.result?.file) {
          store.delete(id);
        }
      };
    });
  });
};

export const deleteProject = async (id: string): Promise<void> => {
  const media = await listMedia(id);
  await runTransaction([PROJECTS, MEDIA, FILES, LUTS], 'readwrite', (transaction) => {
    transaction.objectStore(PROJECTS).delete(id);
    transaction.objectStore(FILES).delete(getCutoutKeys(id));
    media.forEach((item) => {
      transaction.objectStore(MEDIA).delete(item.id);
      transaction.objectStore(FILES).delete(item.id);
    });
    // One after another, because color tables can be large
    const request = transaction.objectStore(LUTS).openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) {
        return;
      }
      const lut = cursor.value as Lut;
      const others = lut.projectIds?.filter((projectId) => projectId !== id);
      if (others?.length === 0) {
        cursor.delete();
      } else if (others && others.length !== lut.projectIds?.length) {
        cursor.update({ ...lut, projectIds: others });
      }
      cursor.continue();
    };
  });
};

export const isStorageFull = (error: unknown): boolean =>
  error instanceof DOMException && error.name === 'QuotaExceededError';

/** Asks the browser not to clear saved videos when space runs low. It may say no. */
export const protectStorage = async (): Promise<void> => {
  try {
    if (!(await navigator.storage.persisted())) {
      await navigator.storage.persist();
    }
  } catch {
    // Older browsers can't, and videos are still saved.
  }
};

/** Chrome and Edge always say this much is left, whatever the device really has. */
const MADE_UP_SPACE = 10 * 2 ** 30;

/** Bytes this browser still allows, or null when it won't say. */
export const getFreeSpace = async (): Promise<number | null> => {
  try {
    const { quota, usage = 0 } = await navigator.storage.estimate();
    return quota === undefined || quota - usage === MADE_UP_SPACE ? null : Math.max(0, quota - usage);
  } catch {
    return null;
  }
};
