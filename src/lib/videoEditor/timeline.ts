import { clamp, isEqual, isUndefined, minBy, omit, omitBy, orderBy, partition, sortBy, sumBy, uniq } from 'lodash-es';
import { withoutKeys } from './keyPoints';
import { fitPoints, holdAt, shiftPoints, stretchPoints } from './moves';
import { getRampSpeed, getRampTime, moveInRamp, shiftRamp, type RampPart } from './speedRamp';
import { SHAPE_RATIOS, toTicks, type Clip, type Effect, type Media, type Place, type RampPoint, type Shape, type Timeline, type TitleText, type Track, type TrackKind } from './types';

export const MIN_DURATION = toTicks(0.1);
export const VIDEO_TRACK_ID = 'video';
/** How long a photo or a title stays when it's added. */
export const PICTURE_DURATION = toTicks(3);
const TITLE_DURATION = toTicks(4);
/** Photos can be as long as anyone wants. */
export const NO_END = Number.MAX_SAFE_INTEGER;

/** The piece of a file that someone chose. */
export type FilePart = Pick<Clip, 'offset' | 'duration'>;
/** Without a part, all of the file goes in. */
export type NewClip = Pick<Media, 'id' | 'kind' | 'duration' | 'isVoice'> & { part?: FilePart };

export const createId = (): string => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export const createTimeline = (shape: Shape): Timeline => ({
  shape,
  tracks: [
    { id: VIDEO_TRACK_ID, kind: 'video' },
    { id: 'music', kind: 'music' },
  ],
  clips: [],
});

const getNewPart = ({ kind, duration, part }: NewClip): FilePart => (kind === 'picture' ? { offset: 0, duration: PICTURE_DURATION } : (part ?? { offset: 0, duration }));

export const getEnd = ({ start, duration }: Clip): number => start + duration;

export const getSpeed = ({ speed = 1 }: Pick<Clip, 'speed'>): number => speed;

type Timed = Pick<Clip, 'offset' | 'duration' | 'speed' | 'ramp' | 'isReversed' | 'isFrozen'>;

/** Where a clip is in its file after this much time, or where it would be before it begins. */
const goOn = ({ ramp, speed }: Pick<Timed, 'ramp' | 'speed'>, from: number, passed: number): number => (ramp ? moveInRamp(ramp, from, passed) : from + passed * getSpeed({ speed }));

/** How long a clip takes from one place in its file to another. */
const getTimeBetween = ({ ramp, speed }: Pick<Timed, 'ramp' | 'speed'>, from: number, to: number): number => (ramp ? getRampTime(ramp, from, to) : (to - from) / getSpeed({ speed }));

/** How much of its file a clip goes through. */
export const getSpan = (clip: Pick<Timed, 'offset' | 'duration' | 'speed' | 'ramp' | 'isFrozen'>): number => (clip.isFrozen ? 0 : Math.round(goOn(clip, clip.offset, clip.duration) - clip.offset));

/** The moment of the file that shows at a time on the timeline. */
export const getMediaTime = (clip: Clip, time: number): number => {
  if (clip.isFrozen) {
    return clip.offset;
  }
  const passed = time - clip.start;
  if (clip.ramp) {
    const place = Math.round(moveInRamp(clip.ramp, clip.offset, clip.isReversed ? clip.duration - passed : passed));
    return clip.isReversed ? Math.max(0, place - 1) : place;
  }
  const way = Math.round(passed * getSpeed(clip));
  // The end itself belongs to what comes after it
  return clip.isReversed ? Math.max(0, clip.offset + getSpan(clip) - way - 1) : clip.offset + way;
};

/** How fast a clip is at a time on the timeline. */
export const getSpeedAt = (clip: Clip, time: number): number => (clip.ramp ? getRampSpeed(clip.ramp, getMediaTime(clip, time)) : getSpeed(clip));

/** The same, by how many seconds into the file it is. */
export const getReelSpeed = ({ ramp, speed }: Pick<Clip, 'ramp' | 'speed'>): number | ((seconds: number) => number) => (ramp ? (seconds) => getRampSpeed(ramp, toTicks(seconds)) : getSpeed({ speed }));

/** The fastest a clip ever gets. */
export const getTopSpeed = ({ ramp, speed }: Pick<Clip, 'ramp' | 'speed'>): number => (ramp ? Math.max(...ramp.map((point) => point.speed)) : getSpeed({ speed }));

/** Whether the sound in the file has to be changed before it can play. */
export const changesSound = (clip: Pick<Clip, 'speed' | 'ramp' | 'isReversed'>): boolean => clip.ramp !== undefined || getSpeed(clip) !== 1 || clip.isReversed === true;

