import axios from 'axios';
import { getOwnerHeaders, rememberAlbumKeys, type RoleId } from '@/lib/access';
import { BACKEND_API } from '@/lib/constants';
import { loadOrSaved } from '@/lib/offline';
import { READ_LIMIT_MS, withRetries } from '@/lib/request';
import { readSavedList, saveList } from '@/lib/savedAlbums';

interface SessionRecord {
  id: string;
  created: string;
  updated: string;
  /** Only filled in for its owner, and for albums made before they had keys. */
  device_id: string | null;
  name: string;
  expires_at: string;
  total_photos_bytes: number;
  total_photos: number;
  /** What the key that was sent allows. Empty for an old album, whose link says it instead. */
  access: RoleId | null;
  is_mine: boolean;
  editor_key: string | null;
  owner_key: string | null;
  /** The latest day the owner can pick, for an album with an Event Pass. */
  pass_until?: string | null;
}

interface PaginatedSessions {
  items: SessionRecord[];
  page: number;
  per_page: number;
  total_pages: number;
  total_items: number;
}

const loadFromBackend = async (deviceId: string, page: number, perPage: number): Promise<PaginatedSessions> => {
  try {
    const response = await withRetries(async () =>
      axios.get<PaginatedSessions>(`${BACKEND_API}/load-session`, {
        params: { deviceId, page, per_page: perPage },
        headers: await getOwnerHeaders(deviceId),
        timeout: READ_LIMIT_MS,
      }),
    );
    if (page === 1 && response.data.total_pages <= 1) {
      void saveList(deviceId, response.data.items);
    }
    return response.data;
  } catch (error) {
    console.error('Failed to load sessions:', error);
    throw error;
  }
};

const readSaved = async (deviceId: string): Promise<PaginatedSessions | undefined> => {
  const items = await readSavedList(deviceId);
  return items && { items, page: 1, per_page: items.length, total_pages: 1, total_items: items.length };
};

const loadSessionsByDeviceId = async (
  deviceId: string,
  page = 1,
  perPage = 10
): Promise<PaginatedSessions> => {
  const loaded = await loadOrSaved(
    () => loadFromBackend(deviceId, page, perPage),
    async () => (page === 1 ? readSaved(deviceId) : undefined),
  );
  loaded.items.forEach(rememberAlbumKeys);
  return loaded;
};

export { loadSessionsByDeviceId };
export type { SessionRecord, PaginatedSessions };