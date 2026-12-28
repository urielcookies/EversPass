import { clamp, isEqual, range, sortBy } from 'lodash-es';
import { toTicks, type RampPoint } from './types';

export const SLOWEST_RAMP = 0.1;
export const FASTEST_RAMP = 8;
/** Slower than this, most clips have too few pictures to look smooth. */
const SLOW = 0.5;
const FAST = 3;
/** Between two points, the speed changes in this many small steps. */
const STEPS = 32;
/** Closer together than this, the speed would jump. */
export const CLOSEST_POINTS = toTicks(0.02);
/** When beats come faster than this, only every second or fourth of them counts. */
const SHORTEST_GAP = toTicks(0.9);

const RAMPS = {
  slowMiddle: [[0, FAST], [0.3, FAST], [0.45, SLOW], [0.55, SLOW], [0.7, FAST], [1, FAST]],
  fastMiddle: [[0, 1], [0.2, 1], [0.35, 4], [0.65, 4], [0.8, 1], [1, 1]],
  fastStart: [[0, 4], [0.5, 4], [0.7, SLOW], [1, SLOW]],
  fastEnd: [[0, SLOW], [0.3, SLOW], [0.5, 4], [1, 4]],
  waves: [[0, FAST], [1 / 6, SLOW], [2 / 6, FAST], [3 / 6, SLOW], [4 / 6, FAST], [5 / 6, SLOW], [1, FAST]],
} as const satisfies Record<string, readonly (readonly [number, number])[]>;
export type RampId = keyof typeof RAMPS;
export const RAMP_IDS = Object.keys(RAMPS) as RampId[];

/** The part of its file a clip goes through, in ticks. */
export interface RampPart {
  offset: number;
  span: number;
}

const ease = (part: number): number => part * part * (3 - 2 * part);

/** How far the file is after how much time, both counted in ticks from the first point. */
interface Table {
  files: number[];
  times: number[];
  first: number;
  last: number;
}

const tables = new WeakMap<readonly RampPoint[], Table>();

const getTable = (ramp: readonly RampPoint[]): Table => {
  const known = tables.get(ramp);
  if (known) {
    return known;
  }
  const [files, times] = [[0], [0]];
  ramp.slice(1).forEach(({ at, speed }, index) => {
    const before = ramp[index];
    const step = (at - before.at) / STEPS;
    range(STEPS).forEach((number) => {
      // Twice as fast and half as fast are equally far from normal
      const now = before.speed * (speed / before.speed) ** ease((number + 0.5) / STEPS);
      files.push(files[files.length - 1] + step);
      times.push(times[times.length - 1] + step / now);
    });
  });
  const table = { files, times, first: ramp[0].speed, last: ramp[ramp.length - 1].speed };
  tables.set(ramp, table);
  return table;
};

/** Finds a value of one list at the same place in the other. Before and after the points, the speed stays the same. */
const read = (value: number, from: readonly number[], to: readonly number[], before: number, after: number): number => {
  const end = from.length - 1;
  if (value <= 0) {
    return value * before;
  }
  if (value >= from[end]) {
    return to[end] + (value - from[end]) * after;
  }
  let [low, high] = [0, end];
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (from[middle] <= value) {
      low = middle;
    } else {
      high = middle;
    }
  }
  return to[low] + ((value - from[low]) / (from[high] - from[low])) * (to[high] - to[low]);
};

const toTime = (ramp: readonly RampPoint[], file: number): number => {
  const { files, times, first, last } = getTable(ramp);
  return read(file - ramp[0].at, files, times, 1 / first, 1 / last);
};

/** How long it takes from one place in the file to another. */
export const getRampTime = (ramp: readonly RampPoint[], from: number, to: number): number => toTime(ramp, to) - toTime(ramp, from);

/** Where in the file it is when this much time has passed since a place, or before it when that's below zero. */
export const moveInRamp = (ramp: readonly RampPoint[], from: number, passed: number): number => {
  const { files, times, first, last } = getTable(ramp);
  return ramp[0].at + read(toTime(ramp, from) + passed, times, files, first, last);
};

