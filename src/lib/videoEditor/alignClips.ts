import { maxBy } from 'lodash-es';
import type { HeardFile } from './hearFile';
import { withoutKeys } from './keyPoints';
import { matchSounds } from './matchSound';
import { changesSound, getLength, getTrack, getWholePlace, liftClip, MIN_DURATION, moveSound, trimStart, updateClip, VIDEO_TRACK_ID } from './timeline';
import { toSeconds, toTicks, type Clip, type Media, type Timeline } from './types';

type Files = Record<string, Media | undefined>;

/** Whether a clip can be compared by its sound. At another speed nothing would fit. */
export const canAlign = (clip: Clip, byId: Files): boolean => !clip.text && !clip.isFrozen && !changesSound(clip) && byId[clip.mediaId]?.hasSound === true;

/** The clip that stays where it is: one of the main video if there is one, and the longest of those. */
export const getAnchor = (clips: Clip[]): Clip | undefined => {
  const main = clips.filter(({ trackId }) => trackId === VIDEO_TRACK_ID);
  return maxBy(main.length > 0 ? main : clips, 'duration');
};

const getShared = (one: Clip, other: Clip): number => Math.min(one.start + one.duration, other.start + other.duration) - Math.max(one.start, other.start);

/** The clips someone most likely means: the selected ones, or a recording and the clip next to it. */
export const suggestClips = (clips: Clip[], selectedIds: string[]): string[] => {
  const selected = clips.filter(({ id }) => selectedIds.includes(id));
  if (selected.length > 1) {
    return selected.map(({ id }) => id);
  }
  const isMain = ({ trackId }: Clip) => trackId === VIDEO_TRACK_ID;
  const first = selected[0] ?? clips.find((clip) => !isMain(clip));
  const others = clips.filter((clip) => first && clip.mediaId !== first.mediaId && isMain(clip) !== isMain(first));
  const second = first && maxBy(others, (clip) => getShared(first, clip));
  return first && second ? [first.id, second.id] : first && selected.length > 0 ? [first.id] : [];
};

/** Where the second file begins in the first one, in seconds, or null when that isn't sure. */
export const findPlace = async (first: HeardFile, second: HeardFile): Promise<number | null> => {
  const match = await matchSounds(first.loudness, second.loudness);
  return match?.isSure ? match.at + first.from - second.from : null;
};

/**
 * Moves a clip to where it was recorded at the same time as the other one. What began before the video is cut off there.
 * Null when nothing of it would be in the video.
 */
export const alignClip = (timeline: Timeline, anchorId: string, id: string, place: number, byId: Files): Timeline | null => {
  const anchor = timeline.clips.find((clip) => clip.id === anchorId);
  const clip = timeline.clips.find((current) => current.id === id);
  if (!anchor || !clip) {
    return null;
  }
  const isMain = clip.trackId === VIDEO_TRACK_ID;
  // Clips after it move up once it isn't between them anymore
  const anchorStart = anchor.start - (isMain && anchor.trackId === VIDEO_TRACK_ID && clip.start < anchor.start ? clip.duration : 0);
  const start = anchorStart - anchor.offset + toTicks(place) + clip.offset;
  if (start + clip.duration < MIN_DURATION) {
    return null;
  }
  const media = byId[clip.mediaId];
  const cut = start < 0 ? trimStart(timeline, id, clip.start - start, media?.duration ?? 0) : timeline;
  const at = Math.max(0, start);
  const next =
    getTrack(timeline, clip.trackId)?.kind === 'music'
      ? moveSound(cut, id, at)
      : liftClip(cut, id, at, isMain ? null : clip.trackId, clip.place ?? getWholePlace(media ?? { width: 0, height: 0 }, timeline.shape));
  // Nothing after the end of the video is seen or heard
  return at < getLength(next) ? next : null;
};

/** Every clip that would be heard twice: these ones, and other pieces of the same files that fit to them too. */
export const getDoubled = (timeline: Timeline, ids: string[], keptId: string): Clip[] => {
  const chosen = timeline.clips.filter(({ id }) => ids.includes(id) && id !== keptId);
  return timeline.clips.filter(
    (clip) =>
      clip.id !== keptId &&
      (clip.volume ?? 1) > 0 &&
      chosen.some(({ mediaId, trackId, start, offset }) => mediaId === clip.mediaId && trackId === clip.trackId && Math.abs(start - offset - (clip.start - clip.offset)) <= 2),
  );
};

export const muteClips = (timeline: Timeline, clips: Clip[]): Timeline =>
  clips.reduce((result, clip) => updateClip(result, clip.id, { volume: 0, keys: withoutKeys(clip, ['volume']), isHeard: undefined }), timeline);
