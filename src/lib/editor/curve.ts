import { clamp, mapValues } from 'lodash-es';
import { CURVE_CHANNELS, DEFAULT_CURVES, type CurvePoint, type Curves } from './types';

export const MAX_POINTS = 8;
/** Points closer than this would make the line jump straight up or down. */
export const MIN_GAP = 0.02;
const LEVELS = 1024;
const TOLERANCE = 1e-6;

/** A smooth line through the points that never swings past them, unlike an ordinary spline. */
export const createCurve = (points: CurvePoint[]): ((x: number) => number) => {
  const slopes = points
    .slice(1)
    .map((point, index) => (point.y - points[index].y) / (point.x - points[index].x));
  const tangents = points.map((_, index) => {
    const before = slopes[index - 1];
    const after = slopes[index];
    if (before === undefined || after === undefined) {
      return before ?? after;
    }
    if (before * after <= 0) {
      return 0;
    }
    const [flat, steep] = [Math.abs(before), Math.abs(after)].sort((a, b) => a - b);
    return (Math.sign(after) * 3 * flat * steep) / (steep + 2 * flat);
  });

  return (x) => {
    const next = clamp(
      points.findIndex((point) => point.x >= x),
      1,
      points.length - 1,
    );
    const start = points[next - 1];
    const end = points[next];
    const width = end.x - start.x;
    const t = clamp((x - start.x) / width, 0, 1);
    const rest = 1 - t;
    const y =
      start.y * (1 + 2 * t) * rest * rest +
      end.y * t * t * (3 - 2 * t) +
      width * t * rest * (tangents[next - 1] * rest - tangents[next] * t);
    return clamp(y, 0, 1);
  };
};

export const isStraight = (curves: Curves): boolean =>
  CURVE_CHANNELS.every((channel) => curves[channel].every(({ x, y }) => Math.abs(x - y) < TOLERANCE));

/** The brightness every level ends up with, as RGBA rows for the shader. */
export const bakeCurves = (curves: Curves): Float32Array => {
  const [all, red, green, blue] = CURVE_CHANNELS.map((channel) => createCurve(curves[channel]));
  const levels = new Float32Array(LEVELS * 4);
  for (let index = 0; index < LEVELS; index += 1) {
    const level = all(index / (LEVELS - 1));
    levels.set([red(level), green(level), blue(level), 1], index * 4);
  }
  return levels;
};

/** Moves every point toward the straight line: 0 is straight, 1 leaves the curves as they are. */
export const blendCurves = (curves: Curves, share: number): Curves => {
  if (share === 1) {
    return curves;
  }
  return share === 0
    ? DEFAULT_CURVES
    : mapValues(curves, (points) => points.map(({ x, y }) => ({ x, y: x + (y - x) * share })));
};

/** How far `curves` is from straight compared with `full`, judged by its most moved point. */
export const findCurveStrength = (full: Curves, curves: Curves): number => {
  let largest = 0;
  let share = 1;
  CURVE_CHANNELS.forEach((channel) =>
    full[channel].forEach(({ x, y }, index) => {
      const point = curves[channel][index];
      if (point && Math.abs(y - x) > largest + TOLERANCE) {
        largest = Math.abs(y - x);
        share = (point.y - point.x) / (y - x);
      }
    }),
  );
  return share;
};

export const isSameCurves = (first: Curves, second: Curves, tolerance: number): boolean =>
  CURVE_CHANNELS.every(
    (channel) =>
      first[channel].length === second[channel].length &&
      first[channel].every(
        ({ x, y }, index) =>
          Math.abs(x - second[channel][index].x) < tolerance && Math.abs(y - second[channel][index].y) < tolerance,
      ),
  );