export const getRampSpeed = (ramp: readonly RampPoint[], file: number): number => {
  const next = ramp.findIndex(({ at }) => at > file);
  if (next <= 0) {
    return ramp[next < 0 ? ramp.length - 1 : 0].speed;
  }
  const [before, after] = [ramp[next - 1], ramp[next]];
  return before.speed * (after.speed / before.speed) ** ease((file - before.at) / (after.at - before.at));
};

/** Puts points in order, and never two at the same place. */
export const cleanRamp = (points: readonly RampPoint[]): RampPoint[] =>
  sortBy(points, 'at')
    .map(({ at, speed }) => ({ at: Math.round(at), speed: clamp(speed, SLOWEST_RAMP, FASTEST_RAMP) }))
    .filter(({ at }, index, all) => index === 0 || at - all[index - 1].at > 1);

/** One of the ready-made ones, from left to right on the timeline. */
export const makeRamp = (id: RampId, { offset, span }: RampPart, isReversed = false): RampPoint[] =>
  cleanRamp(RAMPS[id].map(([part, speed]) => ({ at: offset + span * (isReversed ? 1 - part : part), speed })));

/** Which ready-made one it is, also after the clip was cut. */
export const findRamp = (ramp: readonly RampPoint[], isReversed = false): RampId | undefined => {
  const offset = ramp[0].at;
  return RAMP_IDS.find((id) => isEqual(makeRamp(id, { offset, span: ramp[ramp.length - 1].at - offset }, isReversed), ramp));
};

/** The points inside a clip, with one at each of its edges. */
export const getRampPoints = (ramp: readonly RampPoint[], { offset, span }: RampPart): RampPoint[] => {
  const end = offset + span;
  return [
    { at: offset, speed: getRampSpeed(ramp, offset) },
    ...ramp.filter(({ at }) => at > offset + CLOSEST_POINTS && at < end - CLOSEST_POINTS),
    { at: end, speed: getRampSpeed(ramp, end) },
  ];
};

/** The same ramp at another place in the file. */
export const shiftRamp = (ramp: readonly RampPoint[], by: number): RampPoint[] => ramp.map(({ at, speed }) => ({ at: at + by, speed }));

/** Fast between the beats and slow on each of them. The beats are in ticks after the clip begins, and there's no ramp without any. */
export const makeBeatRamp = ({ offset, span }: RampPart, beats: readonly number[], isReversed = false): RampPoint[] | null => {
  const gaps = sortBy(beats.slice(1).map((beat, index) => beat - beats[index]));
  const usual = gaps[Math.floor(gaps.length / 2)] ?? SHORTEST_GAP;
  // Always the same number of beats apart, so the rhythm stays even
  const every = [1, 2, 4].find((count) => usual * count >= SHORTEST_GAP) ?? 8;
  const first = beats.findIndex((beat) => beat >= usual * every * 0.6);
  const chosen = first < 0 ? [] : beats.filter((_, index) => index >= first && (index - first) % every === 0);
  if (chosen.length === 0) {
    return null;
  }
  // From slow to fast takes the same time as the other way around, and twice the way takes twice as long
  const wayPerTick = 1 / getRampTime([{ at: 0, speed: SLOW }, { at: 1, speed: FAST }], 0, 1);
  const points = [{ at: 0, speed: FAST }];
  let [way, before] = [0, 0];
  for (const beat of chosen) {
    const gap = (beat - before) * wayPerTick;
    if (before > 0) {
      points.push({ at: way + gap / 2, speed: FAST });
    }
    way += gap;
    points.push({ at: way, speed: SLOW });
    before = beat;
    if (way >= span) {
      break;
    }
  }
  points.push({ at: way + toTicks(0.3), speed: 1 });
  return cleanRamp(points.map(({ at, speed }) => ({ at: isReversed ? offset + span - at : offset + at, speed })));
};
