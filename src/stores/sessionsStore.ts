import { atom } from 'nanostores';
import { some } from 'lodash-es';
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

/** An album made on this page, which opens without asking the backend for it again. */
let createdSession: SessionRecord | null = null;

const rememberCreatedSession = (session: SessionRecord): void => {
  createdSession = session;
};

/** Only answers once. After that, the album can have photos. */
const takeCreatedSession = (sessionId: string): SessionRecord | null => {
  const session = createdSession?.id === sessionId ? createdSession : null;
  createdSession = null;
  const store = $sessions.get();
  if (session && store.deviceId && !store.hasMore && !some(store.sessions, { id: session.id })) {
    // Already in the list when going back to it
    $sessions.set({ ...store, sessions: [...store.sessions, session] });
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
    const mergedSessions = page === 1 ? items : [...store.sessions, ...items];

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

export { $sessions, fetchSessions, rememberCreatedSession, takeCreatedSession, setPhotoCount };
export type { SessionRecord, SessionsStore };
