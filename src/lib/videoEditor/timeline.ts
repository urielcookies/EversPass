import { clamp, minBy, orderBy, sumBy } from 'lodash-es';
import { toTicks, type Clip, type Media, type Shape, type Timeline, type Track } from './types';

export const MIN_DURATION = toTicks(0.1);
export const VIDEO_TRACK_ID = 'video';

type NewClip = Pick<Media, 'id' | 'kind' | 'duration'>;

export const createId = (): string => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export const createTimeline = (shape: Shape): Timeline => ({
  shape,
  tracks: [
    { id: VIDEO_TRACK_ID, kind: 'video' },
    { id: 'music', kind: 'music' },
  ],
  clips: [],
});

const getEnd = ({ start, duration }: Clip): number => start + duration;

export const getTrackClips = ({ clips }: Timeline, trackId: string): Clip[] =>
  orderBy(clips.filter((clip) => clip.trackId === trackId), 'start');

export const getVideoClips = (timeline: Timeline): Clip[] => getTrackClips(timeline, VIDEO_TRACK_ID);

export const getTrack = ({ tracks }: Timeline, id: string): Track | undefined => tracks.find((track) => track.id === id);

/** The video decides how long the result is. Music that goes on after it is left out. */
export const getLength = (timeline: Timeline): number =>
  sumBy(getVideoClips(timeline), 'duration') || Math.max(0, ...timeline.clips.map(getEnd));

export const getVideoClipAt = (timeline: Timeline, time: number): Clip | undefined =>
  getVideoClips(timeline).find((clip) => time >= clip.start && time < getEnd(clip));

/** Video clips always touch, so taking one out never leaves a gap. */
const layOut = (timeline: Timeline, videoClips: Clip[]): Timeline => {
  let start = 0;
  const placed = videoClips.map((clip) => {
    const next = clip.start === start ? clip : { ...clip, start };
    start += clip.duration;
    return next;
  });
  return { ...timeline, clips: [...placed, ...timeline.clips.filter(({ trackId }) => trackId !== VIDEO_TRACK_ID)] };
};

/** A piece of a video, before it has a place. One that was on the timeline already keeps its id. */
export type VideoPart = Pick<Clip, 'mediaId' | 'offset' | 'duration' | 'fit'> & { id?: string };

/** Puts these pieces on the video track, one after another, instead of what was there. */
export const setVideos = (timeline: Timeline, parts: VideoPart[]): Timeline =>
  layOut(
    timeline,
    parts.map(({ id = createId(), mediaId, offset, duration, fit }) => ({ id, trackId: VIDEO_TRACK_ID, mediaId, start: -1, offset, duration: Math.round(duration), fit })),
  );

const toWholeParts = (media: NewClip[]): VideoPart[] =>
  media.filter(({ kind }) => kind === 'video').map(({ id, duration }) => ({ mediaId: id, offset: 0, duration, fit: 'fill' }));

/** Every clip from start to end, to watch and pick from. */
export const createReel = (shape: Shape, media: NewClip[]): Timeline => setVideos(createTimeline(shape), toWholeParts(media));

/** Only the song and other sounds, to tap along with. */
export const removeVideos = (timeline: Timeline): Timeline => setVideos(timeline, []);

/** Whether the clips are still as long as they were filmed, so picking parts can replace them. */
export const hasOnlyWholeClips = (timeline: Timeline, media: NewClip[]): boolean =>
  getVideoClips(timeline).every(({ mediaId, offset, duration }) => offset === 0 && duration === media.find(({ id }) => id === mediaId)?.duration);

/** What's on the timeline in order, and then the clips that aren't. */
export const getSources = (timeline: Timeline, media: NewClip[]): VideoPart[] => {
  const used = getVideoClips(timeline);
  return [
    ...used.map(({ mediaId, offset, duration, fit }) => ({ mediaId, offset, duration, fit })),
    ...toWholeParts(media.filter(({ id }) => !used.some(({ mediaId }) => mediaId === id))),
  ];
};

