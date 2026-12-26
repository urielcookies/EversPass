// Photos waiting to be uploaded, kept in this browser so an upload can go on after the page was closed.
// Uses its own IndexedDB database so it never touches the editor's photos or the data albums rely on.
const DATABASE_NAME = 'everspass-uploads';
const DATABASE_VERSION = 1;
const UPLOADS = 'uploads';

export interface SavedUpload {
  id: string;
  albumId: string;
  name: string;
  file: Blob;
  preview: Blob | null;
  ratio?: number;
  /** When the album deletes itself, as a time in milliseconds. */
  expiresAt: number;
  /** Photos are sent in the order they were picked. */
  order: number;
}

const openDatabase = (): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(UPLOADS, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

const runTransaction = async <T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
  const database = await openDatabase();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction(UPLOADS, mode);
      const request = run(transaction.objectStore(UPLOADS));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
};

export const saveUpload = async (upload: SavedUpload): Promise<void> => {
  await runTransaction('readwrite', (store) => store.put(upload));
};

export const forgetUpload = async (id: string): Promise<void> => {
  await runTransaction('readwrite', (store) => store.delete(id));
};

export const getSavedUpload = (id: string): Promise<SavedUpload | undefined> =>
  runTransaction('readonly', (store) => store.get(id) as IDBRequest<SavedUpload | undefined>);

/** Albums with photos that still have to be sent. */
export const getWaitingAlbumIds = async (): Promise<string[]> => {
  const all = await runTransaction('readonly', (store) => store.getAll() as IDBRequest<SavedUpload[]>);
  return [...new Set(all.filter(({ expiresAt }) => expiresAt > Date.now()).map(({ albumId }) => albumId))];
};

/** Also clears out what was left for albums that already deleted themselves. */
export const getSavedUploads = async (albumId: string): Promise<SavedUpload[]> => {
  const all = await runTransaction('readonly', (store) => store.getAll() as IDBRequest<SavedUpload[]>);
  const expired = all.filter(({ expiresAt }) => expiresAt < Date.now());
  await Promise.all(expired.map(({ id }) => forgetUpload(id)));
  return all
    .filter((upload) => upload.albumId === albumId && !expired.includes(upload))
    .sort((a, b) => a.order - b.order);
};
