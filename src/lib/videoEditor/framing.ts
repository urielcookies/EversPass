import { clamp } from 'lodash-es';
import type { Clip } from './types';

/** How someone placed the picture of a clip in the frame. */
export interface View {
  /** How much larger than usual it is. */
  size: number;
  /** Where it goes, from -1 to 1. It's a part of the room there is, so black edges never show and it works in every shape. */
  x: number;
  y: number;
  /** In degrees, from a crooked horizon to upside down. */
  turn: number;
}

export const USUAL_VIEW: View = { size: 1, x: 0, y: 0, turn: 0 };
export const LARGEST_VIEW = 10;
/** A picture that fills the frame can't be smaller than that. */
export const getSmallestView = (fit: Clip['fit']): number => (fit === 'fill' ? 1 : 0.3);
export const MOST_TURN = 180;

interface Framed {
  /** How wide and high the picture is, where the frame is 1 high. */
  width: number;
  height: number;
  /** How far the picture can go to each side, along its own edges. */
  roomX: number;
  roomY: number;
  /** In radians. */
  angle: number;
}

/** The ratios are width divided by height, of the picture and of the frame. */
export const frame = (picture: number, ratio: number, fit: Clip['fit'], { size, turn }: View, zoom = 1): Framed => {
  const angle = (turn * Math.PI) / 180;
  const [cos, sin] = [Math.abs(Math.cos(angle)), Math.abs(Math.sin(angle))];
  const isWide = picture > ratio === (fit === 'fill');
  const [width, height] = isWide ? [picture, 1] : [ratio, ratio / picture];
  // What the frame covers, seen along the edges of the turned picture
  const [across, down] = [ratio * cos + sin, ratio * sin + cos];
  const scale = (fit === 'fill' ? Math.max(1, across / width, down / height) : 1) * size * zoom;
  return { width: width * scale, height: height * scale, roomX: Math.abs(width * scale - across) / 2, roomY: Math.abs(height * scale - down) / 2, angle };
};

/** Where a picture's corners go, column by column, in parts of the frame. */
export const getViewTransform = (picture: number, ratio: number, fit: Clip['fit'], view: View, zoom: number): Float32Array => {
  const { width, height, roomX, roomY, angle } = frame(picture, ratio, fit, view, zoom);
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const [x, y] = [view.x * roomX, view.y * roomY];
  return new Float32Array([(width * cos) / ratio, width * sin, 0, (-height * sin) / ratio, height * cos, 0, 0.5 + (x * cos - y * sin) / ratio, 0.5 + x * sin + y * cos, 1]);
};

/** Follows a finger. The distances are parts of the frame's height. */
export const moveView = (view: View, framed: Framed, across: number, down: number): View => {
  const [cos, sin] = [Math.cos(framed.angle), Math.sin(framed.angle)];
  const go = (from: number, distance: number, room: number) => (room < 0.002 ? from : clamp(from + distance / room, -1, 1));
  return { ...view, x: go(view.x, across * cos + down * sin, framed.roomX), y: go(view.y, down * cos - across * sin, framed.roomY) };
};

/** The most a slow move goes across, as a part of the frame's width. */
const MOST_ACROSS = 0.09;

/** Moves a picture slowly to one side, but never past its edge. */
export const moveAcross = (view: View | undefined, picture: number, ratio: number, fit: Clip['fit'], zoom: number, across: number, part: number): View => {
  const from = view ?? USUAL_VIEW;
  const { roomX } = frame(picture, ratio, fit, from, zoom);
  return { ...from, x: clamp(from.x + across * (1 - 2 * part) * Math.min(1, (MOST_ACROSS * ratio) / Math.max(roomX, 0.001)), -1, 1) };
};

/** How many more pixels a clip needs than one that wasn't moved. */
export const getViewZoom = (view: View | undefined, ratio: number): number => {
  if (!view) {
    return 1;
  }
  const angle = (view.turn * Math.PI) / 180;
  return Math.max(1, view.size) * (Math.abs(Math.cos(angle)) + Math.abs(Math.sin(angle)) * Math.max(ratio, 1 / ratio));
};

/** Nothing is kept for a picture that is where it always was. */
export const cleanView = (view: View): View | undefined => (view.size === 1 && view.x === 0 && view.y === 0 && view.turn === 0 ? undefined : view);

/** Changes whether the picture fills the frame, and keeps it large enough for that. */
export const setFit = ({ view }: Pick<Clip, 'view'>, fit: Clip['fit']): Pick<Clip, 'fit' | 'view'> => ({
  fit,
  view: view && cleanView({ ...view, size: Math.max(view.size, getSmallestView(fit)) }),
});
