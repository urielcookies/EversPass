import axios from 'axios';
import { getKeyHeaders, getOwnerHeaders, rememberAlbumKeys } from '@/lib/access';
import { BACKEND_API } from '@/lib/constants';
import { loadOrSaved } from '@/lib/offline';
import { READ_LIMIT_MS, withRetries } from '@/lib/request';
import { forgetAlbum, readSavedSession, saveSession } from '@/lib/savedAlbums';
import type { SessionRecord } from '@/stores/sessionsStore';

interface SessionCheckResponse {
  exists: boolean;
  record: SessionRecord;
}

interface Finder {
  userId?: string;
  /** From the link that opened the album. */
  albumKey?: string;
}

const findSession = async (sessionId: string, { userId, albumKey }: Finder = {}): Promise<SessionCheckResponse | null> => {
  if (!sessionId) return null;

  try {
    const load = async () => (await withRetries(async () =>
      axios.get<SessionCheckResponse>(`${BACKEND_API}/find-session/${sessionId}`, {
        headers: { ...(await getOwnerHeaders(userId)), ...getKeyHeaders(albumKey) },
        timeout: READ_LIMIT_MS,
      }),
    )).data;
    const found = await loadOrSaved(
      async () => {
        const loaded = await load();
        void (loaded.exists ? saveSession(loaded.record) : forgetAlbum(sessionId));
        return loaded;
      },
      async () => {
        const record = await readSavedSession(sessionId);
        return record && { exists: true, record };
      },
    );
    if (found.exists) {
      rememberAlbumKeys(found.record);
    }
    return found;
  } catch (error) {
    console.error(`Failed to find session for sessionId ${sessionId}:`, error);
    return null;
  }
};

export default findSession;
export type { SessionCheckResponse };
