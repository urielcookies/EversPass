import type { Preset } from './presets';
import {
  DEFAULT_ADJUSTMENTS,
  FULL_CROP,
  PLAIN_CAMERA,
  type Adjustments,
  type CameraSettings,
  type Crop,
  type Edits,
  type Mask,
  type Spot,
} from './types';

// Uses its own IndexedDB database so it never touches the localStorage data sessions rely on.
const DATABASE_NAME = 'everspass-editor';
const DATABASE_VERSION = 2;
const PROJECTS = 'projects';
const PHOTOS = 'photos';
const PRESETS = 'presets';
const STORES = [PROJECTS, PHOTOS, PRESETS];

export interface EditorProject {
  id: string;
  name: string;
  thumbnail: Blob;
  /** Missing on photos saved when thumbnails were too small to fill the photo library. */
  hasLargeThumbnail?: boolean;
  adjustments: Adjustments;
  /** Missing on photos saved before camera colors and lens fixes existed. */
  camera?: CameraSettings;
  /** Missing on photos saved before cropping existed. */
  crop?: Crop;
  /** Missing on photos saved before masks existed. */
  masks?: Mask[];
  /** Missing on photos saved before retouching existed. */
  spots?: Spot[];
  updatedAt: number;
}

export interface Look {
  id: string;
  adjustments: Adjustments;
}

export interface SavedPreset extends Preset {
  createdAt: number;
}

interface StoredPhoto {
  id: string;
  file: Blob;
}

const openDatabase = (): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      // Only adds what is missing, so upgrading keeps photos saved by an earlier version.
      STORES.filter((store) => !request.result.objectStoreNames.contains(store)).forEach((store) =>
        request.result.createObjectStore(store, { keyPath: 'id' }),
      );
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

const runTransaction = async <T>(
  mode: IDBTransactionMode,
  run: (transaction: IDBTransaction) => IDBRequest<T> | void,
): Promise<T | undefined> => {
  const database = await openDatabase();
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const transaction = database.transaction(STORES, mode);
      const request = run(transaction);
      transaction.oncomplete = () => resolve(request ? request.result : undefined);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
};

export const listProjects = async (): Promise<EditorProject[]> => {
  const projects = await runTransaction<EditorProject[]>('readonly', (transaction) =>
    transaction.objectStore(PROJECTS).getAll(),
  );
  // Ids start with the time a photo was added, so photos keep their place while being edited.
  return (projects ?? []).sort((a, b) => (a.id < b.id ? 1 : -1));
};

export const getEdits = (project: EditorProject): Edits => ({
  adjustments: { ...DEFAULT_ADJUSTMENTS, ...project.adjustments },
  camera: project.camera ?? PLAIN_CAMERA,
  crop: project.crop ?? FULL_CROP,
  masks: project.masks ?? [],
  spots: project.spots ?? [],
});

export const loadPhoto = async (id: string): Promise<Blob | null> => {
  const photo = await runTransaction<StoredPhoto | undefined>('readonly', (transaction) =>
    transaction.objectStore(PHOTOS).get(id),
  );
  return photo?.file ?? null;
};

export const createProject = async (project: EditorProject, file: Blob): Promise<void> => {
  await runTransaction('readwrite', (transaction) => {
    transaction.objectStore(PROJECTS).put(project);
    transaction.objectStore(PHOTOS).put({ id: project.id, file } satisfies StoredPhoto);
  });
};

export const saveEdits = async (id: string, edits: Edits): Promise<void> => {
  await runTransaction('readwrite', (transaction) => {
    const store = transaction.objectStore(PROJECTS);
    const request: IDBRequest<EditorProject | undefined> = store.get(id);
    request.onsuccess = () => {
      // A late save must not bring back a photo that was just removed.
      if (request.result) {
        store.put({ ...request.result, ...edits, updatedAt: Date.now() });
      }
    };
  });
};

export const saveLargeThumbnail = async (id: string, thumbnail: Blob): Promise<void> => {
  await runTransaction('readwrite', (transaction) => {
    const store = transaction.objectStore(PROJECTS);
    const request: IDBRequest<EditorProject | undefined> = store.get(id);
    request.onsuccess = () => {
      if (request.result) {
        store.put({ ...request.result, thumbnail, hasLargeThumbnail: true });
      }
    };
  });
};

/** Changes light and color on many photos at once, leaving their crops alone. */
export const saveLooks = async (looks: Look[]): Promise<void> => {
  await runTransaction('readwrite', (transaction) => {
    const store = transaction.objectStore(PROJECTS);
    looks.forEach(({ id, adjustments }) => {
      const request: IDBRequest<EditorProject | undefined> = store.get(id);
      request.onsuccess = () => {
        if (request.result) {
          store.put({ ...request.result, adjustments, updatedAt: Date.now() });
        }
      };
    });
  });
};

export const deleteProject = async (id: string): Promise<void> => {
  await runTransaction('readwrite', (transaction) => {
    transaction.objectStore(PROJECTS).delete(id);
    transaction.objectStore(PHOTOS).delete(id);
  });
};

export const listPresets = async (): Promise<SavedPreset[]> => {
  const presets = await runTransaction<SavedPreset[]>('readonly', (transaction) =>
    transaction.objectStore(PRESETS).getAll(),
  );
  // Presets saved before a tool existed have no value for it.
  return (presets ?? [])
    .map((preset) => ({ ...preset, adjustments: { ...DEFAULT_ADJUSTMENTS, ...preset.adjustments } }))
    .sort((a, b) => a.createdAt - b.createdAt);
};

export const savePreset = async (preset: SavedPreset): Promise<void> => {
  await runTransaction('readwrite', (transaction) => {
    transaction.objectStore(PRESETS).put(preset);
  });
};

export const deletePreset = async (id: string): Promise<void> => {
  await runTransaction('readwrite', (transaction) => {
    transaction.objectStore(PRESETS).delete(id);
  });
};
