import { SHAPE_RATIOS, type Clip, type Media, type Place, type Shape, type TitleText } from './types';
import { drawTitle, getTitleDesign } from './titles';

/** As parts of the frame's width and height. */
export interface LayerSize {
  width: number;
  height: number;
}

const FRAME = 720;

/** The middle can go this far out of the frame, so something can come in from outside. In parts of the frame. */
export const FURTHEST: [number, number] = [-0.5, 1.5];
export const SMALLEST_LAYER = 0.05;
/** Letters are drawn as large as the video and get soft when they're larger than that. Pictures have pixels of their own. */
export const getLargestLayer = ({ text }: Pick<Clip, 'text'>): number => (text ? 3 : 5);

/** How large a title or a layer is, before it's turned. */
export const getLayerSize = ({ text, place }: Clip, media: Media | undefined, ratio: number): LayerSize | null => {
  if (!place) {
    return null;
  }
  if (text) {
    const drawn = measureTitle(text, ratio);
    return drawn && { width: drawn.width * place.size, height: drawn.height * place.size };
  }
  return media && media.width > 0 ? { width: place.size, height: (place.size * ratio * media.height) / media.width } : null;
};

const measureTitle = (text: TitleText, ratio: number) =>
  drawTitle(text, Math.round(ratio >= 1 ? FRAME * ratio : FRAME), Math.round(ratio >= 1 ? FRAME : FRAME / ratio));

const SIDE = 0.045;

/** Where a title of this design looks best. */
export const getTitlePlace = (text: TitleText, shape: Shape): Place => {
  if (text.sticker) {
    return { x: 0.5, y: 0.4, size: 1, turn: 0, opacity: 1 };
  }
  const { align, y, turn = 0 } = getTitleDesign(text.design);
  const width = measureTitle(text, SHAPE_RATIOS[shape])?.width ?? 0;
  return { x: align === 'left' ? SIDE + width / 2 : 0.5, y, size: 1, turn, opacity: 1 };
};

/** Sticks to a line within this part of the frame. */
const STICKY = 0.015;
/** The same room on all four sides, as a part of the frame's short side. */
const MARGIN = 0.05;

/** The lines something sticks to, as parts of the frame. */
export interface GuideLines {
  x: number | null;
  y: number | null;
}
export const NO_LINES: GuideLines = { x: null, y: null };

const stickAlong = (middle: number, size: number, margin: number): { at: number; line: number | null } => {
  const edges = size < 1 - 2 * margin ? [{ at: margin + size / 2, line: margin }, { at: 1 - margin - size / 2, line: 1 - margin }] : [];
  return [{ at: 0.5, line: 0.5 }, ...edges].find(({ at }) => Math.abs(middle - at) < STICKY) ?? { at: middle, line: null };
};

/** Where a layer goes when it's dragged near the middle, or with an edge near the margin. */
export const stickToLines = (place: Place, { width, height }: LayerSize, ratio: number): { place: Place; lines: GuideLines } => {
  // The edges of something turned aren't straight, so only its middle sticks
  const [across, down] = place.turn === 0 ? [width, height] : [1, 1];
  const x = stickAlong(place.x, across, MARGIN / Math.max(1, ratio));
  const y = stickAlong(place.y, down, MARGIN * Math.min(1, ratio));
  return { place: { ...place, x: x.at, y: y.at }, lines: { x: x.line, y: y.line } };
};

/** Whether a point is on a layer. Both go from 0 to 1. */
export const isOnLayer = (x: number, y: number, { x: middle, y: center, turn }: Place, { width, height }: LayerSize, ratio: number): boolean => {
  const angle = (-turn * Math.PI) / 180;
  const [across, down] = [(x - middle) * ratio, y - center];
  const [turnedX, turnedY] = [across * Math.cos(angle) - down * Math.sin(angle), across * Math.sin(angle) + down * Math.cos(angle)];
  return Math.abs(turnedX) <= (width * ratio) / 2 && Math.abs(turnedY) <= height / 2;
};
