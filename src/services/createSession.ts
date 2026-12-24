import axios from 'axios';
import { getOwnerHeaders, rememberAlbumKeys } from '@/lib/access';
import { BACKEND_API } from '@/lib/constants';
import type { SessionRecord } from '@/services/loadSessions';

interface SessionData {
  device_id: string;
  name: string;
}

const createSession = async (data: SessionData) => {
  try {
    const record = await axios.post<SessionRecord>(`${BACKEND_API}/create-session`, {
        device_id: data.device_id,
        name: data.name
      }, { headers: await getOwnerHeaders(data.device_id) }).catch((error) => console.error(error))

    if (record) {
      rememberAlbumKeys(record.data);
    }
    return record;
  } catch (error) {
    console.error('Failed to create session:', error);
  }
};

export { createSession };
export type { SessionData };