/** How long a clip could be from where it begins, in a file of this length. */
export const getLongest = (clip: Timed, fileLength: number): number =>
  clip.isFrozen || fileLength === NO_END ? NO_END : clip.isReversed ? getTimeBetween(clip, 0, clip.offset + getSpan(clip)) : getTimeBetween(clip, clip.offset, fileLength);

/** Ends a clip sooner or later. It still begins with the same picture. */
export const withDuration = <T extends Timed>(clip: T, duration: number): T => {
  const next = { ...clip, duration };
  if (clip.isReversed && clip.ramp) {
    return { ...next, offset: Math.max(0, Math.round(moveInRamp(clip.ramp, clip.offset + getSpan(clip), -duration))) };
  }
  return clip.isReversed ? { ...next, offset: Math.max(0, clip.offset + getSpan(clip) - getSpan(next)) } : next;
};

/** How long a file is, where photos never end. */
export const getMediaLength = (media: Pick<Media, 'kind' | 'duration'> | undefined): number =>
  !media ? 0 : media.kind === 'picture' ? NO_END : media.duration;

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
export type VideoPart = Omit<Clip, 'id' | 'trackId' | 'start'> & { id?: string };

/** Puts these pieces on the video track, one after another, instead of what was there. */
export const setVideos = (timeline: Timeline, parts: VideoPart[]): Timeline =>
  layOut(
    timeline,
    parts.map(({ id = createId(), duration, ...part }) => ({ ...part, id, trackId: VIDEO_TRACK_ID, start: -1, duration: Math.round(duration) })),
  );

const toWholeParts = (media: NewClip[]): VideoPart[] =>
  media.filter(({ kind }) => kind !== 'music').map(({ id, kind, duration }) => ({ mediaId: id, offset: 0, duration: kind === 'picture' ? PICTURE_DURATION : duration, fit: 'fill' }));

/** Every clip from start to end, to watch and pick from. */
export const createReel = (shape: Shape, media: NewClip[]): Timeline =>
  setVideos(createTimeline(shape), toWholeParts(media.filter(({ kind }) => kind === 'video')));

/** Only the song and other sounds, to tap along with. */
export const removeVideos = (timeline: Timeline): Timeline => setVideos(timeline, []);

/** Whether the clips are still as long as they were filmed, so picking parts can replace them. */
export const hasOnlyWholeClips = (timeline: Timeline, media: NewClip[]): boolean =>
  getVideoClips(timeline).every(({ mediaId, offset, duration }) => offset === 0 && duration === media.find(({ id }) => id === mediaId)?.duration);

