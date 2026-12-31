import { maxBy } from 'lodash-es';
import { hasOwnPicture } from '@/lib/rawPhotos';
import type { PhotoRecord } from '@/services/fetchPhotosForSession';

/** Some videos have no picture of their own, and some RAW photos too. */
export const hasPicture = (photo: PhotoRecord): boolean =>
  photo.media_type === 'video' ? Boolean(photo.video_thumbnail_url) : hasOwnPicture(photo);

/** The first pinned photo, then the most liked one, or the newest when nothing has likes. */
export const getCoverPhoto = (photos: PhotoRecord[], pinned: PhotoRecord[] = []): PhotoRecord | undefined =>
  // Photos arrive newest first, and maxBy keeps the first of a tie.
  pinned.find(hasPicture) ?? maxBy(photos.filter(hasPicture), 'likes');
