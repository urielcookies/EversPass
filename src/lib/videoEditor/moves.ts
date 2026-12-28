import { clamp, isEqual, omit, orderBy } from 'lodash-es';
import { getSmallestView, type View } from './framing';
import { dropKey, followValue, getKey, holdKeys, keepKeys, SAME_POINT, shiftKeys, stretchKeys, toInside } from './keyPoints';
import { KEY_NAMES, TICKS_PER_SECOND, type Clip, type MoveId, type MovePoint, type Place } from './types';

const SLIDE = 0.7 * TICKS_PER_SECOND;
const GROWTH = 1.6;
/** Farther than this from the frame's middle, nothing that slides in shows yet. */
const OUTSIDE = 0.5;
const [LEAST_ON_PATH, MOST_ON_PATH] = [3, 16];
/** How far apart the points of a drawn path are, as a part of the frame. */
const PATH_STEP = 0.07;

export const MOVES: { id: Exclude<MoveId, 'path'>; name: string }[] = [
  { id: 'slide', name: 'Slide in' },
  { id: 'grow', name: 'Grow' },
  { id: 'shrink', name: 'Shrink' },
];

const toPlace = ({ x, y, size, turn, opacity }: Place): Place => ({ x, y, size, turn, opacity });

const followAll = (points: MovePoint[], at: number): Place => ({
  x: followValue(points, at, (point) => point.x),
  y: followValue(points, at, (point) => point.y),
  size: Math.max(0.01, followValue(points, at, (point) => point.size)),
  turn: followValue(points, at, (point) => point.turn),
  opacity: clamp(followValue(points, at, (point) => point.opacity), 0, 1),
});

/** Where something on top of the video is at a time. */
export const getPlaceAt = ({ place, points, start }: Clip, time: number): Place | undefined => (place && points?.length ? followAll(points, time - start) : place);

/** How the picture of a clip is placed at a time. */
export const getViewAt = ({ view, points, place, start, fit }: Clip, time: number): View | undefined => {
  if (place || !points?.length) {
    return view;
  }
  const { x, y, size, turn } = followAll(points, time - start);
  return { x, y, turn, size: Math.max(getSmallestView(fit), size) };
};

/** Every way the picture of a clip is ever placed. */
export const getViews = (clip: Clip): (View | undefined)[] => (clip.points?.length && !clip.place ? clip.points : [clip.view]);

export const getLargestPlace = ({ place, points }: Clip): number => (place ? Math.max(place.size, ...(points ?? []).map(({ size }) => size)) : 1);

/** The clip as it is at one moment, for whatever shows or changes it. */
export const holdAt = (clip: Clip, time: number): Clip => holdKeys(clip.points?.length ? { ...clip, place: getPlaceAt(clip, time), view: getViewAt(clip, time) } : clip, time);

export const getPoint = ({ points, start }: Clip, time: number): MovePoint | undefined => points?.find(({ at }) => Math.abs(at - (time - start)) < SAME_POINT);

const getNow = (clip: Clip, time: number): Place => {
  const { place, view } = holdAt(clip, time);
  return place ?? { x: view?.x ?? 0, y: view?.y ?? 0, size: view?.size ?? 1, turn: view?.turn ?? 0, opacity: 1 };
};

/** Remembers where the clip is right now, or goes to somewhere else by then. */
export const setPoint = (clip: Clip, time: number, place: Place = getNow(clip, time)): Partial<Clip> => {
  const at = getPoint(clip, time)?.at ?? Math.round(time - clip.start);
  const others = (clip.points ?? []).filter((point) => point.at !== at);
  return { move: undefined, points: orderBy([...others, { ...toPlace(place), at, ease: getPoint(clip, time)?.ease }], 'at') };
};

export const removePoint = (clip: Clip, time: number): Partial<Clip> => {
  const gone = getPoint(clip, time);
  const points = clip.points?.filter((point) => point !== gone);
  // Points outside of the clip can't be seen, so without another one inside it stays where it is
  return points?.some(({ at }) => at >= 0 && at < clip.duration) ? { points, move: undefined } : stopMoving(clip, time);
};

export const stopMoving = (clip: Clip, time: number): Partial<Clip> => {
  const { place, view } = holdAt(clip, time);
  return { points: undefined, move: undefined, place, view };
};

/** Puts a clip that moves somewhere. A ready-made move comes along, and otherwise that's where the clip is at this time. */
const placeAt = (clip: Clip, time: number, { place, view }: Partial<Clip>): Partial<Clip> => {
  const now = getNow(clip, time);
  const next: Place = place ?? { x: view?.x ?? 0, y: view?.y ?? 0, size: view?.size ?? 1, turn: view?.turn ?? 0, opacity: 1 };
  if (!clip.move || !clip.place) {
    return setPoint(clip, time, next);
  }
  const shift = (old: Place): Place => ({
    x: old.x + next.x - now.x,
    y: old.y + next.y - now.y,
    size: (old.size * next.size) / now.size,
    turn: old.turn + next.turn - now.turn,
    opacity: clamp(old.opacity + next.opacity - now.opacity, 0, 1),
  });
  return {
    place: shift(clip.place),
    // What waits outside the frame stays there
    points: clip.points?.map((point) => ({ ...shift(point), at: point.at, ...(Math.abs(point.x - 0.5) > OUTSIDE && { x: point.x }) })),
  };
};

