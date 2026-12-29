import { clamp, mapValues, omit, omitBy, orderBy } from 'lodash-es';
import { getSmallestView, USUAL_VIEW } from './framing';
import { KEY_NAMES, TICKS_PER_SECOND, type Clip, type Crop, type Grade, type KeyEase, type KeyName, type KeyPoint } from './types';

/** Two points closer than this are the same one, in ticks. */
export const SAME_POINT = TICKS_PER_SECOND / 50;

export const GRADES = ['exposure', 'contrast', 'highlights', 'shadows', 'warmth', 'tint', 'saturation'] as const satisfies readonly KeyName[];
/** Where a clip is, how large it is and how it's turned. */
export const WHERE = ['x', 'y', 'size', 'turn'] as const satisfies readonly KeyName[];
const CROPS = { cropLeft: 'left', cropRight: 'right', cropTop: 'top', cropBottom: 'bottom' } as const satisfies Partial<Record<KeyName, keyof Crop>>;
type CropName = keyof typeof CROPS;

const isGrade = (name: KeyName): name is (typeof GRADES)[number] & keyof Grade => (GRADES as readonly KeyName[]).includes(name);
export const isWhere = (name: KeyName): name is (typeof WHERE)[number] => (WHERE as readonly KeyName[]).includes(name);
const isCrop = (name: KeyName): name is CropName => name in CROPS;

export const NO_CROP: Crop = { left: 0, right: 0, top: 0, bottom: 0 };

/** One value of a clip, the way it is without any points. */
export const readValue = (clip: Clip, name: KeyName): number => {
  if (isGrade(name)) {
    return clip.grade?.[name] ?? 0;
  }
  if (isCrop(name)) {
    return clip.crop?.[CROPS[name]] ?? 0;
  }
  if (isWhere(name)) {
    return (clip.place ?? clip.view ?? USUAL_VIEW)[name];
  }
  switch (name) {
    case 'opacity':
      return clip.place ? clip.place.opacity : (clip.opacity ?? 1);
    case 'volume':
      return clip.volume ?? 1;
    case 'look':
      return clip.look?.strength ?? 1;
    case 'effect':
      return clip.effect?.strength ?? 0;
    default:
      return clip.blur ?? 0;
  }
};

const writeValue = (clip: Clip, name: KeyName, value: number): Clip => {
  if (isGrade(name)) {
    return { ...clip, grade: { ...clip.grade, [name]: value } };
  }
  if (isCrop(name)) {
    return { ...clip, crop: { ...NO_CROP, ...clip.crop, [CROPS[name]]: value } };
  }
  if (isWhere(name)) {
    const smallest = clip.place ? 0.01 : getSmallestView(clip.fit);
    const next = { [name]: name === 'size' ? Math.max(smallest, value) : value };
    return clip.place ? { ...clip, place: { ...clip.place, ...next } } : { ...clip, view: { ...USUAL_VIEW, ...clip.view, ...next } };
  }
  switch (name) {
    case 'opacity':
      return clip.place ? { ...clip, place: { ...clip.place, opacity: value } } : { ...clip, opacity: value };
    case 'volume':
      return { ...clip, volume: value };
    case 'look':
      return clip.look ? { ...clip, look: { ...clip.look, strength: value } } : clip;
    case 'effect':
      return clip.effect ? { ...clip, effect: { ...clip.effect, strength: value } } : clip;
    default:
      return { ...clip, blur: value };
  }
};

/** How fast a value changes at every point. Never past a point, and it begins and ends softly. */
const getSlopes = (times: number[], values: number[]): number[] => {
  const steps = times.slice(1).map((time, index) => (values[index + 1] - values[index]) / Math.max(1, time - times[index]));
  return values.map((_, index) => {
    const [before, after] = [steps[index - 1], steps[index]];
    return before === undefined || after === undefined || before * after <= 0 ? 0 : (2 * before * after) / (before + after);
  });
};

