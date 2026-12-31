import { useMemo } from 'react';
import { reject } from 'lodash-es';
import { usePageText } from '@/i18n/usePageText';
import type { PhotoRecord } from '@/services/fetchPhotosForSession';
import togglePhotoPin from '@/services/togglePhotoPin';
import { setPinnedPhotos } from '@/stores/photoSessionStore';

const MAX_PINNED = 3;

export interface Pins {
  ids: ReadonlySet<string>;
  onToggle: (photo: PhotoRecord) => void;
}

/** What an owner needs to pin photos to the cover. Nothing when the server doesn't know about pins yet. */
export const usePins = (
  sessionId: string,
  pinned: PhotoRecord[] | undefined,
  isOwner: boolean,
  onFail: (message: string) => void,
): Pins | undefined => {
  const { t } = usePageText();
  const ids = useMemo(() => new Set(pinned?.map(({ id }) => id)), [pinned]);

  if (!pinned || !isOwner) {
    return undefined;
  }

  const onToggle = async (photo: PhotoRecord): Promise<void> => {
    const isPinned = ids.has(photo.id);
    if (!isPinned && pinned.length >= MAX_PINNED) {
      onFail(t('You can pin {max} photos. Unpin one first.', { max: MAX_PINNED }));
      return;
    }
    // Shows right away, before the server confirms it
    setPinnedPhotos(sessionId, isPinned ? reject(pinned, { id: photo.id }) : [...pinned, photo]);
    try {
      await togglePhotoPin(photo.id, sessionId, isPinned ? 'unpin' : 'pin');
    } catch (error) {
      console.error('Failed to change a pin:', error);
      setPinnedPhotos(sessionId, pinned);
      onFail(t("The cover couldn't be changed. Check your connection."));
    }
  };

  return { ids, onToggle: (photo) => void onToggle(photo) };
};
