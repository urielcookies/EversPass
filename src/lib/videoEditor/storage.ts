import { orderBy } from 'lodash-es';
import type { Media, VideoProject } from './types';

// Its own database, so it never touches the photo editor's.
const DATABASE_NAME = 'everspass-video-editor';
const DATABASE_VERSION = 1;
const PROJECTS = 'projects';
const MEDIA = 'media';
const FILES = 'files';
const STORES = [PROJECTS, MEDIA, FILES];

interface StoredFile {
  id: string;
  file: Blob;
}

const openDatabase = (): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      STORES.filter((store) => !request.result.objectStoreNames.contains(store)).forEach((store) =>
        request.result.createObjectStore(store, { keyPath: 'id' }),
      );
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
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

export const listProjects = async (): Promise<VideoProject[]> => {
  const projects = await runTransaction<VideoProject[]>([PROJECTS], 'readonly', (transaction) =>
    transaction.objectStore(PROJECTS).getAll(),
  );
  return orderBy(projects ?? [], 'updatedAt', 'desc');
};

export const saveProject = async (project: VideoProject): Promise<void> => {
  await runTransaction([PROJECTS], 'readwrite', (transaction) => {
    transaction.objectStore(PROJECTS).put(project);
  });
};

/** A late save must not bring back a project that was just deleted. */
export const updateProject = async (id: string, changes: Partial<VideoProject>): Promise<void> => {
  await runTransaction([PROJECTS], 'readwrite', (transaction) => {
    const store = transaction.objectStore(PROJECTS);
    const request: IDBRequest<VideoProject | undefined> = store.get(id);
    request.onsuccess = () => {
      if (request.result) {
        store.put({ ...request.result, ...changes, updatedAt: Date.now() });
      }
    };
  });
};

export const listMedia = async (projectId: string): Promise<Media[]> => {
  const media = await runTransaction<Media[]>([MEDIA], 'readonly', (transaction) =>
    transaction.objectStore(MEDIA).getAll(),
  );
  return orderBy((media ?? []).filter((item) => item.projectId === projectId), 'id');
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

export const loadFile = async (id: string): Promise<Blob | null> => {
  const stored = await runTransaction<StoredFile | undefined>([FILES], 'readonly', (transaction) =>
    transaction.objectStore(FILES).get(id),
  );
  return stored?.file ?? null;
};

export const deleteProject = async (id: string): Promise<void> => {
  const media = await listMedia(id);
  await runTransaction(STORES, 'readwrite', (transaction) => {
    transaction.objectStore(PROJECTS).delete(id);
    media.forEach((item) => {
      transaction.objectStore(MEDIA).delete(item.id);
      transaction.objectStore(FILES).delete(item.id);
    });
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

/** Bytes this browser still allows, or null when it won't say. */
export const getFreeSpace = async (): Promise<number | null> => {
  try {
    const { quota, usage } = await navigator.storage.estimate();
    return quota === undefined ? null : Math.max(0, quota - (usage ?? 0));
  } catch {
    return null;
  }
};
