import { getAlbumHeaders } from '@/lib/access';
import { BACKEND_API } from '@/lib/constants';
import { deleteOnce } from '@/lib/request';

const deletePhotoById = async (photoId: string, sessionId: string): Promise<void> => {
  try {
    await deleteOnce(`${BACKEND_API}/delete-photo/${photoId}`, () => getAlbumHeaders(sessionId));
  } catch (error) {
    console.error(`Failed to delete photo with ID ${photoId}:`, error);
    throw new Error('Could not delete the photo.');
  }
};

export { deletePhotoById };
