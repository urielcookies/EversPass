import type { PhotoRecord } from '@/services/fetchPhotosForSession';

/** The kinds albums take, which the server checks again. The photo editor opens a few more. */
const RAW_ENDINGS = ['dng', 'cr2', 'cr3', 'nef', 'nrw', 'arw', 'sr2', 'raf', 'rw2', 'orf', 'pef', 'srw', '3fr', 'iiq'];

/** Shown for photos whose camera put no picture inside that a browser can show. */
const PLAIN_PICTURE = '/raw-photo.svg';

export const isRawName = (name: string): boolean => RAW_ENDINGS.includes(name.split('.').pop()?.toLowerCase() ?? '');

export const isRaw = ({ media_type, originalFilename }: Pick<PhotoRecord, 'media_type' | 'originalFilename'>): boolean =>
  media_type === 'photo' && isRawName(originalFilename ?? '');

/** Computers gray out RAW photos without this. Phones would open a file list instead of the photos with it. */
export const getAlbumAccept = (): string =>
  ['image/*', 'video/*', ...(window.matchMedia('(pointer: fine)').matches ? RAW_ENDINGS.map((ending) => `.${ending}`) : [])].join(',');

/** Without a picture of their own, the server gives the RAW photo itself, which browsers can't show. */
export const hasOwnPicture = (photo: PhotoRecord): boolean =>
  !isRaw(photo) || ![photo.image_url, PLAIN_PICTURE].includes(photo.thumbnail_1200_url);

export const withPicture = (photo: PhotoRecord): PhotoRecord =>
  hasOwnPicture(photo)
    ? photo
    : { ...photo, thumbnail_420_url: PLAIN_PICTURE, thumbnail_800_url: PLAIN_PICTURE, thumbnail_1200_url: PLAIN_PICTURE };
