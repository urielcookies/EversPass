import { useState } from 'react';
import { isNumber } from 'lodash-es';
import { getDataParam, updateLocalSessionData } from '@/lib/encryptRole';
import toggleLike from '@/services/togglePhotoLikes';
import type { SessionRecord } from '@/services/loadSessions';
import { changePhotoLikes, holdPhotoLikes, releasePhotoLikes, setPhotoLikes } from '@/stores/photoSessionStore';

interface LikeJob {
  /** What the server has. */
  isSaved: boolean;
  /** What was tapped last. */
  isWanted: boolean;
}

/** Likes on their way to the server, one at a time for each photo so they can't arrive out of order. */
const jobs = new Map<string, LikeJob>();

const readLikes = (sessionId: string): string[] =>
  getDataParam('useLocalStorage')?.likedPhotos?.[sessionId]?.likes ?? [];

const saveLikes = ({ id, expires_at }: SessionRecord, likes: string[]): void => {
  const likedPhotos = getDataParam('useLocalStorage')?.likedPhotos;
  updateLocalSessionData({ likedPhotos: { ...likedPhotos, [id]: { expire_at: expires_at, likes } } });
};

/** Hearts change right away, and quick taps settle on the last one. */
export const useLikes = (session: SessionRecord, onFail: () => void) => {
  const [likedIds, setLikedIds] = useState(() => new Set(readLikes(session.id)));

  const apply = (photoId: string, isLiking: boolean) => {
    // Read again, since another tab can have changed them
    const others = readLikes(session.id).filter((id) => id !== photoId);
    const likes = isLiking ? [...others, photoId] : others;
    saveLikes(session, likes);
    setLikedIds(new Set(likes));
    changePhotoLikes(photoId, isLiking ? 1 : -1);
  };

  const handleToggleLike = async (photoId: string) => {
    const isLiking = !likedIds.has(photoId);
    apply(photoId, isLiking);

    const running = jobs.get(photoId);
    if (running) {
      running.isWanted = isLiking;
      return;
    }
    const job: LikeJob = { isSaved: !isLiking, isWanted: isLiking };
    jobs.set(photoId, job);
    holdPhotoLikes(photoId);
    try {
      while (job.isSaved !== job.isWanted) {
        const isSending = job.isWanted;
        const { new_likes_count: count } = await toggleLike(photoId, isSending ? 'like' : 'unlike');
        job.isSaved = isSending;
        if (job.isWanted === isSending && isNumber(count)) {
          setPhotoLikes(photoId, count);
        }
      }
    } catch (error) {
      console.error('Failed to change a like:', error);
      if (job.isWanted !== job.isSaved) {
        apply(photoId, job.isSaved);
        onFail();
      }
    } finally {
      jobs.delete(photoId);
      releasePhotoLikes(photoId);
    }
  };

  return { likedIds, handleToggleLike };
};
