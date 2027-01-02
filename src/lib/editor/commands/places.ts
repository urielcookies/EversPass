import { getCropSize, type Dimensions, type Point } from '../crop';
import { toPhotoPoint } from '../masks';
import type { Crop, Edits } from '../types';
import type { CommandContext } from './types';

type Photo = Pick<CommandContext, 'size'> & { edits: Pick<Edits, 'crop'> };

/** From the photo as it looks now to the photo as it was taken. Rounded, because every point is saved. */
export const toTaken = ({ edits, size }: Photo, place: Point): Point => {
  const { x, y } = toPhotoPoint(edits.crop, size, place);
  return { x: Number(x.toFixed(5)), y: Number(y.toFixed(5)) };
};

const getLongest = ({ width, height }: Dimensions): number => Math.max(width, height);

/** From a width, as a share of the longer side of the photo as it looks now, to a radius as masks and spots keep it. */
export const toRadius = ({ edits, size }: Photo, width: number): number =>
  Number((((width / 2) * getLongest(getCropSize(edits.crop, size))) / getLongest(size)).toFixed(5));

/** How far a circle reaches along the sides of the photo as it was taken. */
export const toRadii = ({ edits, size }: Photo, width: number, height: number): { radiusX: number; radiusY: number } => {
  const shown = getCropSize(edits.crop, size);
  const across = (width * shown.width) / 2 / getLongest(size);
  const down = (height * shown.height) / 2 / getLongest(size);
  return isOnSide(edits.crop) ? { radiusX: down, radiusY: across } : { radiusX: across, radiusY: down };
};

const isOnSide = ({ turns }: Crop): boolean => turns % 2 === 1;
