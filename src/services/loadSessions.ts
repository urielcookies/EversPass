import axios from 'axios';
import { getOwnerHeaders, rememberAlbumKeys, type RoleId } from '@/lib/access';
import { BACKEND_API } from '@/lib/constants';
import { READ_LIMIT_MS, withRetries } from '@/lib/request';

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
}

interface PaginatedSessions {
  items: SessionRecord[];
  page: number;
  per_page: number;
  total_pages: number;
  total_items: number;
}

const loadSessionsByDeviceId = async (
  deviceId: string,
  page = 1,
  perPage = 10
): Promise<PaginatedSessions> => {
  try {
    const response = await withRetries(async () =>
      axios.get<PaginatedSessions>(`${BACKEND_API}/load-session`, {
        params: { deviceId, page, per_page: perPage },
        headers: await getOwnerHeaders(deviceId),
        timeout: READ_LIMIT_MS,
      }),
    );
    response.data.items.forEach(rememberAlbumKeys);
    return response.data;
  } catch (error) {
    console.error('Failed to load sessions:', error);
    throw error;
  }
};

export { loadSessionsByDeviceId };
export type { SessionRecord, PaginatedSessions };