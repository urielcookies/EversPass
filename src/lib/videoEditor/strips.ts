import type { Media } from './types';

export const STRIP_COLUMNS = 10;

/** One small picture's place on the image that holds them all. */
export interface StripCell {
  bitmap: ImageBitmap;
  index: number;
  x: number;
  y: number;
  width: number;
  height: number;
  /** How far it is from the time that was asked for, in seconds. */
  distance: number;
}

const loading = new WeakMap<Blob, Promise<ImageBitmap>>();
const loaded = new WeakMap<Blob, ImageBitmap>();

export const loadStrip = (strip: Blob): Promise<ImageBitmap> => {
  const bitmap =
    loading.get(strip) ??
    createImageBitmap(strip).then((result) => {
      loaded.set(strip, result);
      return result;
    });
  loading.set(strip, bitmap);
  return bitmap;
};

export const getStripCell = (bitmap: ImageBitmap, count: number, seconds: number, duration: number): StripCell => {
  const index = Math.min(count - 1, Math.max(0, Math.floor((seconds / duration) * count)));
  const width = bitmap.width / Math.min(count, STRIP_COLUMNS);
  const height = bitmap.height / Math.ceil(count / STRIP_COLUMNS);
  return {
    bitmap,
    index,
    x: (index % STRIP_COLUMNS) * width,
    y: Math.floor(index / STRIP_COLUMNS) * height,
    width,
    height,
    distance: Math.abs(((index + 0.5) / count) * duration - seconds),
  };
};

/** The small picture for a moment of a file, when it has been loaded already. */
export const findStripCell = ({ strip, stripCount = 1 }: Media, seconds: number, duration: number): StripCell | null => {
  const bitmap = strip && loaded.get(strip);
  return bitmap ? getStripCell(bitmap, stripCount, seconds, duration) : null;
};
