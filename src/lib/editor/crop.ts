import { clamp } from 'lodash-es';
import type { Crop } from './types';

export interface Dimensions {
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

/** Edges of the crop on the upright result, in photo pixels from the middle of the photo. */
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export type AspectKey = 'free' | 'original' | '1:1' | '4:5' | '3:2' | '16:9';

/** Hides the part of a photo that lies past a line: x * u + y * v >= limit, with u and v from 0 to 1. */
export interface SplitLine extends Point {
  limit: number;
}

/** The crop being edited, before it is applied. */
export interface CropDraft {
  crop: Crop;
  /** What straightening starts from, so tilting back returns the size that tilting took away. */
  anchor: Crop;
  aspect: AspectKey;
  isTall: boolean;
}

export const MAX_ANGLE = 45;
const MIN_SHARE = 0.05;
const SEARCH_STEPS = 20;
const TOLERANCE = 1e-6;

const LONG_SIDES: Record<Exclude<AspectKey, 'free' | 'original'>, number> = {
  '1:1': 1,
  '4:5': 5 / 4,
  '3:2': 3 / 2,
  '16:9': 16 / 9,
};

/** Clockwise, in radians. */
export const getRotation = ({ turns, angle }: Crop): number => ((turns * 90 + angle) * Math.PI) / 180;

// Exact at quarter turns, where Math.cos leaves a tiny error that would blur an export.
const getDirection = ({ turns, angle }: Crop): { cos: number; sin: number } => {
  if (angle === 0) {
    return { cos: [1, 0, -1, 0][turns], sin: [0, 1, 0, -1][turns] };
  }
  const rotation = getRotation({ turns, angle } as Crop);
  return { cos: Math.cos(rotation), sin: Math.sin(rotation) };
};

/** -1 when the result is mirrored left to right. */
const getSide = ({ isFlipped }: Crop): number => (isFlipped ? -1 : 1);

const toResult = ({ x, y }: Point, crop: Crop): Point => {
  const { cos, sin } = getDirection(crop);
  return { x: (x * cos - y * sin) * getSide(crop), y: x * sin + y * cos };
};

const toPhoto = ({ x, y }: Point, crop: Crop): Point => {
  const { cos, sin } = getDirection(crop);
  const across = x * getSide(crop);
  return { x: across * cos + y * sin, y: y * cos - across * sin };
};

const getTurnedSize = ({ width, height }: Dimensions, turns: number): Dimensions =>
  turns % 2 === 0 ? { width, height } : { width: height, height: width };

/** Size of the cropped result, not rounded. */
export const getCropSize = (crop: Crop, photo: Dimensions): Dimensions => {
  const turned = getTurnedSize(photo, crop.turns);
  return { width: crop.width * turned.width, height: crop.height * turned.height };
};

export const getOutputSize = (crop: Crop, photo: Dimensions): Dimensions => {
  const size = getCropSize(crop, photo);
  return { width: Math.max(1, Math.round(size.width)), height: Math.max(1, Math.round(size.height)) };
};

/** Half the space a tilted crop takes up on the photo itself. */
const getReach = (crop: Crop, size: Dimensions): Point => {
  const { cos, sin } = getDirection(crop);
  return {
    x: (Math.abs(cos) * size.width + Math.abs(sin) * size.height) / 2,
    y: (Math.abs(sin) * size.width + Math.abs(cos) * size.height) / 2,
  };
};

/** Shrinks and moves a crop until none of its corners leave the photo. */
export const fitCrop = (crop: Crop, photo: Dimensions): Crop => {
  const reach = getReach(crop, getCropSize(crop, photo));
  const scale = Math.min(1, photo.width / 2 / reach.x, photo.height / 2 / reach.y);
  const marginX = Math.min(0.5, (reach.x * scale) / photo.width);
  const marginY = Math.min(0.5, (reach.y * scale) / photo.height);
  return {
    ...crop,
    width: crop.width * scale,
    height: crop.height * scale,
    centerX: clamp(crop.centerX, marginX, 1 - marginX),
    centerY: clamp(crop.centerY, marginY, 1 - marginY),
  };
};

export const getBox = (crop: Crop, photo: Dimensions): Box => {
  const { width, height } = getCropSize(crop, photo);
  const center = toResult(
    { x: (crop.centerX - 0.5) * photo.width, y: (crop.centerY - 0.5) * photo.height },
    crop,
  );
  return {
    left: center.x - width / 2,
    top: center.y - height / 2,
    right: center.x + width / 2,
    bottom: center.y + height / 2,
  };
};

const fromBox = (box: Box, crop: Crop, photo: Dimensions): Crop => {
  const turned = getTurnedSize(photo, crop.turns);
  const center = toPhoto({ x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 }, crop);
  return {
    ...crop,
    centerX: center.x / photo.width + 0.5,
    centerY: center.y / photo.height + 0.5,
    width: (box.right - box.left) / turned.width,
    height: (box.bottom - box.top) / turned.height,
  };
};

const isInside = (crop: Crop, photo: Dimensions): boolean => {
  const reach = getReach(crop, getCropSize(crop, photo));
  const x = reach.x / photo.width;
  const y = reach.y / photo.height;
  return (
    crop.centerX - x >= -TOLERANCE &&
    crop.centerX + x <= 1 + TOLERANCE &&
    crop.centerY - y >= -TOLERANCE &&
    crop.centerY + y <= 1 + TOLERANCE
  );
};

/** Goes as far from one box towards another as the photo allows. */
const stretch = (from: Box, to: Box, crop: Crop, photo: Dimensions): Box => {
  const at = (share: number): Box => ({
    left: from.left + (to.left - from.left) * share,
    top: from.top + (to.top - from.top) * share,
    right: from.right + (to.right - from.right) * share,
    bottom: from.bottom + (to.bottom - from.bottom) * share,
  });
  if (isInside(fromBox(to, crop, photo), photo)) {
    return to;
  }
  let low = 0;
  let high = 1;
  for (let step = 0; step < SEARCH_STEPS; step += 1) {
    const middle = (low + high) / 2;
    if (isInside(fromBox(at(middle), crop, photo), photo)) {
      low = middle;
    } else {
      high = middle;
    }
  }
  return at(low);
};

export const moveCrop = (crop: Crop, photo: Dimensions, delta: Point): Crop => {
  const shift = toPhoto(delta, crop);
  return fitCrop(
    {
      ...crop,
      centerX: crop.centerX + shift.x / photo.width,
      centerY: crop.centerY + shift.y / photo.height,
    },
    photo,
  );
};

/**
 * Drags an edge or corner. The handle says which side moves: -1 is left or top, 1 is right or
 * bottom, 0 leaves that direction alone.
 */
export const resizeCrop = (
  crop: Crop,
  photo: Dimensions,
  handle: Point,
  delta: Point,
  ratio: number | null,
): Crop => {
  const start = getBox(crop, photo);
  const turned = getTurnedSize(photo, crop.turns);
  const shortest = Math.min(turned.width, turned.height) * MIN_SHARE;
  let width = Math.max(shortest, start.right - start.left + delta.x * handle.x);
  let height = Math.max(shortest, start.bottom - start.top + delta.y * handle.y);

  if (ratio !== null) {
    if (handle.x === 0) {
      width = height * ratio;
    } else if (handle.y === 0) {
      height = width / ratio;
    } else {
      width = Math.max(width, height * ratio);
      height = width / ratio;
    }
    const grow = Math.max(1, shortest / Math.min(width, height));
    width *= grow;
    height *= grow;
  }

  // The side across from the handle stays put; an untouched direction grows from its middle.
  const place = (low: number, high: number, size: number, side: number): [number, number] => {
    if (side > 0) {
      return [low, low + size];
    }
    if (side < 0) {
      return [high - size, high];
    }
    const middle = (low + high) / 2;
    return [middle - size / 2, middle + size / 2];
  };
  const [left, right] = place(start.left, start.right, width, handle.x);
  const [top, bottom] = place(start.top, start.bottom, height, handle.y);
  const target: Box = { left, top, right, bottom };

  if (ratio !== null) {
    return fromBox(stretch(start, target, crop, photo), crop, photo);
  }
  // One direction at a time, so hitting an edge sideways doesn't also stop the drag up or down.
  const sideways = stretch(start, { ...start, left, right }, crop, photo);
  return fromBox(stretch(sideways, { ...sideways, top, bottom }, crop, photo), crop, photo);
};

/** Width divided by height, or null when the shape is free. */
export const getRatio = ({ aspect, isTall }: CropDraft, photo: Dimensions): number | null => {
  if (aspect === 'free') {
    return null;
  }
  const long =
    aspect === 'original'
      ? Math.max(photo.width, photo.height) / Math.min(photo.width, photo.height)
      : LONG_SIDES[aspect];
  return isTall ? 1 / long : long;
};

const fillRatio = (crop: Crop, photo: Dimensions, ratio: number): Crop => {
  const turned = getTurnedSize(photo, crop.turns);
  // Starts larger than the photo so that fitting it gives the biggest crop of this shape.
  const width = Math.max(turned.width, turned.height * ratio) * 2;
  return fitCrop(
    { ...crop, width: width / turned.width, height: width / ratio / turned.height },
    photo,
  );
};

const settle = (draft: CropDraft, crop: Crop): CropDraft => ({ ...draft, crop, anchor: crop });

export const startCropDraft = (crop: Crop, photo: Dimensions): CropDraft => {
  const { width, height } = getCropSize(crop, photo);
  return { crop, anchor: crop, aspect: 'free', isTall: height > width };
};

export const updateDraftCrop = settle;

export const setDraftAspect = (
  draft: CropDraft,
  photo: Dimensions,
  aspect: AspectKey,
  isTall = draft.isTall,
): CropDraft => {
  const next = { ...draft, aspect, isTall };
  const ratio = getRatio(next, photo);
  return ratio === null ? next : settle(next, fillRatio(draft.crop, photo, ratio));
};

/** Switches between tall and wide. */
export const flipDraftAspect = (draft: CropDraft, photo: Dimensions): CropDraft => {
  const { width, height } = getCropSize(draft.crop, photo);
  const next = { ...draft, isTall: width >= height };
  return settle(next, fillRatio(draft.crop, photo, getRatio(next, photo) ?? height / width));
};

export const turnDraft = (draft: CropDraft): CropDraft => {
  // A mirrored photo turns the other way underneath.
  const turn = (crop: Crop): Crop => ({
    ...crop,
    turns: ((crop.turns + (crop.isFlipped ? 3 : 1)) % 4) as Crop['turns'],
    width: crop.height,
    height: crop.width,
  });
  return { ...draft, crop: turn(draft.crop), anchor: turn(draft.anchor), isTall: !draft.isTall };
};

export const flipDraft = (draft: CropDraft): CropDraft => {
  const flip = (crop: Crop): Crop => ({ ...crop, isFlipped: !crop.isFlipped });
  return { ...draft, crop: flip(draft.crop), anchor: flip(draft.anchor) };
};

/** The tilt as it looks, clockwise. */
export const getShownAngle = ({ angle, isFlipped }: Crop): number => (isFlipped && angle !== 0 ? -angle : angle);

export const setDraftAngle = (draft: CropDraft, photo: Dimensions, shownAngle: number): CropDraft => ({
  ...draft,
  crop: fitCrop({ ...draft.anchor, angle: getShownAngle({ ...draft.anchor, angle: shownAngle }) }, photo),
});

/** The part of the photo a crop touches, from 0 to 1. Offsets are from the crop's middle, 0.5 being its edge. */
export const getPhotoBounds = (
  crop: Crop,
  photo: Dimensions,
  view: Box = { left: -0.5, top: -0.5, right: 0.5, bottom: 0.5 },
): Box => {
  const { width, height } = getCropSize(crop, photo);
  const corners = [
    { x: view.left, y: view.top },
    { x: view.right, y: view.top },
    { x: view.left, y: view.bottom },
    { x: view.right, y: view.bottom },
  ].map((corner) => toPhoto({ x: corner.x * width, y: corner.y * height }, crop));
  const xs = corners.map(({ x }) => crop.centerX + x / photo.width);
  const ys = corners.map(({ y }) => crop.centerY + y / photo.height);
  return {
    left: Math.min(...xs),
    top: Math.min(...ys),
    right: Math.max(...xs),
    bottom: Math.max(...ys),
  };
};

/** Where an upright line across the result, 0 being its left edge and 1 its right, falls on the photo. */
export const getSplitLine = (crop: Crop, photo: Dimensions, share: number): SplitLine => {
  const { cos, sin } = getDirection(crop);
  const x = cos * getSide(crop) * photo.width;
  const y = -sin * getSide(crop) * photo.height;
  return {
    x,
    y,
    limit: (share - 0.5) * getCropSize(crop, photo).width + x * crop.centerX + y * crop.centerY,
  };
};

/** Sets a canvas up so that drawing the whole photo at 0, 0 leaves only the crop visible. */
export const applyCropTransform = (
  context: CanvasRenderingContext2D,
  crop: Crop,
  photo: Dimensions,
): void => {
  const output = getOutputSize(crop, photo);
  const { cos, sin } = getDirection(crop);
  const side = getSide(crop);
  const x = crop.centerX * photo.width;
  const y = crop.centerY * photo.height;

  if (crop.angle === 0) {
    // Lands on whole pixels inside the photo, so an untilted crop is copied without any blur.
    const upright = getTurnedSize(output, crop.turns);
    const left = clamp(Math.round(x - upright.width / 2), 0, photo.width - upright.width);
    const top = clamp(Math.round(y - upright.height / 2), 0, photo.height - upright.height);
    const middle = toResult({ x: left + upright.width / 2, y: top + upright.height / 2 }, crop);
    context.setTransform(
      cos * side, sin, -sin * side, cos,
      Math.round(output.width / 2 - middle.x),
      Math.round(output.height / 2 - middle.y),
    );
    return;
  }

  // One pixel of extra zoom keeps rounding from showing past the photo's edge.
  const zoom = 1 + 2 / Math.min(output.width, output.height);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.translate(output.width / 2, output.height / 2);
  context.scale(zoom * side, zoom);
  context.rotate(getRotation(crop));
  context.translate(-x, -y);
};