/** What's on the timeline in order, and then the clips that aren't. */
export const getSources = (timeline: Timeline, media: NewClip[]): VideoPart[] => {
  const used = getVideoClips(timeline);
  return [
    ...used.map(({ id: _id, trackId: _trackId, start: _start, ...part }) => part),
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

/** Titles are on top of everything, then come pictures and videos, effects for the main one, the main one, and what can only be heard. */
const TRACK_ORDER: TrackKind[] = ['text', 'layer', 'effect', 'video', 'music'];

/** Puts a clip on the first track of its kind with room there, or on a new one. The wanted track goes first, and null always makes a new one. */
const placeFree = (timeline: Timeline, clip: Clip, kind: TrackKind, wantedId?: string | null): Timeline => {
  const free = timeline.tracks.filter((item) => item.kind === kind && !item.isLocked && isFree(timeline, item.id, clip.start, clip.duration));
  const track = wantedId === null ? undefined : (free.find(({ id }) => id === wantedId) ?? free[0]);
  const trackId = track?.id ?? createId();
  // What is newer goes on top, except for music, where nothing covers anything
  const added: Track[] = kind === 'music' ? [...timeline.tracks, { id: trackId, kind }] : [{ id: trackId, kind }, ...timeline.tracks];
  const tracks = track ? timeline.tracks : sortBy(added, (item) => TRACK_ORDER.indexOf(item.kind));
  return { ...timeline, tracks, clips: [...timeline.clips, { ...clip, trackId }] };
};

const placeMusic = (timeline: Timeline, clip: Clip): Timeline => placeFree(timeline, clip, 'music');

const MIDDLE: Place = { x: 0.5, y: 0.5, size: 1, turn: 0, opacity: 1 };
const CORNER: Place = { ...MIDDLE, x: 0.74, y: 0.26, size: 0.4 };

export const addTitle = (timeline: Timeline, text: TitleText, start: number, duration = TITLE_DURATION, place = MIDDLE, trackId?: string | null): { timeline: Timeline; newId: string } => {
  const id = createId();
  const clip: Clip = { id, trackId: '', mediaId: '', start: Math.round(start), duration: Math.round(duration), offset: 0, fit: 'fit', place, text };
  return { timeline: placeFree(timeline, clip, 'text', trackId), newId: id };
};

/** How long an effect is until someone changes that. */
const EFFECT_DURATION = toTicks(1);

/** Whether this is an effect with a place of its own on the timeline, and not a clip that has one. */
export const isEffectBlock = ({ effect, mediaId, text }: Pick<Clip, 'effect' | 'mediaId' | 'text'>): boolean => effect !== undefined && mediaId === '' && !text;

/** Puts an effect over a part of the video. Close to the end, it's as long as what is left. */
export const addEffect = (timeline: Timeline, effect: Effect, time: number): { timeline: Timeline; newId: string } => {
  const id = createId();
  const length = getLength(timeline);
  const start = Math.round(clamp(time, 0, Math.max(0, length - MIN_DURATION * 2)));
  const clip: Clip = { id, trackId: '', mediaId: '', start, duration: Math.max(MIN_DURATION, Math.min(EFFECT_DURATION, length - start)), offset: 0, fit: 'fit', effect };
  return { timeline: placeFree(timeline, clip, 'effect'), newId: id };
};

/** The effects over the video at a time. */
export const getEffectsAt = ({ tracks, clips }: Timeline, time: number): Clip[] => {
  const shown = tracks.filter(({ kind, isMuted }) => kind === 'effect' && !isMuted).map(({ id }) => id);
  return shown.length === 0 ? [] : clips.filter((clip) => shown.includes(clip.trackId) && time >= clip.start && time < getEnd(clip));
};

/** Over the whole frame, like the clips of the main video. */
export const getWholePlace = ({ width, height }: Pick<Media, 'width' | 'height'>, shape: Shape): Place => ({
  ...MIDDLE,
  size: width > 0 && height > 0 ? Math.max(1, width / height / SHAPE_RATIOS[shape]) : 1,
});

/** Puts a picture or a video on top of the main one, in a corner. */
export const addLayer = (timeline: Timeline, media: NewClip, start: number, place = CORNER, trackId?: string | null): { timeline: Timeline; newId: string } => {
  const id = createId();
  const clip: Clip = {
    id,
    trackId: '',
    mediaId: media.id,
    start: Math.round(start),
    ...getNewPart(media),
    fit: 'fit',
    place,
  };
  return { timeline: placeFree(timeline, clip, 'layer', trackId), newId: id };
};

/** Moves a clip to another track over the main video, or to a new one without a track. */
export const liftClip = (timeline: Timeline, id: string, start: number, trackId: string | null, place: Place): Timeline => {
  const clip = timeline.clips.find((current) => current.id === id);
  if (!clip) {
    return timeline;
  }
  const rest = removeClips(timeline, [id]);
  if (clip.trackId !== VIDEO_TRACK_ID) {
    return placeFree(rest, { ...clip, start: Math.round(start) }, getTrack(timeline, clip.trackId)?.kind ?? 'layer', trackId);
  }
  // Blending with the clip before it and moving inside the frame only exist in the main video
  const own = omit(clip, ['dissolve', 'transition', 'view', 'points', 'move', 'backdrop', 'opacity']);
  return placeFree(rest, { ...own, start: Math.round(start), fit: 'fit', place: { ...place, opacity: place.opacity * (clip.opacity ?? 1) } }, 'layer', trackId);
};

/** Puts something from the top of the video between the main clips. */
export const lowerClip = (timeline: Timeline, id: string, index: number): Timeline => {
  const clip = timeline.clips.find((current) => current.id === id);
  if (!clip) {
    return timeline;
  }
  const rest = removeClips(timeline, [id]);
  const others = getVideoClips(rest);
  const own: Clip = { ...omit(clip, ['place', 'points', 'move']), trackId: VIDEO_TRACK_ID, fit: 'fill', ...(clip.place && clip.place.opacity < 1 && { opacity: clip.place.opacity }) };
  return layOut(rest, [...others.slice(0, index), own, ...others.slice(index)]);
};

/** Changes anything about a clip that doesn't move other ones. */
export const updateClip = (timeline: Timeline, id: string, change: Partial<Omit<Clip, 'id' | 'trackId' | 'start' | 'duration' | 'speed'>>): Timeline => ({
  ...timeline,
  clips: timeline.clips.map((clip) => (clip.id === id ? { ...clip, ...change } : clip)),
});

/** Changes something that depends on how the clip is right then, like its points. */
export const changeClip = (timeline: Timeline, id: string, getChange: (clip: Clip) => Partial<Clip> | null): Timeline => {
  const clip = timeline.clips.find((current) => current.id === id);
  const change = clip && getChange(clip);
  return change ? updateClip(timeline, id, change) : timeline;
};

export const SPEEDS = [0.25, 0.4, 0.5, 0.75, 1, 1.5, 2, 4, 8] as const;

/** The same part of the file, in less or more time. */
export const setSpeed = (timeline: Timeline, id: string, speed: number): Timeline => {
  const clip = timeline.clips.find((current) => current.id === id);
  if (!clip || clip.isFrozen) {
    return timeline;
  }
  const duration = Math.max(MIN_DURATION, Math.round((clip.ramp ? getSpan(clip) : clip.duration * getSpeed(clip)) / speed));
  const room = clip.trackId === VIDEO_TRACK_ID ? Infinity : getRoom(timeline, clip).to - clip.start;
  // Whoever wants to hear a clip still wants that at another speed
  const hasSpeedSound = speed === 1 && !clip.isReversed ? undefined : clip.hasSpeedSound || clip.isHeard || undefined;
  const next = { ...clip, speed: speed === 1 ? undefined : speed, ramp: undefined, hasSpeedSound, duration: Math.min(duration, room) };
  return replaceClip(timeline, stretchPoints(next, duration / clip.duration));
};

/** Makes a clip faster and slower while it plays. It keeps its part of the file, or gets the one it had when a drag began. */
export const setRamp = (timeline: Timeline, id: string, ramp: RampPoint[], part?: RampPart): Timeline => {
  const clip = timeline.clips.find((current) => current.id === id);
  if (!clip || clip.isFrozen) {
    return timeline;
  }
  const { offset, span } = part ?? { offset: clip.offset, span: getSpan(clip) };
  const duration = Math.max(MIN_DURATION, Math.round(getRampTime(ramp, offset, offset + span)));
  const room = clip.trackId === VIDEO_TRACK_ID ? Infinity : getRoom(timeline, clip).to - clip.start;
  const next = { ...clip, offset, ramp, speed: undefined, hasSpeedSound: undefined, duration: Math.min(duration, room) };
  return replaceClip(timeline, stretchPoints(next, duration / clip.duration));
};

/** Its sound is on a track of its own, so it would be heard twice if the clip had it too. */
const hasSeparateSound = ({ clips }: Timeline, { mediaId, offset, ...clip }: Clip): boolean =>
  clip.volume === 0 && clips.some((sound) => sound.isSound && sound.mediaId === mediaId && sound.offset < offset + getSpan({ ...clip, offset }) && offset < sound.offset + getSpan(sound));

/** Takes back everything that was changed on a picture or a video, but not where it was cut, how it comes in after the one before, or what turns its camera's colors into normal ones. */
export const resetClip = (timeline: Timeline, id: string): Timeline => {
  const clip = timeline.clips.find((current) => current.id === id);
  if (!clip || clip.text || clip.isSound) {
    return timeline;
  }
  const { trackId, mediaId, start, duration, offset, isFrozen, dissolve, transition, camera, match, isFromStyle, speed, ramp } = clip;
  const keptSteps = clip.steps?.filter(({ kind }) => kind === 'camera' || kind === 'match');
  const kept: Clip = {
    id,
    trackId,
    mediaId,
    start,
    duration,
    offset,
    isFrozen,
    dissolve,
    transition,
    camera,
    match,
    steps: keptSteps?.length ? keptSteps : undefined,
    isFromStyle,
    speed,
    ramp,
    fit: clip.place ? 'fit' : 'fill',
    place: clip.place && CORNER,
    volume: hasSeparateSound(timeline, clip) ? 0 : undefined,
  };
  const isUsualSpeed = getSpeed(clip) === 1 && !ramp;
  if (isEqual(omitBy(kept, isUndefined), omitBy(clip, isUndefined)) && isUsualSpeed) {
    return timeline;
  }
  const next = { ...timeline, clips: timeline.clips.map((current) => (current.id === id ? kept : current)) };
  return isUsualSpeed ? next : setSpeed(next, id, 1);
};

/** The same part of the file, from its end to its start, or the usual way again. */
export const setReversed = (timeline: Timeline, id: string, isReversed: boolean): Timeline => ({
  ...timeline,
  clips: timeline.clips.map((clip) => {
    if (clip.id !== id) {
      return clip;
    }
    const next = { ...clip, isReversed: isReversed || undefined };
    return { ...next, hasSpeedSound: changesSound(next) && !next.ramp ? clip.hasSpeedSound || clip.isHeard || undefined : undefined };
  }),
});

/** Nothing can be heard, so nothing gets in the way of someone who talks. */
export const silence = (timeline: Timeline): Timeline => ({ ...timeline, clips: timeline.clips.map((clip) => ({ ...clip, volume: 0, keys: withoutKeys(clip, ['volume']), isHeard: undefined })) });

/** Another part of the file, with the same length and at the same place. */
export const setMoment = (timeline: Timeline, id: string, offset: number, fileLength: number): Timeline => {
  const clip = timeline.clips.find((current) => current.id === id);
  if (!clip) {
    return timeline;
  }
  const last = Math.max(0, Math.floor(fileLength - (clip.isFrozen ? MIN_DURATION : getSpan(clip))));
  const chosen = clamp(Math.round(offset), 0, last);
  return replaceClip(timeline, { ...clip, offset: chosen, ...(clip.ramp && { ramp: shiftRamp(clip.ramp, chosen - clip.offset) }) });
};

/** Puts a clip's sound on a track of its own, where it can be longer, shorter or somewhere else. */
export const takeOutSound = (timeline: Timeline, id: string): { timeline: Timeline; newId: string } | null => {
  const clip = timeline.clips.find((current) => current.id === id);
  if (!clip) {
    return null;
  }
  const { mediaId, start, offset, speed, isReversed, volume, isHeard, hasCleanVoice, hasSpeedSound, fadeIn, fadeOut } = clip;
  // Without the ramp, because it would be silent with it
  const duration = clip.ramp ? Math.min(clip.duration, getSpan(clip)) : clip.duration;
  const sound: Clip = { id: createId(), trackId: '', mediaId, start, duration, offset, fit: 'fill', speed, isReversed, volume, isHeard, hasCleanVoice, hasSpeedSound, fadeIn, fadeOut, isSound: true, ...(clip.keys?.volume && { keys: { volume: clip.keys.volume } }) };
  const silent = updateClip(timeline, id, { volume: 0, keys: withoutKeys(clip, ['volume']), isHeard: undefined });
  return { timeline: placeFree(silent, sound, 'music'), newId: sound.id };
};

/** Adds videos between the clips closest to the time, and music at the time itself. */
export const addMedia = (timeline: Timeline, items: NewClip[], time: number): { timeline: Timeline; ids: string[] } => {
  const created = items.map((item) => ({
    kind: item.kind,
    clip: {
      id: createId(),
      trackId: VIDEO_TRACK_ID,
      mediaId: item.id,
      start: 0,
      ...getNewPart(item),
      fit: 'fill' as const,
      // The song gets quieter under it
      ...(item.isVoice && { isSound: true, isHeard: true }),
    },
  }));
  const videos = created.filter(({ kind }) => kind !== 'music').map(({ clip }) => clip);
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

/** Puts a voice where it was recorded. Skip is how much of the file came before that. */
export const addVoice = (timeline: Timeline, media: NewClip, start: number, skip: number): { timeline: Timeline; newId: string } => {
  const id = createId();
  const offset = Math.min(Math.round(skip), Math.max(0, media.duration - MIN_DURATION));
  const clip: Clip = { id, trackId: '', mediaId: media.id, start: Math.round(start), duration: media.duration - offset, offset, fit: 'fill', isSound: true, isHeard: true };
  return { timeline: placeFree(timeline, clip, 'music'), newId: id };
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
  // Both halves together zoom like the whole clip did
  const { zoom } = clip;
  const middle = zoom && !zoom.over ? zoom.from + ((zoom.to - zoom.from) * length) / clip.duration : 1;
  const second: Clip = {
    ...clip,
    id: createId(),
    start: time,
    duration: clip.duration - length,
    offset: clip.isReversed ? clip.offset : getMediaTime(clip, time),
    dissolve: undefined,
    transition: undefined,
    fadeIn: undefined,
    zoom: zoom && !zoom.over ? { ...zoom, from: middle } : undefined,
  };
  const first: Clip = { ...withDuration(clip, length), fadeOut: undefined, tail: undefined, zoom: zoom && !zoom.over ? { ...zoom, to: middle } : zoom };
  const clips = timeline.clips.flatMap((current) => (current.id === id ? [first, shiftPoints(second, length)] : [current]));
  return { timeline: { ...timeline, clips }, newId: second.id };
};

/** Stops the picture at a time for this long, and then the clip goes on. */
export const freezeFrame = (timeline: Timeline, id: string, time: number, duration: number): { timeline: Timeline; newId: string } | null => {
  const clip = timeline.clips.find((current) => current.id === id);
  if (!clip) {
    return null;
  }
  const at = clamp(time, clip.start, getEnd(clip) - 1);
  const parts = splitClip(timeline, id, at);
  // Too close to an edge for two halves, so it goes before or after the whole clip
  const isBefore = !parts && at - clip.start < clip.duration / 2;
  const start = parts ? at : isBefore ? clip.start : getEnd(clip);
  const { zoom } = clip;
  const close = zoom && !zoom.over ? zoom.from + ((zoom.to - zoom.from) * (at - clip.start)) / clip.duration : 1;
  const still: Clip = {
    ...omit(holdAt(clip, at), ['speed', 'ramp', 'isReversed', 'hasSpeedSound', 'isHeard', 'wasHeard', 'hasCleanVoice', 'dissolve', 'transition', 'fadeIn', 'fadeOut', 'tail', 'points', 'keys', 'move']),
    id: createId(),
    start,
    duration: Math.round(duration),
    offset: getMediaTime(clip, at),
    isFrozen: true,
    zoom: close === 1 ? undefined : { from: close, to: close },
  };
  const split = parts?.timeline ?? timeline;
  const after = parts?.newId ?? (isBefore ? id : null);
  if (clip.trackId === VIDEO_TRACK_ID) {
    const videos = getVideoClips(split);
    const index = after ? videos.findIndex((current) => current.id === after) : videos.findIndex((current) => current.id === id) + 1;
    return { timeline: layOut(split, [...videos.slice(0, index), still, ...videos.slice(index)]), newId: still.id };
  }
  // What comes after it on top of the video moves to a later time, on another track when there's no room
  const rest = split.clips.find((current) => current.id === after);
  const kind = getTrack(timeline, clip.trackId)?.kind ?? 'layer';
  const without = { ...split, clips: split.clips.filter((current) => current !== rest) };
  const withStill = placeFree(without, still, kind);
  return { timeline: rest ? placeFree(withStill, { ...rest, start: rest.start + still.duration }, kind) : withStill, newId: still.id };
};

export const removeClips = (timeline: Timeline, ids: string[]): Timeline => {
  const clips = timeline.clips.filter(({ id }) => !ids.includes(id));
  // Titles and layers come back with a new track, so an empty one would only take up room
  const tracks = timeline.tracks.filter(({ id, kind }) => (kind !== 'text' && kind !== 'layer' && kind !== 'effect') || clips.some(({ trackId }) => trackId === id));
  const next = { ...timeline, tracks, clips };
  return layOut(next, getVideoClips(next));
};

/** Takes a file out of the video, with every clip of it. */
export const removeFile = (timeline: Timeline, mediaId: string): Timeline => {
  const ids = timeline.clips.filter((clip) => clip.mediaId === mediaId).map(({ id }) => id);
  const styledFrom = timeline.styledFrom?.filter((part) => part.mediaId !== mediaId);
  if (ids.length === 0 && styledFrom?.length === timeline.styledFrom?.length) {
    return timeline;
  }
  return { ...removeClips(timeline, ids), ...(styledFrom && { styledFrom }) };
};

export interface CopiedClip {
  clip: Clip;
  /** Its track can be gone when it's pasted. */
  kind: TrackKind;
}

export const duplicateClip = (timeline: Timeline, id: string): { timeline: Timeline; newId: string } | null => {
  const clip = timeline.clips.find((current) => current.id === id);
  if (!clip) {
    return null;
  }
  const copy = { ...clip, id: createId(), start: getEnd(clip) };
  if (clip.trackId !== VIDEO_TRACK_ID) {
    return { timeline: placeFree(timeline, copy, getTrack(timeline, clip.trackId)?.kind ?? 'music'), newId: copy.id };
  }
  const videos = getVideoClips(timeline).flatMap((current) => (current.id === id ? [current, copy] : [current]));
  return { timeline: layOut(timeline, videos), newId: copy.id };
};

/** The place a video clip would take if its middle was at this time. */
export const getDropIndex = (timeline: Timeline, ids: string[], middle: number): number => {
  let start = 0;
  let index = 0;
  for (const clip of getVideoClips(timeline).filter(({ id }) => !ids.includes(id))) {
    if (middle <= start + clip.duration / 2) {
      break;
    }
    start += clip.duration;
    index += 1;
  }
  return index;
};

/** Never cuts a clip in two: in the main video it goes to the cut that is closest to this time. Several clips stay as far apart as they were. */
export const pasteClips = (timeline: Timeline, copied: CopiedClip[], time: number): { timeline: Timeline; newIds: string[] } => {
  const added = orderBy(copied, ({ clip }) => clip.start).map(({ clip, kind }) => ({ clip: { ...clip, id: createId() }, kind }));
  const newIds = added.map(({ clip }) => clip.id);
  const isMain = ({ clip }: CopiedClip) => clip.trackId === VIDEO_TRACK_ID;
  const block = added.filter(isMain).map(({ clip }) => clip);
  const videos = getVideoClips(timeline);
  const index = getDropIndex(timeline, [], time);
  const withVideos = block.length > 0 ? layOut(timeline, [...videos.slice(0, index), ...block, ...videos.slice(index)]) : timeline;
  const first = withVideos.clips.find(({ id }) => id === block[0]?.id);
  // What was over a video stays over that video
  const moved = first && block[0] ? first.start - block[0].start : Math.round(time) - (added[0]?.clip.start ?? 0);
  return {
    newIds,
    timeline: added.filter((item) => !isMain(item)).reduce((result, { clip, kind }) => placeFree(result, { ...clip, start: Math.max(0, clip.start + moved) }, kind), withVideos),
  };
};

/** Puts copies right after the last one of these clips. */
export const duplicateClips = (timeline: Timeline, ids: string[]): { timeline: Timeline; newIds: string[] } => {
  const clips = timeline.clips.filter(({ id }) => ids.includes(id));
  if (clips.length === 1) {
    const result = duplicateClip(timeline, clips[0].id);
    return { timeline: result?.timeline ?? timeline, newIds: result ? [result.newId] : [] };
  }
  const videos = clips.filter(({ trackId }) => trackId === VIDEO_TRACK_ID);
  const end = Math.max(0, ...(videos.length > 0 ? videos : clips).map(getEnd));
  return pasteClips(timeline, clips.map((clip) => ({ clip, kind: getTrack(timeline, clip.trackId)?.kind ?? 'music' })), end);
};

/** Several clips end up next to each other. */
export const moveVideoClips = (timeline: Timeline, ids: string[], index: number): Timeline => {
  const [moving, others] = partition(getVideoClips(timeline), ({ id }) => ids.includes(id));
  return moving.length === 0 ? timeline : layOut(timeline, [...others.slice(0, index), ...moving, ...others.slice(index)]);
};

/** The clips on either side, which music can't be dragged over. */
const getRoom = (timeline: Timeline, clip: Clip, movingIds = [clip.id]): { from: number; to: number } => {
  const others = getTrackClips(timeline, clip.trackId).filter(({ id }) => !movingIds.includes(id));
  return {
    from: Math.max(0, ...others.filter((other) => getEnd(other) <= clip.start).map(getEnd)),
    to: Math.min(Infinity, ...others.filter((other) => other.start >= getEnd(clip)).map(({ start }) => start)),
  };
};

/** How long a clip can get before it meets the next one on its track. */
export const getRoomToGrow = (timeline: Timeline, clip: Clip): number => getRoom(timeline, clip).to - clip.start;

export type ClipOrder = 'date' | 'name' | 'reversed';

/** Puts all clips of the main video in another order, or only these, in the places they have now. What has no date goes last, by name. */
export const sortClips = (timeline: Timeline, order: ClipOrder, byId: Record<string, Pick<Media, 'name' | 'filmedAt'> | undefined>, ids?: string[]): Timeline => {
  const clips = getVideoClips(timeline);
  const moving = clips.filter(({ id }) => !ids || ids.includes(id));
  const compareNames = (a: Clip, b: Clip) => (byId[a.mediaId]?.name ?? '').localeCompare(byId[b.mediaId]?.name ?? '', undefined, { numeric: true });
  const sorted = order === 'reversed' ? [...moving].reverse() : [...moving].sort(compareNames);
  if (order === 'date') {
    const getDate = ({ mediaId }: Clip) => byId[mediaId]?.filmedAt ?? Infinity;
    sorted.sort((a, b) => (getDate(a) === getDate(b) ? 0 : getDate(a) - getDate(b)));
  }
  const places = new Map(moving.map(({ id }, index) => [id, sorted[index]]));
  return layOut(
    timeline,
    clips.map((clip) => places.get(clip.id) ?? clip),
  );
};

export const moveMusicClip = (timeline: Timeline, id: string, start: number): Timeline => {
  const clip = timeline.clips.find((current) => current.id === id);
  if (!clip) {
    return timeline;
  }
  const { from, to } = getRoom(timeline, clip);
  return replaceClip(timeline, { ...clip, start: Math.round(clamp(start, from, to - clip.duration)) });
};

/** Moves what can only be heard to this time, on another track where its own has no room. */
export const moveSound = (timeline: Timeline, id: string, start: number): Timeline => {
  const clip = timeline.clips.find((current) => current.id === id);
  return clip ? placeFree(removeClips(timeline, [id]), { ...clip, start: Math.round(start) }, 'music', clip.trackId) : timeline;
};

/** Moves everything that isn't in the main video by the same time, as far as all of it has room. */
export const moveTogether = (timeline: Timeline, ids: string[], change: number): Timeline => {
  const moving = timeline.clips.filter((clip) => ids.includes(clip.id) && clip.trackId !== VIDEO_TRACK_ID && !getTrack(timeline, clip.trackId)?.isLocked);
  if (moving.length === 0) {
    return timeline;
  }
  const movingIds = moving.map(({ id }) => id);
  const rooms = moving.map((clip) => ({ clip, room: getRoom(timeline, clip, movingIds) }));
  const least = Math.max(...rooms.map(({ clip, room }) => room.from - clip.start));
  const most = Math.min(...rooms.map(({ clip, room }) => room.to - getEnd(clip)));
  const moved = Math.round(clamp(change, least, most));
  return { ...timeline, clips: timeline.clips.map((clip) => (movingIds.includes(clip.id) ? { ...clip, start: clip.start + moved } : clip)) };
};

export const trimEnd = (timeline: Timeline, id: string, end: number, mediaDuration: number): Timeline => {
  const clip = timeline.clips.find((current) => current.id === id);
  if (!clip) {
    return timeline;
  }
  const room = clip.trackId === VIDEO_TRACK_ID ? Infinity : getRoom(timeline, clip).to - clip.start;
  const longest = Math.min(getLongest(clip, mediaDuration), room);
  return replaceClip(timeline, fitPoints(withDuration(clip, Math.round(clamp(end - clip.start, MIN_DURATION, longest))), clip));
};

/** As long as someone asks for, even where that needs a little of the file from before the clip's start. */
export const setClipLength = (timeline: Timeline, id: string, duration: number, mediaDuration: number): Timeline => {
  const clip = timeline.clips.find((current) => current.id === id);
  if (!clip) {
    return timeline;
  }
  const span = Math.round(duration * getSpeed(clip));
  const offset = clip.isReversed ? Math.max(clip.offset, span - getSpan(clip)) : Math.min(clip.offset, Math.max(0, mediaDuration - span));
  // The points on a clip's speed belong to their place in the file
  const moved = clip.ramp ? timeline : setMoment(timeline, id, offset, mediaDuration);
  return trimEnd(moved, id, clip.start + duration, mediaDuration);
};

/** Video clips keep their place and get shorter, so what comes after moves up. Music begins later instead. */
export const trimStart = (timeline: Timeline, id: string, start: number, mediaDuration: number): Timeline => {
  const clip = timeline.clips.find((current) => current.id === id);
  if (!clip) {
    return timeline;
  }
  const isVideo = clip.trackId === VIDEO_TRACK_ID;
  // Titles, photos and frozen pictures have nothing before their start, so they can always begin earlier
  const isEndless = clip.isFrozen || mediaDuration === NO_END;
  const before = isEndless ? Infinity : clip.isReversed ? getTimeBetween(clip, clip.offset + getSpan(clip), mediaDuration) : getTimeBetween(clip, 0, clip.offset);
  const from = Math.max(clip.start - before, isVideo ? -Infinity : getRoom(timeline, clip).from);
  const change = Math.round(clamp(start, from, getEnd(clip) - MIN_DURATION)) - clip.start;
  const next: Clip = {
    ...clip,
    start: isVideo ? clip.start : clip.start + change,
    duration: clip.duration - change,
    offset: isEndless || clip.isReversed ? clip.offset : Math.round(goOn(clip, clip.offset, change)),
  };
  return replaceClip(timeline, fitPoints(next, clip, change));
};

export const setShape = (timeline: Timeline, shape: Shape): Timeline => ({ ...timeline, shape });

/** Someone who mutes a row means all of it, also the clips they wanted to hear. Those come back with the row. */
const muteHeard = (clip: Clip, isMuted: boolean): Clip => {
  if (isMuted) {
    return clip.isHeard ? { ...clip, isHeard: undefined, wasHeard: true } : clip;
  }
  return clip.wasHeard ? { ...clip, isHeard: true, wasHeard: undefined } : clip;
};

export const updateTrack = (timeline: Timeline, id: string, change: Partial<Pick<Track, 'isMuted' | 'isLocked'>>): Timeline => ({
  ...timeline,
  tracks: timeline.tracks.map((track) => (track.id === id ? { ...track, ...change } : track)),
  clips: change.isMuted === undefined ? timeline.clips : timeline.clips.map((clip) => (clip.trackId === id ? muteHeard(clip, change.isMuted === true) : clip)),
});

/** Every place a dragged edge can stick to. */
export const getSnapPoints = (timeline: Timeline, movingIds: string[], playhead: number): number[] => {
  const moving = timeline.clips.find(({ id }) => id === movingIds[0]);
  const isMovingVideo = moving?.trackId === VIDEO_TRACK_ID;
  return timeline.clips
    .filter((clip) => !movingIds.includes(clip.id) && !(isMovingVideo && clip.trackId === VIDEO_TRACK_ID))
    .flatMap((clip) => [clip.start, getEnd(clip)])
    .concat(0, playhead);
};

/** Where the red line likes to stop: every cut, and the start and end of everything else. */
export const getEdges = (timeline: Timeline): number[] => uniq(timeline.clips.flatMap((clip) => [clip.start, getEnd(clip)]).concat(0));

export const findSnap = (time: number, points: number[], reach: number): number | null => {
  const closest = minBy(points, (point) => Math.abs(point - time));
  return closest !== undefined && Math.abs(closest - time) <= reach ? closest : null;
};
