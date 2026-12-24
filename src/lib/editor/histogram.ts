import { atom } from 'nanostores';
import { applyCropTransform, getOutputSize, type Dimensions } from './crop';
import type { Crop } from './types';

const LEVELS = 256;
const SAMPLE_EDGE = 400;
/** Matches the shader, which marks the same pixels on the photo. */
const WHITE = 255;
const BLACK = 0;

export interface HistogramData {
  red: number[];
  green: number[];
  blue: number[];
  /** Shares of the photo, from 0 to 1, that are pure white or pure black. */
  white: number;
  black: number;
}

/** Kept outside the page's state, so moving a slider redraws only the histogram. */
export const $histogram = atom<HistogramData | null>(null);

let context: CanvasRenderingContext2D | null = null;

const getContext = (): CanvasRenderingContext2D | null => {
  context ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  return context;
};

/** Counts the levels in the cropped part of a drawn photo. Call right after drawing, before the browser clears it. */
export const measureHistogram = (source: HTMLCanvasElement, crop: Crop): HistogramData | null => {
  const target = getContext();
  if (!target) {
    return null;
  }
  const scale = Math.min(1, SAMPLE_EDGE / Math.max(source.width, source.height));
  const photo: Dimensions = {
    width: Math.max(1, Math.round(source.width * scale)),
    height: Math.max(1, Math.round(source.height * scale)),
  };
  const { width, height } = getOutputSize(crop, photo);
  // Also resets the transform left by the previous call.
  target.canvas.width = width;
  target.canvas.height = height;
  applyCropTransform(target, crop, photo);
  // Blending neighbors would hide small areas of pure white or black.
  target.imageSmoothingEnabled = false;
  target.drawImage(source, 0, 0, photo.width, photo.height);

  const { data } = target.getImageData(0, 0, width, height);
  const red = new Array<number>(LEVELS).fill(0);
  const green = new Array<number>(LEVELS).fill(0);
  const blue = new Array<number>(LEVELS).fill(0);
  let white = 0;
  let black = 0;
  let total = 0;
  for (let index = 0; index < data.length; index += 4) {
    // Tilted crops can leave part of an edge pixel empty.
    if (data[index + 3] < 255) {
      continue;
    }
    const r = data[index];
    const g = data[index + 1];
    const b = data[index + 2];
    red[r] += 1;
    green[g] += 1;
    blue[b] += 1;
    total += 1;
    if (r === WHITE && g === WHITE && b === WHITE) {
      white += 1;
    } else if (r === BLACK && g === BLACK && b === BLACK) {
      black += 1;
    }
  }
  return total === 0 ? null : { red, green, blue, white: white / total, black: black / total };
};
