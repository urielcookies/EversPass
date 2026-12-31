import axios from "axios";
import { BACKEND_API } from "@/lib/constants";
import { loadOrSaved } from "@/lib/offline";
import { withPicture } from "@/lib/rawPhotos";
import { READ_LIMIT_MS, withRetries } from "@/lib/request";
import { readSavedPhotos, savePhotoPage } from "@/lib/savedAlbums";

interface PhotoRecord {
  id: string;
  media_type: 'photo' | 'video';
  originalFilename: string;
  image_url: string;
  thumbnail_420_url: string;
  thumbnail_800_url: string;
  thumbnail_1200_url: string;
  likes: number;
  created: string;
  session_id: string;
  size: number;
  width?: number | null;
  height?: number | null;
  video_thumbnail_url?: string | null;
  /** Says which photos this browser added, without saying who added the others. */
  uploader_tag?: string | null;
}
interface PagedPhotoResponse {
  page: number;
  perPage: number;
  totalPages: number;
  totalItems: number;
  sessionSize: number;
  items: PhotoRecord[];
  totalDeviceSessionsSize: number;
  /** What the free albums of the album's owner share, in bytes. */
  storageLimit?: number;
  /** On the cover, the first one pinned first. Missing when the server doesn't know about pins yet. */
  pinned?: PhotoRecord[];
}

/** What is in the album right now. Fails without internet, for when an older copy would be wrong. */
export const loadPhotosFromBackend = async (sessionId: string, page: number, perPage: number): Promise<PagedPhotoResponse> => {
  const { data: loaded } = await withRetries(() =>
    axios.get<PagedPhotoResponse>(`${BACKEND_API}/photosession/${sessionId}/photos?page=${page}&perPage=${perPage}`, {
      timeout: READ_LIMIT_MS,
    }),
  );
  const data = { ...loaded, items: loaded.items.map(withPicture), ...(loaded.pinned && { pinned: loaded.pinned.map(withPicture) }) };
  void savePhotoPage(sessionId, data);
  return data;
};

const fetchPhotosForSession = async (
  sessionId: string,
  page: number = 1,
  perPage: number = 50
): Promise<PagedPhotoResponse> => {
  if (!sessionId) {
    throw new Error('fetchPhotosForSession: sessionId is required');
  }
  try {
    return await loadOrSaved(
      () => loadPhotosFromBackend(sessionId, page, perPage),
      () => readSavedPhotos(sessionId, page, perPage),
    );
  } catch (error) {
    console.error(`Failed to load photos for session ${sessionId}:`, error);
    throw error;
  }
};

export default fetchPhotosForSession;
export type { PhotoRecord,  PagedPhotoResponse};
