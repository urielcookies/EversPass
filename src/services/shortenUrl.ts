import axios from 'axios';
import { getAlbumHeaders } from '@/lib/access';
import { BACKEND_API, SITE_URL } from '@/lib/constants';

interface ShortenUrlParams {
  fullUrl: string;
  sessionId: string;
  roleId: string;
}

const shortenUrl = async ({ fullUrl, sessionId, roleId }: ShortenUrlParams): Promise<string> => {
  const response = await axios.post(
    `${BACKEND_API}/get-or-create-short-code`,
    {
      full_url: fullUrl,
      session_id: sessionId,
      role_id: roleId,
    },
    { headers: getAlbumHeaders(sessionId) },
  );
  return `${SITE_URL}/s/${response.data.shortCode}`;
};

export { shortenUrl };