const bend = (part: number, ease: KeyEase): number => {
  switch (ease) {
    case 'even':
      return part;
    case 'start':
      return part ** 2.4;
    case 'end':
      return 1 - (1 - part) ** 2.4;
    default:
      return 0;
  }
};

/** A value on its way from point to point, at a time from the start of the clip. */
export const followValue = <T extends { at: number; ease?: KeyEase }>(points: T[], at: number, getValue: (point: T) => number): number => {
  const next = points.findIndex((point) => point.at > at);
  if (next <= 0) {
    return getValue(next === 0 ? points[0] : points[points.length - 1]);
  }
  const [from, to] = [points[next - 1], points[next]];
  const [first, last] = [getValue(from), getValue(to)];
  const length = to.at - from.at;
  const part = (at - from.at) / length;
  if (from.ease) {
    return first + (last - first) * bend(part, from.ease);
  }
  const slopes = getSlopes(
    points.map((point) => point.at),
    points.map(getValue),
  );
  const [square, cube] = [part ** 2, part ** 3];
  return (2 * cube - 3 * square + 1) * first + (cube - 2 * square + part) * length * slopes[next - 1] + (3 * square - 2 * cube) * last + (cube - square) * length * slopes[next];
};

const getValueAt = (points: KeyPoint[], at: number): number => followValue(points, at, ({ value }) => value);
const isSame = (one: number, other: number): boolean => Math.abs(one - other) < SAME_POINT;
const getKeyed = ({ keys }: Pick<Clip, 'keys'>): KeyName[] => KEY_NAMES.filter((name) => keys?.[name]?.length);

/** The clip with every value it has at one moment. */
export const holdKeys = (clip: Clip, time: number): Clip =>
  clip.keys ? getKeyed(clip).reduce((held, name) => writeValue(held, name, getValueAt(clip.keys?.[name] ?? [], time - clip.start)), clip) : clip;

export const getKey = ({ keys, start }: Clip, name: KeyName, time: number): KeyPoint | undefined => keys?.[name]?.find(({ at }) => isSame(at, time - start));

const cleanKeys = (keys: NonNullable<Clip['keys']>): Clip['keys'] => {
  const kept = omitBy(keys, (points) => !points?.length);
  return Object.keys(kept).length > 0 ? kept : undefined;
};

/** Nobody can see a point outside of its clip. */
export const toInside = ({ start, duration }: Clip, time: number): number => clamp(time, start, start + duration);

/** For what replaces everything that was there before it, which is all color work unless someone says otherwise. */
export const withoutKeys = ({ keys }: Clip, names: readonly KeyName[] = [...GRADES, 'look']): Clip['keys'] => cleanKeys(omit(keys, names));

/** Remembers a value at one moment. */
export const addKey = (clip: Clip, name: KeyName, time: number, value = readValue(holdKeys(clip, time), name)): Clip['keys'] => {
  const known = getKey(clip, name, time);
  const at = known?.at ?? Math.round(time - clip.start);
  const others = (clip.keys?.[name] ?? []).filter((point) => point !== known);
  return { ...clip.keys, [name]: orderBy([...others, { ...known, at, value }], 'at') };
};

/** Without its last point, a value stays what it was there. */
export const dropKey = (clip: Clip, name: KeyName, time: number): Partial<Clip> => {
  const gone = getKey(clip, name, time);
  const points = clip.keys?.[name]?.filter((point) => point !== gone) ?? [];
  return points.some(({ at }) => at >= 0 && at <= clip.duration) ? { keys: { ...clip.keys, [name]: points } } : dropKeys(clip, [name], time);
};

export const dropKeys = (clip: Clip, names: readonly KeyName[], time: number): Partial<Clip> => {
  const held = holdKeys({ ...clip, keys: cleanKeys(omitBy(clip.keys, (_, name) => !names.includes(name as KeyName))) }, time);
  const { opacity, blur, volume, look, effect, grade, crop, place, view } = held;
  return { opacity, blur, volume, look, effect, grade, crop, place, view, keys: cleanKeys(omit(clip.keys, names)) };
};