const replaceClip = (timeline: Timeline, clip: Clip): Timeline => {
  const clips = timeline.clips.map((current) => (current.id === clip.id ? clip : current));
  const next = { ...timeline, clips };
  if (clip.trackId !== VIDEO_TRACK_ID) {
    return next;
  }
  const order = getVideoClips(timeline).map(({ id }) => id);
  return layOut(next, order.flatMap((id) => clips.find((current) => current.id === id) ?? []));
};

const isFree = (timeline: Timeline, trackId: string, start: number, duration: number): boolean =>
  getTrackClips(timeline, trackId).every((clip) => start >= getEnd(clip) || start + duration <= clip.start);

/** Puts music on the first track with room there, or on a new one. */
const placeMusic = (timeline: Timeline, clip: Clip): Timeline => {
  const track = timeline.tracks.find(
    ({ id, kind, isLocked }) => kind === 'music' && !isLocked && isFree(timeline, id, clip.start, clip.duration),
  );
  const trackId = track?.id ?? createId();
  const tracks: Track[] = track ? timeline.tracks : [...timeline.tracks, { id: trackId, kind: 'music' }];
  return { ...timeline, tracks, clips: [...timeline.clips, { ...clip, trackId }] };
};

/** Adds videos between the clips closest to the time, and music at the time itself. */
export const addMedia = (timeline: Timeline, items: NewClip[], time: number): { timeline: Timeline; ids: string[] } => {
  const created = items.map(({ id, kind, duration }) => ({
    kind,
    clip: { id: createId(), trackId: VIDEO_TRACK_ID, mediaId: id, start: 0, duration, offset: 0, fit: 'fill' as const },
  }));
  const videos = created.filter(({ kind }) => kind === 'video').map(({ clip }) => clip);
  const current = getVideoClips(timeline);
  const next = current.findIndex((clip) => time < clip.start + clip.duration / 2);
  const index = next < 0 ? current.length : next;
  const withVideos = videos.length ? layOut(timeline, [...current.slice(0, index), ...videos, ...current.slice(index)]) : timeline;

  return {
    ids: created.map(({ clip }) => clip.id),
    timeline: created
      .filter(({ kind }) => kind === 'music')
      .reduce((result, { clip }) => placeMusic(result, { ...clip, start: time }), withVideos),
  };
};

export const canSplit = (clip: Clip, time: number): boolean =>
  time - clip.start >= MIN_DURATION && getEnd(clip) - time >= MIN_DURATION;

/** Cuts a clip in two. The second half gets a new id. */
export const splitClip = (timeline: Timeline, id: string, time: number): { timeline: Timeline; newId: string } | null => {
  const clip = timeline.clips.find((current) => current.id === id);
  if (!clip || !canSplit(clip, time)) {
    return null;
  }
  const length = time - clip.start;
  const second: Clip = {
    ...clip,
    id: createId(),
    start: time,
    duration: clip.duration - length,
    offset: clip.offset + length,
  };
  const clips = timeline.clips.flatMap((current) =>
    current.id === id ? [{ ...clip, duration: length }, second] : [current],
  );
  return { timeline: { ...timeline, clips }, newId: second.id };
};

export const removeClips = (timeline: Timeline, ids: string[]): Timeline => {
  const next = { ...timeline, clips: timeline.clips.filter(({ id }) => !ids.includes(id)) };
  return layOut(next, getVideoClips(next));
};

export const duplicateClip = (timeline: Timeline, id: string): { timeline: Timeline; newId: string } | null => {
  const clip = timeline.clips.find((current) => current.id === id);
  if (!clip) {
    return null;
  }
  const copy = { ...clip, id: createId(), start: getEnd(clip) };
  if (clip.trackId !== VIDEO_TRACK_ID) {
    return { timeline: placeMusic(timeline, copy), newId: copy.id };
  }
  const videos = getVideoClips(timeline).flatMap((current) => (current.id === id ? [current, copy] : [current]));
  return { timeline: layOut(timeline, videos), newId: copy.id };
};

