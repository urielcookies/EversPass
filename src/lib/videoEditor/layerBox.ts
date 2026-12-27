import { SHAPE_RATIOS, type Clip, type Media, type Place, type Shape, type TitleText } from './types';
import { drawTitle, getTitleDesign } from './titles';

/** As parts of the frame's width and height. */
export interface LayerSize {
  width: number;
  height: number;
}

const FRAME = 720;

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
  const { align, y } = getTitleDesign(text.design);
  const width = measureTitle(text, SHAPE_RATIOS[shape])?.width ?? 0;
  return { x: align === 'left' ? SIDE + width / 2 : 0.5, y, size: 1, turn: 0, opacity: 1 };
};

/** Whether a point is on a layer. Both go from 0 to 1. */
export const isOnLayer = (x: number, y: number, { x: middle, y: center, turn }: Place, { width, height }: LayerSize, ratio: number): boolean => {
  const angle = (-turn * Math.PI) / 180;
  const [across, down] = [(x - middle) * ratio, y - center];
  const [turnedX, turnedY] = [across * Math.cos(angle) - down * Math.sin(angle), across * Math.sin(angle) + down * Math.cos(angle)];
  return Math.abs(turnedX) <= (width * ratio) / 2 && Math.abs(turnedY) <= height / 2;
};
