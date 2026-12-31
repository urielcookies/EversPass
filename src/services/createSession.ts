import axios from 'axios';
import { getPageLang } from '@/i18n/usePageText';
import { getOwnerHeaders, rememberAlbumKeys } from '@/lib/access';
import { BACKEND_API } from '@/lib/constants';
import { isUnanswered, WRITE_LIMIT_MS } from '@/lib/request';
import { loadSessionsByDeviceId, type SessionRecord } from '@/services/loadSessions';

interface SessionData {
  device_id: string;
  name: string;
}

const CHECK_COUNT = 100;

/** The album can exist even though the answer got lost. Making it again would leave two. */
const findCreated = async ({ device_id, name }: SessionData, startedAt: number): Promise<SessionRecord | undefined> => {
  const { items } = await loadSessionsByDeviceId(device_id, 1, CHECK_COUNT);
  return items.find(
    ({ name: itsName, created, total_photos }) =>
      itsName === name && total_photos === 0 && new Date(created).getTime() >= startedAt,
  );
};

const createSession = async (data: SessionData) => {
  const startedAt = Date.now();
  try {
    const record = await axios.post<SessionRecord>(`${BACKEND_API}/create-session`, {
        device_id: data.device_id,
        name: data.name,
        // For the email before it's deleted
        language: getPageLang(),
      }, { headers: await getOwnerHeaders(data.device_id), timeout: WRITE_LIMIT_MS }).catch(async (error) => {
        console.error(error);
        const created = isUnanswered(error) && navigator.onLine ? await findCreated(data, startedAt) : undefined;
        return created && { data: created };
      })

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