/** Values with points get a new one at this time, and only the ones that someone really changed. Shown is what was on the screen. */
export const keepKeys = (clip: Clip, time: number, change: Partial<Clip>, shown: Clip): Partial<Clip> => {
  if (!clip.keys || 'keys' in change) {
    return change;
  }
  const gone: KeyName[] = [...('effect' in change && !change.effect ? (['effect'] as const) : []), ...('look' in change && !change.look?.id ? (['look'] as const) : [])];
  const start = { ...clip, keys: cleanKeys(omit(clip.keys, gone)) };
  const next = { ...shown, ...change };
  const keys = getKeyed(start).reduce((all, name) => {
    const value = readValue(next, name);
    return Math.abs(value - readValue(shown, name)) < 1e-6 ? all : addKey({ ...start, keys: all }, name, time, value);
  }, start.keys);
  return keys === clip.keys ? change : { ...change, keys };
};

const changeTimes = <T extends Pick<Clip, 'keys'>>(clip: T, getTime: (at: number) => number): T =>
  clip.keys ? { ...clip, keys: mapValues(clip.keys, (points) => points?.map((point) => ({ ...point, at: getTime(point.at) }))) } : clip;

export const shiftKeys = <T extends Pick<Clip, 'keys'>>(clip: T, by: number): T => (by === 0 ? clip : changeTimes(clip, (at) => at - by));
export const stretchKeys = <T extends Pick<Clip, 'keys'>>(clip: T, factor: number): T => (factor === 1 ? clip : changeTimes(clip, (at) => Math.round(at * factor)));

/** Every moment of a clip with a point, once. Ready-made moves have points nobody made by hand. */
export const getKeyTimes = ({ keys, points, move }: Clip): number[] => {
  const all = [...(move ? [] : (points ?? []).map(({ at }) => at)), ...Object.values(keys ?? {}).flatMap((list) => list?.map(({ at }) => at) ?? [])];
  return orderBy(all).filter((at, index, sorted) => index === 0 || !isSame(at, sorted[index - 1]));
};

const changeMoment = <T extends { at: number }>(list: T[] | undefined, at: number, change: (point: T) => T | null): T[] | undefined => {
  const changed = list?.filter((point) => isSame(point.at, at)).map(change) ?? [];
  if (!list || changed.length === 0) {
    return list;
  }
  const kept = changed.filter((point) => point !== null);
  // Where it lands on another point, that one makes room
  const others = list.filter((point) => !isSame(point.at, at) && !kept.some((moved) => isSame(moved.at, point.at)));
  return orderBy([...others, ...kept], 'at');
};

const changeAll = (clip: Clip, at: number, change: <T extends { at: number; ease?: KeyEase }>(point: T) => T): Partial<Clip> => ({
  points: clip.move ? clip.points : changeMoment(clip.points, at, change),
  keys: clip.keys && mapValues(clip.keys, (points) => changeMoment(points, at, change)),
});

/** Moves everything that has a point at one moment to another one. */
export const moveKeys = (clip: Clip, from: number, to: number): Partial<Clip> => {
  const at = Math.round(clamp(to, 0, clip.duration));
  return changeAll(clip, from, (point) => ({ ...point, at }));
};

/** How the values go on from here to their next point. Without one it's soft on both sides. */
export const setEase = (clip: Clip, at: number, ease: KeyEase | undefined): Partial<Clip> => changeAll(clip, at, (point) => ({ ...point, ease }));

export const getEase = ({ keys, points }: Clip, at: number): KeyEase | undefined =>
  [...(points ?? []), ...Object.values(keys ?? {}).flatMap((list) => list ?? [])].find((point) => isSame(point.at, at))?.ease;
