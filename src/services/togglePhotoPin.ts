import axios from 'axios';
import { getAlbumHeaders } from '@/lib/access';
import { BACKEND_API } from '@/lib/constants';
import { READ_LIMIT_MS, withRetries } from '@/lib/request';

/** Puts a photo on the album's cover, or takes it off. Only owners may. */
const togglePhotoPin = async (photoId: string, sessionId: string, action: 'pin' | 'unpin'): Promise<void> => {
  await withRetries(() =>
    axios.post(`${BACKEND_API}/toggle-pin/${photoId}`, { action }, { headers: getAlbumHeaders(sessionId), timeout: READ_LIMIT_MS }),
  );
};

export default togglePhotoPin;