/** Any change to a clip. Values that change while it plays count for the red line's time. */
export const changeAt = (clip: Clip, time: number, change: Partial<Clip>): Partial<Clip> => {
  const at = toInside(clip, time);
  const shown = holdAt(clip, at);
  const kept = keepKeys(clip, at, change, shown);
  const isOnlyLight = kept.place !== undefined && clip.keys?.opacity !== undefined && isEqual(omit(kept.place, 'opacity'), omit(shown.place, 'opacity'));
  if (!clip.points?.length || !('place' in kept || 'view' in kept) || isOnlyLight) {
    return isOnlyLight ? omit(kept, 'place') : kept;
  }
  const rest = omit(kept, ['place', 'view']);
  // Another fit only says how large the picture has to be at least, and the points know that already
  return 'fit' in kept ? rest : { ...rest, ...placeAt(clip, time, kept) };
};

/** Forgets everything that a clip remembers at one moment, which is a time from its start. */
export const removeMoment = (clip: Clip, at: number): Partial<Clip> => {
  const time = clip.start + at;
  const change = KEY_NAMES.reduce<Partial<Clip>>((all, name) => (getKey(clip, name, time) ? { ...all, ...dropKey({ ...clip, ...all }, name, time) } : all), {});
  return !clip.move && getPoint(clip, time) ? { ...change, ...removePoint({ ...clip, ...change }, time) } : change;
};

/** Width is how much of the frame it takes from left to right. */
export const makeMove = (clip: Clip, move: Exclude<MoveId, 'path'>, width: number): Partial<Clip> => {
  const { place, duration } = clip;
  if (!place) {
    return {};
  }
  const [begin, end] = [{ ...place, at: 0 }, { ...place, at: duration }];
  const isLeft = place.x <= 0.5;
  switch (move) {
    case 'slide':
      return { move, points: [{ ...begin, x: isLeft ? -width / 2 - 0.02 : 1 + width / 2 + 0.02 }, { ...end, at: Math.round(Math.min(SLIDE, duration / 2)) }] };
    case 'grow':
      return { move, points: [begin, { ...end, size: place.size * GROWTH }] };
    default:
      return { move, points: [{ ...begin, size: place.size * GROWTH }, end] };
  }
};

/** Follows a line that someone drew, always equally fast. */
export const followPath = (clip: Clip, drawn: { x: number; y: number }[]): Partial<Clip> | null => {
  const { place, duration } = clip;
  const lengths = drawn.reduce<number[]>((sums, point, index) => [...sums, index === 0 ? 0 : sums[index - 1] + Math.hypot(point.x - drawn[index - 1].x, point.y - drawn[index - 1].y)], []);
  const whole = lengths[lengths.length - 1] ?? 0;
  if (!place || whole < PATH_STEP) {
    return null;
  }
  const count = clamp(Math.round(whole / PATH_STEP), LEAST_ON_PATH, MOST_ON_PATH);
  const points = Array.from({ length: count }, (_, index): MovePoint => {
    const part = index / (count - 1);
    const next = Math.max(1, lengths.findIndex((length) => length >= whole * part - 1e-9));
    const [from, to] = [drawn[next - 1], drawn[next]];
    const between = (whole * part - lengths[next - 1]) / Math.max(1e-9, lengths[next] - lengths[next - 1]);
    return { ...place, x: from.x + (to.x - from.x) * between, y: from.y + (to.y - from.y) * between, at: Math.round(duration * part) };
  });
  return { move: 'path', points };
};

type Moving = Pick<Clip, 'points' | 'keys'>;

/** A clip begins later in what it was, so its points are sooner. */
export const shiftPoints = <T extends Moving>(clip: T, by: number): T =>
  shiftKeys(clip.points ? { ...clip, points: clip.points.map((point) => ({ ...point, at: point.at - by })) } : clip, by);

const stretchMove = <T extends Moving>(clip: T, factor: number): T =>
  clip.points && factor !== 1 ? { ...clip, points: clip.points.map((point) => ({ ...point, at: Math.round(point.at * factor) })) } : clip;
export const stretchPoints = <T extends Moving>(clip: T, factor: number): T => stretchKeys(stretchMove(clip, factor), factor);

/** After a clip got shorter or longer. Ready-made moves still take as long as the clip, and points stay with their pictures. Later is how much of its start is gone. */
export const fitPoints = (clip: Clip, before: Clip, later = 0): Clip =>
  clip.move ? shiftKeys(clip.move === 'slide' ? clip : stretchMove(clip, clip.duration / before.duration), later) : shiftPoints(clip, later);
