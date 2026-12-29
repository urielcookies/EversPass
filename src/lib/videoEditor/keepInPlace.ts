import { clamp, round, sortBy } from 'lodash-es';
import { getMaskCenter, type Point } from './behind';
import { frame, USUAL_VIEW, type View } from './framing';
import type { Clip, Cutout, KeepInPlace } from './types';

/** How often it's written down where someone is, in seconds. */
const STEP = 0.1;
/** Closer than this, too many pixels get lost. */
export const CLOSEST_KEEP = 3;
const CLOSEST_START = 2;
/** This part of the moments has to work without a black edge getting in the way. */
const MOST_MOMENTS = 0.9;
/** The camera follows this softly, in seconds, like someone who holds it. */
const USUAL_SOFTNESS = 0.4;

/** Where something is in every picture, in parts of the picture. Moments where it can't be seen are left out. */
export const getPath = (cutout: Cutout): KeepInPlace['path'] => {
  const path: KeepInPlace['path'] = { times: [], xs: [], ys: [] };
  let last = -Infinity;
  cutout.times.forEach((seconds, index) => {
    const center = seconds - last >= STEP - 0.001 ? getMaskCenter({ cutout, index }) : null;
    if (center) {
      last = seconds;
      path.times.push(round(seconds, 3));
      path.xs.push(round(center.x, 4));
      path.ys.push(round(center.y, 4));
    }
  });
  return path;
};

/** Everything around a moment counts a little, so a waving arm doesn't shake the picture. */
export const followPath = ({ path: { times, xs, ys }, softness }: Pick<KeepInPlace, 'path' | 'softness'>, seconds: number): Point => {
  const spread = Math.max(softness, STEP / 2);
  // Before the first and after the last moment it stays where it was
  const now = clamp(seconds, times[0], times[times.length - 1]);
  let [weights, x, y] = [0, 0, 0];
  times.forEach((time, index) => {
    const away = (time - now) / spread;
    if (Math.abs(away) < 3) {
      const weight = Math.exp((-away * away) / 2);
      weights += weight;
      x += xs[index] * weight;
      y += ys[index] * weight;
    }
  });
  if (weights > 0) {
    return { x: x / weights, y: y / weights };
  }
  // It was hidden for a while, so it's between where it went and where it came back
  const next = Math.max(1, times.findIndex((time) => time >= now));
  const part = (now - times[next - 1]) / (times[next] - times[next - 1]);
  return { x: xs[next - 1] + (xs[next] - xs[next - 1]) * part, y: ys[next - 1] + (ys[next] - ys[next - 1]) * part };
};

/** The place of the shown picture that shows a place of the filmed one, after the shaking was taken out. */
const undoSteady = ({ x, y }: Point, steady: Float32Array | null): Point => {
  if (!steady) {
    return { x, y };
  }
  const [a, b, , c, d, , left, top] = steady;
  const size = a * d - b * c;
  return { x: (d * (x - left) - c * (y - top)) / size, y: (a * (y - top) - b * (x - left)) / size };
};

interface Shown {
  keep: KeepInPlace;
  view: View | undefined;
  fit: Clip['fit'];
  /** Width divided by height, of the picture and of the frame. */
  picture: number;
  ratio: number;
  zoom: number;
  steady: Float32Array | null;
  seconds: number;
}

/** Moves the picture so that what is followed stays at its place, as far as the picture's edges allow. */
export const getKeptView = ({ keep, view = USUAL_VIEW, fit, picture, ratio, zoom, steady, seconds }: Shown): View => {
  const kept = { ...view, size: view.size * keep.zoom };
  const at = undoSteady(followPath(keep, seconds), steady);
  const { width, height, roomX, roomY, angle } = frame(picture, ratio, fit, kept, zoom);
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const [across, down] = [(keep.x - 0.5) * ratio, keep.y - 0.5];
  const go = (distance: number, room: number) => (room < 0.002 ? 0 : clamp(distance / room, -1, 1));
  return { ...kept, x: go(across * cos + down * sin - width * (at.x - 0.5), roomX), y: go(down * cos - across * sin - height * (at.y - 0.5), roomY) };
};

/** How close it has to be, so there is enough picture around it at almost every moment. */
export const getKeepZoom = ({ path, softness }: Pick<KeepInPlace, 'path' | 'softness'>, spot: Point, { fit, view = USUAL_VIEW }: Pick<Clip, 'fit' | 'view'>, picture: number, ratio: number): number => {
  const { width, height } = frame(picture, ratio, fit, view);
  const [across, down] = [(spot.x - 0.5) * ratio, spot.y - 0.5];
  const needs = path.times.map((seconds) => {
    const { x, y } = followPath({ path, softness }, seconds);
    const need = (size: number, visible: number, place: number, center: number) =>
      Math.max((visible / 2 + place) / (size * Math.max(center, 0.02)), (visible / 2 - place) / (size * Math.max(1 - center, 0.02)));
    return Math.max(need(width, ratio, across, x), need(height, 1, down, y));
  });
  const enough = sortBy(needs)[Math.floor((needs.length - 1) * MOST_MOMENTS)] ?? 1;
  return round(clamp(enough, 1, CLOSEST_START), 2);
};

/** Null when it could hardly ever be seen. */
export const startKeep = (cutout: Cutout, clip: Clip, ratio: number): KeepInPlace | null => {
  const path = getPath(cutout);
  if (path.times.length < 2) {
    return null;
  }
  const { x = 0.5, y = 0.5, softness = USUAL_SOFTNESS } = clip.keep ?? {};
  return { path, x, y, softness, zoom: getKeepZoom({ path, softness }, { x, y }, clip, cutout.width / cutout.height, ratio) };
};

/** Whether it's known for the whole clip where it is. A clip that got longer can show more. */
export const isKeptThroughout = ({ path: { times } }: KeepInPlace, from: number, to: number): boolean => times[0] <= from + 1 && times[times.length - 1] >= to - 1;
