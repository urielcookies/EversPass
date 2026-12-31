import axios from 'axios';
import { getOwnerHeaders } from '@/lib/access';
import { BACKEND_API } from '@/lib/constants';
import { READ_LIMIT_MS, withRetries } from '@/lib/request';

/** Gives an album another 24 hours from now, and answers when it ends. Only its account may. */
const keepAlbum = async (sessionId: string, accountId: string): Promise<string> => {
  const { data } = await withRetries(async () =>
    axios.post<{ expires_at: string }>(`${BACKEND_API}/photosession/${sessionId}/keep`, null, {
      headers: await getOwnerHeaders(accountId),
      timeout: READ_LIMIT_MS,
    }),
  );
  return data.expires_at;
};

export default keepAlbum;