/** The place a video clip would take if its middle was at this time. */
export const getDropIndex = (timeline: Timeline, id: string, middle: number): number => {
  let start = 0;
  let index = 0;
  for (const clip of getVideoClips(timeline).filter((current) => current.id !== id)) {
    if (middle <= start + clip.duration / 2) {
      break;
    }
    start += clip.duration;
    index += 1;
  }
  return index;
};

export const moveVideoClip = (timeline: Timeline, id: string, index: number): Timeline => {
  const videos = getVideoClips(timeline);
  const clip = videos.find((current) => current.id === id);
  if (!clip) {
    return timeline;
  }
  const others = videos.filter((current) => current !== clip);
  return layOut(timeline, [...others.slice(0, index), clip, ...others.slice(index)]);
};

/** The clips on either side, which music can't be dragged over. */
const getRoom = (timeline: Timeline, clip: Clip): { from: number; to: number } => {
  const others = getTrackClips(timeline, clip.trackId).filter(({ id }) => id !== clip.id);
  return {
    from: Math.max(0, ...others.filter((other) => getEnd(other) <= clip.start).map(getEnd)),
    to: Math.min(Infinity, ...others.filter((other) => other.start >= getEnd(clip)).map(({ start }) => start)),
  };
};

export const moveMusicClip = (timeline: Timeline, id: string, start: number): Timeline => {
  const clip = timeline.clips.find((current) => current.id === id);
  if (!clip) {
    return timeline;
  }
  const { from, to } = getRoom(timeline, clip);
  return replaceClip(timeline, { ...clip, start: Math.round(clamp(start, from, to - clip.duration)) });
};

export const trimEnd = (timeline: Timeline, id: string, end: number, mediaDuration: number): Timeline => {
  const clip = timeline.clips.find((current) => current.id === id);
  if (!clip) {
    return timeline;
  }
  const room = clip.trackId === VIDEO_TRACK_ID ? Infinity : getRoom(timeline, clip).to - clip.start;
  const longest = Math.min(mediaDuration - clip.offset, room);
  return replaceClip(timeline, { ...clip, duration: Math.round(clamp(end - clip.start, MIN_DURATION, longest)) });
};

/** Video clips keep their place and get shorter, so what comes after moves up. Music begins later instead. */
export const trimStart = (timeline: Timeline, id: string, start: number): Timeline => {
  const clip = timeline.clips.find((current) => current.id === id);
  if (!clip) {
    return timeline;
  }
  const isVideo = clip.trackId === VIDEO_TRACK_ID;
  const from = Math.max(clip.start - clip.offset, isVideo ? -Infinity : getRoom(timeline, clip).from);
  const change = Math.round(clamp(start, from, getEnd(clip) - MIN_DURATION)) - clip.start;
  return replaceClip(timeline, {
    ...clip,
    start: isVideo ? clip.start : clip.start + change,
    duration: clip.duration - change,
    offset: clip.offset + change,
  });
};

export const setShape = (timeline: Timeline, shape: Shape): Timeline => ({ ...timeline, shape });

export const updateTrack = (timeline: Timeline, id: string, change: Partial<Pick<Track, 'isMuted' | 'isLocked'>>): Timeline => ({
  ...timeline,
  tracks: timeline.tracks.map((track) => (track.id === id ? { ...track, ...change } : track)),
});

/** Every place a dragged edge can stick to. */
export const getSnapPoints = (timeline: Timeline, movingId: string, playhead: number): number[] => {
  const moving = timeline.clips.find(({ id }) => id === movingId);
  const isMovingVideo = moving?.trackId === VIDEO_TRACK_ID;
  return timeline.clips
    .filter((clip) => clip.id !== movingId && !(isMovingVideo && clip.trackId === VIDEO_TRACK_ID))
    .flatMap((clip) => [clip.start, getEnd(clip)])
    .concat(0, playhead);
};

export const findSnap = (time: number, points: number[], reach: number): number | null => {
  const closest = minBy(points, (point) => Math.abs(point - time));
  return closest !== undefined && Math.abs(closest - time) <= reach ? closest : null;
};
