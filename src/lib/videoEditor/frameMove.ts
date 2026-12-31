import { clamp, isEmpty } from 'lodash-es';
import { pointZoom } from './fades';
import { cleanView, frame, LARGEST_VIEW, USUAL_VIEW, type View } from './framing';
import { WHERE, withoutKeys } from './keyPoints';
import { getViewAt } from './moves';
import { getLength } from './timeline';
import type { Clip, KeyPoint, Timeline } from './types';

export type FrameSide = 'start' | 'end';
/** What shows of a clip when it begins, and when it ends. */
export type FramePair = Record<FrameSide, View>;

/** A part of the picture, over all of it. Everything is a part of the frame's height, from its middle. */
export interface FrameSpot {
  x: number;
  y: number;
  /** One is as large as the whole frame. */
  scale: number;
  /** In degrees. */
  turn: number;
}

/** Less room than this is none. */
const NO_ROOM = 0.002;
const SAME = 1e-4;
/** How much closer it gets, before someone chose. */
const USUAL_CLOSER = 1.4;

const getWhole = (picture: number, ratio: number) => frame(picture, ratio, 'fit', USUAL_VIEW);

export const getSpot = (picture: number, ratio: number, fit: Clip['fit'], view: View): FrameSpot => {
  const { width, roomX, roomY } = frame(picture, ratio, fit, view);
  const scale = getWhole(picture, ratio).width / width;
  return { x: -view.x * roomX * scale, y: -view.y * roomY * scale, scale, turn: -view.turn };
};

/** The other way around. It stays inside of the picture. */
export const toView = (picture: number, ratio: number, fit: Clip['fit'], { turn }: View, spot: Pick<FrameSpot, 'x' | 'y' | 'scale'>): View => {
  const usual = getSpot(picture, ratio, fit, { ...USUAL_VIEW, turn });
  const size = clamp(usual.scale / spot.scale, 1, LARGEST_VIEW);
  const { roomX, roomY } = frame(picture, ratio, fit, { ...USUAL_VIEW, turn, size });
  const scale = usual.scale / size;
  const place = (value: number, room: number) => (room < NO_ROOM ? 0 : clamp(-value / scale / room, -1, 1));
  return { size, turn, x: place(spot.x, roomX), y: place(spot.y, roomY) };
};

const isSame = (one: View, other: View): boolean => (['x', 'y', 'size'] as const).every((name) => Math.abs(one[name] - other[name]) < SAME);

/** The frames of a clip as it is now. One that stands still gets closer. */
export const getFramePair = (clip: Clip, picture: number, ratio: number): FramePair => {
  const now: Clip = { ...clip, ...pointZoom(clip, picture, ratio) };
  const read = (time: number): View => {
    const view = getViewAt(now, time) ?? USUAL_VIEW;
    return { x: view.x, y: view.y, turn: view.turn, size: Math.max(1, view.size) };
  };
  const [start, last] = [read(now.start), read(now.start + now.duration)];
  const end = { ...last, turn: start.turn };
  return { start, end: isSame(start, end) ? { ...end, size: Math.min(LARGEST_VIEW, end.size * USUAL_CLOSER) } : end };
};

/** Goes softly from one frame to the other, as keyframes that can be changed. */
export const makeFrameMove = (clip: Clip, { start, end }: FramePair, picture: number, ratio: number): Partial<Clip> => {
  const [first, last] = [start, end].map((view) => frame(picture, ratio, clip.fit, view));
  // Where there's no room it can be anywhere, so it goes straight to the other frame
  const getEnds = (name: 'x' | 'y', room: 'roomX' | 'roomY'): [number, number] => [first[room] < NO_ROOM ? end[name] : start[name], last[room] < NO_ROOM ? start[name] : end[name]];
  const ends = { x: getEnds('x', 'roomX'), y: getEnds('y', 'roomY'), size: [start.size, end.size] };
  const goes = (from: number, to: number): KeyPoint[] | undefined => (Math.abs(from - to) < SAME ? undefined : [{ at: 0, value: from }, { at: clip.duration, value: to }]);
  const [x, y, size] = [goes(ends.x[0], ends.x[1]), goes(ends.y[0], ends.y[1]), goes(ends.size[0], ends.size[1])];
  const keys: Clip['keys'] = { ...withoutKeys(clip, WHERE), ...(x && { x }), ...(y && { y }), ...(size && { size }) };
  return {
    zoom: undefined,
    points: undefined,
    move: undefined,
    view: cleanView({ ...start, x: ends.x[0], y: ends.y[0] }),
    keys: isEmpty(keys) ? undefined : keys,
  };
};

/** The whole picture without its moves and fades, to choose a part of it. */
export const showWhole = (clip: Clip): Clip => ({
  ...clip,
  fit: 'fit',
  view: undefined,
  zoom: undefined,
  points: undefined,
  move: undefined,
  dissolve: undefined,
  effect: undefined,
  fadeIn: undefined,
  fadeOut: undefined,
  opacity: undefined,
  keys: withoutKeys(clip, [...WHERE, 'opacity', 'effect']),
});

/** The moment that shows with a frame. The video can begin and end in black, where nobody sees anything. */
export const getFrameTime = (timeline: Timeline, { start, duration }: Clip, side: FrameSide): number => {
  const time = clamp(side === 'start' ? start : start + duration - 1, timeline.fadeIn ?? 0, Math.max(0, getLength(timeline) - (timeline.fadeOut ?? 0) - 1));
  return clamp(time, start, start + duration - 1);
};
