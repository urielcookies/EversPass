import { atom } from 'nanostores';
import { some } from 'lodash-es';
import { rememberAlbums } from '@/lib/knownAlbums';
import { saveSession } from '@/lib/savedAlbums';
import { createSession } from '@/services/createSession';
import { loadSessionsByDeviceId, type SessionRecord } from '@/services/loadSessions';

interface SessionsStore {
  sessions: SessionRecord[];
  isLoading: boolean;
  error: string | null;
  deviceId: string | null;
  page: number;
  totalPages: number;
  hasMore: boolean;
}

const $sessions = atom<SessionsStore>({
  sessions: [],
  isLoading: false,
  error: null,
  deviceId: null,
  page: 1,
  totalPages: 1,
  hasMore: false,
});

$sessions.subscribe(({ deviceId, sessions }) => {
  if (deviceId) {
    rememberAlbums(deviceId, sessions);
  }
});

/** Stands in for the real ID in the address while an album is being created. */
const NEW_ALBUM_ID = 'new';
const ALBUM_LIFETIME_MS = 24 * 60 * 60 * 1000;

interface NewAlbum {
  /** What is known before the backend answers, to show the album right away. */
  draft: SessionRecord;
  /** Empty when it couldn't be created. */
  creation: Promise<SessionRecord | null>;
  retry: () => void;
}

let newAlbum: NewAlbum | null = null;
/** Finished while the list was loading, so the list can come back without it. */
let lateSession: SessionRecord | null = null;

/** Already in the list when going back to it. */
const addToList = (session: SessionRecord): void => {
  void saveSession(session);
  const store = $sessions.get();
  if (store.isLoading) {
    lateSession = session;
  }
  if (!store.deviceId && session.device_id) {
    // Someone's first album, made before there was a list to load
    rememberAlbums(session.device_id, [session]);
  }
  if (store.deviceId && !store.hasMore && !some(store.sessions, { id: session.id })) {
    $sessions.set({ ...store, sessions: [...store.sessions, session] });
  }
};

/** Starts creating an album without waiting for it, so its page can open in the meantime. */
const startNewAlbum = (deviceId: string, name: string): void => {
  const create = async (): Promise<SessionRecord | null> => {
    const response = await createSession({ device_id: deviceId, name });
    if (!response?.data?.id) {
      return null;
    }
    addToList(response.data);
    return response.data;
  };
  const now = new Date().toISOString();
  const album: NewAlbum = {
    draft: {
      id: NEW_ALBUM_ID,
      created: now,
      updated: now,
      device_id: deviceId,
      name,
      expires_at: new Date(Date.now() + ALBUM_LIFETIME_MS).toISOString(),
      total_photos_bytes: 0,
      total_photos: 0,
      access: 'OWNER',
      is_mine: true,
      editor_key: null,
      owner_key: null,
    },
    creation: create(),
    retry: () => {
      album.creation = create();
    },
  };
  newAlbum = album;
};

/** Only answers once, so going back to that address later doesn't show an old album. */
const takeNewAlbum = (): NewAlbum | null => {
  const album = newAlbum;
  newAlbum = null;
  return album;
};

/** An album made on this page, which opens without asking the backend for it again. */
let createdSession: SessionRecord | null = null;

const rememberCreatedSession = (session: SessionRecord): void => {
  createdSession = session;
};

/** Only answers once. After that, the album can have photos. */
const takeCreatedSession = (sessionId: string): SessionRecord | null => {
  const session = createdSession?.id === sessionId ? createdSession : null;
  createdSession = null;
  if (session) {
    addToList(session);
  }
  return session;
};

/** Keeps the list right after photos were added or deleted, until it loads again. */
const setPhotoCount = (sessionId: string, count: number): void => {
  const store = $sessions.get();
  if (some(store.sessions, ({ id, total_photos }) => id === sessionId && total_photos !== count)) {
    $sessions.set({
      ...store,
      sessions: store.sessions.map((session) => (session.id === sessionId ? { ...session, total_photos: count } : session)),
    });
  }
};

const fetchSessions = async (
  deviceId: string,
  page = 1,
  perPage = 10,
  forceRefresh = false
) => {
  const store = $sessions.get();

  const isDataValid = store.deviceId === deviceId && store.sessions.length > 0;

  if (store.isLoading) return;
  if (!forceRefresh && isDataValid && page === store.page) return;

  $sessions.set({ ...store, isLoading: true, error: null });

  try {
    const { items, total_pages } = await loadSessionsByDeviceId(deviceId, page, perPage);
    const loaded = page === 1 ? items : [...store.sessions, ...items];
    const isMissingLate = lateSession && page >= total_pages && !some(loaded, { id: lateSession.id });
    const mergedSessions = lateSession && isMissingLate ? [...loaded, lateSession] : loaded;
    lateSession = null;

    $sessions.set({
      sessions: mergedSessions,
      isLoading: false,
      error: null,
      deviceId,
      page,
      totalPages: total_pages,
      hasMore: page < total_pages
    });
  } catch (e: any) {
    $sessions.set({ ...store, isLoading: false, error: e.message });
  }
};

export { $sessions, NEW_ALBUM_ID, fetchSessions, rememberCreatedSession, setPhotoCount, startNewAlbum, takeCreatedSession, takeNewAlbum };
export type { NewAlbum, SessionRecord, SessionsStore };
