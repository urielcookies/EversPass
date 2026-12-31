import { maxBy } from 'lodash-es';
import type { PhotoRecord } from '@/services/fetchPhotosForSession';

/** Some videos have no picture of their own. */
export const hasPicture = ({ media_type, video_thumbnail_url }: PhotoRecord): boolean =>
  media_type !== 'video' || Boolean(video_thumbnail_url);

/** The first pinned photo, then the most liked one, or the newest when nothing has likes. */
export const getCoverPhoto = (photos: PhotoRecord[], pinned: PhotoRecord[] = []): PhotoRecord | undefined =>
  // Photos arrive newest first, and maxBy keeps the first of a tie.
  pinned.find(hasPicture) ?? maxBy(photos.filter(hasPicture), 'likes');
