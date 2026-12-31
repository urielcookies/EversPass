import { getCoverPhoto } from '@/lib/albumCover';
import { BACKEND_API } from '@/lib/constants';

export const LOGO_PICTURE = '/og-logo.png';

/** Added to a link when chat apps should show the album's picture instead of the logo. */
export const PICTURE_PARAM = 'photo';

/** The page of the album waits for this, so the logo is better than a slow answer. */
const MAX_WAIT_MS = 1500;

/** The rest of the link stays exactly as it is, because its data is encoded twice. */
export const addPictureParam = (url: string): string => `${url}${url.includes('?') ? '&' : '?'}${PICTURE_PARAM}=1`;

/** The same picture as on the album's cover. Null when it has none, or when it takes too long. */
export const getAlbumPicture = async (sessionId: unknown): Promise<string | null> => {
  // On the server this comes out of the link, which anyone can write
  if (typeof sessionId !== 'string' || !/^[\w-]+$/.test(sessionId)) {
    return null;
  }
  try {
    const response = await fetch(`${BACKEND_API}/photosession/${sessionId}/photos?page=1&perPage=50`, {
      signal: AbortSignal.timeout(MAX_WAIT_MS),
    });
    if (!response.ok) {
      return null;
    }
    const { items, pinned } = await response.json();
    const cover = getCoverPhoto(items, pinned);
    const picture = cover?.media_type === 'video' ? cover.video_thumbnail_url : cover?.thumbnail_1200_url;
    return picture || null;
  } catch {
    return null;
  }
};
