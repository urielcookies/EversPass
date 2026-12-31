import { clamp, mapValues, sortBy } from 'lodash-es';
import { CURVES, type Curves, type Grade } from './types';

export const CURVE_STEPS = 256;
export const STRAIGHT: (readonly [number, number])[] = [
  [0, 0],
  [1, 1],
];

/** A smooth line through points that never overshoots them. */
export const readCurve = (points: readonly (readonly [number, number])[]): ((value: number) => number) => {
  const sorted = sortBy(points, ([place]) => place).filter(([place], index, all) => index === 0 || place - all[index - 1][0] > 1e-4);
  if (sorted.length < 2) {
    return (value) => value;
  }
  const slopes = sorted.slice(1).map(([place, height], index) => (height - sorted[index][1]) / (place - sorted[index][0]));
  const leans = sorted.map((_, index) => {
    const [before, after] = [slopes[index - 1], slopes[index]];
    if (before === undefined || after === undefined) {
      return before ?? after;
    }
    return before * after <= 0 ? 0 : (2 * before * after) / (before + after);
  });
  return (value) => {
    if (value <= sorted[0][0]) {
      return sorted[0][1];
    }
    const next = sorted.findIndex(([place]) => place > value);
    if (next < 0) {
      return sorted[sorted.length - 1][1];
    }
    const [[x0, y0], [x1, y1]] = [sorted[next - 1], sorted[next]];
    const width = x1 - x0;
    const part = (value - x0) / width;
    const [square, cube] = [part ** 2, part ** 3];
    const height =
      (2 * cube - 3 * square + 1) * y0 + (cube - 2 * square + part) * width * leans[next - 1] + (3 * square - 2 * cube) * y1 + (cube - square) * width * leans[next];
    return clamp(height, 0, 1);
  };
};

const tables = new WeakMap<Curves, Float32Array>();

/** What every step of red, green and blue turns into. */
export const getCurveTable = (curves: Curves): Float32Array => {
  const known = tables.get(curves);
  if (known) {
    return known;
  }
  const read = mapValues(Object.fromEntries(CURVES.map((name) => [name, curves[name] ?? STRAIGHT])), readCurve);
  const table = new Float32Array(CURVE_STEPS * 4);
  for (let step = 0; step < CURVE_STEPS; step += 1) {
    const all = read.all(step / (CURVE_STEPS - 1));
    table.set([read.red(all), read.green(all), read.blue(all), 1], step * 4);
  }
  tables.set(curves, table);
  return table;
};

const isNothing = (value: Grade[keyof Grade]): boolean =>
  value === undefined || value === 0 || (Array.isArray(value) && value.every((part) => part === 0)) || (typeof value === 'object' && !Array.isArray(value) && Object.values(value).every((points) => !points));

/** Leaves out what changes nothing, or gives nothing when that's everything. */
export const cleanGrade = (grade: Grade | undefined): Grade | undefined => {
  // Projects from before 2027 can still have a value that took grain away
  const kept = Object.entries(grade ?? {}).filter(([name, value]) => name !== 'clean' && !isNothing(value));
  return kept.length > 0 ? Object.fromEntries(kept) : undefined;
};
