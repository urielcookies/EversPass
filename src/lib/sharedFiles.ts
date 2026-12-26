// Photos sent here from the phone's Share menu. The worker in public/sw.js puts them in, and the place they were
// meant for takes them out.
const DATABASE_NAME = 'everspass-shared';
const DATABASE_VERSION = 1;
const FILES = 'files';
const KEY = 'pending';
/** After this, someone has moved on to something else. */
const MAX_AGE_MS = 15 * 60 * 1000;
const TARGET_KEY = 'everspass-shared-target';

interface SharedFiles {
  files: File[];
  sharedAt: number;
}

const openDatabase = (): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(FILES);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

const runTransaction = async <T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
  const database = await openDatabase();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction(FILES, mode);
      const request = run(transaction.objectStore(FILES));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
};

export const forgetSharedFiles = async (): Promise<void> => {
  sessionStorage.removeItem(TARGET_KEY);
  await runTransaction('readwrite', (store) => store.delete(KEY)).catch(() => {});
};

export const readSharedFiles = async (): Promise<File[]> => {
  try {
    const shared = await runTransaction('readonly', (store) => store.get(KEY) as IDBRequest<SharedFiles | undefined>);
    if (shared && Date.now() - shared.sharedAt > MAX_AGE_MS) {
      await forgetSharedFiles();
      return [];
    }
    return shared?.files ?? [];
  } catch {
    return [];
  }
};

export const sendSharedFilesToEditor = (): void => sessionStorage.setItem(TARGET_KEY, 'editor');

/** Only answers once, and only where they were meant to go. */
export const takeSharedFiles = async (place: 'album' | 'editor'): Promise<File[]> => {
  if ((sessionStorage.getItem(TARGET_KEY) ?? 'album') !== place) {
    return [];
  }
  const files = await readSharedFiles();
  if (files.length > 0) {
    await forgetSharedFiles();
  }
  return files;
};
