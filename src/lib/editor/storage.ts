import type { LutTable } from '@/lib/videoEditor/cube';
import { keepPhotoLut } from './photoLuts';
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
const DATABASE_VERSION = 3;
const PROJECTS = 'projects';
const PHOTOS = 'photos';
const PRESETS = 'presets';
const FOLDERS = 'folders';
const STORES = [PROJECTS, PHOTOS, PRESETS, FOLDERS];

/** What photos are organized by. Photos from before this existed have none of it. */
export interface PhotoDetails {
  isFavorite?: boolean;
  /** From 1 to 5, or 0 for none. */
  rating?: number;
  folderId?: string;
  /** Null for photos that don't say. */
  takenAt?: number | null;
  /** Width divided by height, before cropping. */
  ratio?: number;
}

export interface Folder {
  id: string;
  name: string;
}

/** One way of editing a photo. The photo itself is shared by all of its versions. */
export interface PhotoVersion {
  id: string;
  /** Counts up and is never reused, so a version keeps its name when others are deleted. */
  number: number;
  /** Out of date for the version being edited, whose edits are the project's own. */
  edits: Edits;
  /** How it looked when it was last left. */
  picture?: Blob;
}

export interface EditorProject extends PhotoDetails {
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
  /** Missing until a second version is made. */
  versions?: PhotoVersion[];
  /** The version being edited. */
  versionId?: string;
  updatedAt: number;
}

export interface Look {
  id: string;
  adjustments: Adjustments;
}

export interface SavedPreset extends Preset {
  createdAt: number;
  /** The colors of an imported LUT, which its own adjustments name. */
  table?: LutTable;
  /** Deleted while a photo still uses its table. */
  isHidden?: boolean;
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

/** Safari can stop reading a saved picture once its photo is saved again, until the page is reloaded. So each one is kept. */
const keptThumbnails = new Map<string, Blob>();

const keepThumbnail = async (project: EditorProject): Promise<EditorProject> => {
  const { id, thumbnail } = project;
  try {
    let kept = keptThumbnails.get(id);
    // Another tab can have saved a new one
    if (kept?.size !== thumbnail.size) {
      kept = new Blob([await thumbnail.arrayBuffer()], { type: thumbnail.type });
      keptThumbnails.set(id, kept);
    }
    return { ...project, thumbnail: kept };
  } catch {
    return project;
  }
};

export const listProjects = async (): Promise<EditorProject[]> => {
  const projects = await runTransaction<EditorProject[]>('readonly', (transaction) =>
    transaction.objectStore(PROJECTS).getAll(),
  );
  // Ids start with the time a photo was added, so photos keep their place while being edited.
  return (await Promise.all((projects ?? []).map(keepThumbnail))).sort((a, b) => (a.id < b.id ? 1 : -1));
};

export const getEdits = (project: EditorProject): Edits => ({
  adjustments: { ...DEFAULT_ADJUSTMENTS, ...project.adjustments },
  camera: project.camera ?? PLAIN_CAMERA,
  crop: { ...FULL_CROP, ...project.crop },
  masks: project.masks ?? [],
  spots: project.spots ?? [],
});

export const loadProject = (id: string): Promise<EditorProject | undefined> =>
  runTransaction<EditorProject | undefined>('readonly', (transaction) => transaction.objectStore(PROJECTS).get(id));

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

export const saveVersions = async (
  id: string,
  changes: Required<Pick<EditorProject, 'versions' | 'versionId'>> & Edits,
): Promise<void> => {
  await runTransaction('readwrite', (transaction) => {
    const store = transaction.objectStore(PROJECTS);
    const request: IDBRequest<EditorProject | undefined> = store.get(id);
    request.onsuccess = () => {
      if (request.result) {
        store.put({ ...request.result, ...changes, updatedAt: Date.now() });
      }
    };
  });
};

export const saveDetails = async (changes: { id: string; details: PhotoDetails }[]): Promise<void> => {
  await runTransaction('readwrite', (transaction) => {
    const store = transaction.objectStore(PROJECTS);
    changes.forEach(({ id, details }) => {
      const request: IDBRequest<EditorProject | undefined> = store.get(id);
      request.onsuccess = () => {
        if (request.result) {
          store.put({ ...request.result, ...details });
        }
      };
    });
  });
};

/** Asks the browser not to clear saved photos when space runs low. It may say no. */
export const protectStorage = async (): Promise<void> => {
  try {
    if (!(await navigator.storage.persisted())) {
      await navigator.storage.persist();
    }
  } catch {
    // Older browsers can't, and photos are still saved.
  }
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
  keptThumbnails.set(id, thumbnail);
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
  keptThumbnails.delete(id);
};

export const listPresets = async (): Promise<SavedPreset[]> => {
  const presets = await runTransaction<SavedPreset[]>('readonly', (transaction) =>
    transaction.objectStore(PRESETS).getAll(),
  );
  // Presets saved before a tool existed have no value for it.
  (presets ?? []).forEach(({ id, table }) => table && keepPhotoLut(id, table));
  return (presets ?? [])
    .filter(({ isHidden }) => !isHidden)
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
    const store = transaction.objectStore(PRESETS);
    const request: IDBRequest<SavedPreset[]> = store.getAll();
    request.onsuccess = () => {
      const preset = request.result.find((item) => item.id === id);
      if (!preset?.table) {
        store.delete(id);
        return;
      }
      const photos: IDBRequest<EditorProject[]> = transaction.objectStore(PROJECTS).getAll();
      photos.onsuccess = () => {
        const isUsed =
          request.result.some((item) => item.id !== id && item.adjustments.lut === id) ||
          photos.result.some(({ adjustments, versions = [] }) => [adjustments, ...versions.map(({ edits }) => edits.adjustments)].some(({ lut }) => lut === id));
        if (isUsed) {
          store.put({ ...preset, isHidden: true });
        } else {
          store.delete(id);
        }
      };
    };
  });
};

export const listFolders = async (): Promise<Folder[]> => {
  const folders = await runTransaction<Folder[]>('readonly', (transaction) =>
    transaction.objectStore(FOLDERS).getAll(),
  );
  return (folders ?? []).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
};

export const saveFolder = async (folder: Folder): Promise<void> => {
  await runTransaction('readwrite', (transaction) => {
    transaction.objectStore(FOLDERS).put(folder);
  });
};

/** The photos inside stay saved, without a folder. */
export const deleteFolder = async (id: string): Promise<void> => {
  await runTransaction('readwrite', (transaction) => {
    transaction.objectStore(FOLDERS).delete(id);
    const request = transaction.objectStore(PROJECTS).openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) {
        return;
      }
      const project = cursor.value as EditorProject;
      if (project.folderId === id) {
        cursor.update({ ...project, folderId: undefined });
      }
      cursor.continue();
    };
  });
};
