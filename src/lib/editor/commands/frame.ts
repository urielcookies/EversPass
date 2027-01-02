import { isEqual } from 'lodash-es';
import {
  fitCrop,
  flipDraft,
  getCropSize,
  getPhotoBounds,
  getShownAngle,
  MAX_ANGLE,
  moveCrop,
  setDraftAngle,
  setDraftAspect,
  startCropDraft,
  turnDraft,
  type AspectKey,
  type Box,
  type Dimensions,
  type Point,
} from '../crop';
import { isSamePerspective, moveWithPerspective } from '../perspective';
import type { Crop, Edits } from '../types';
import { CommandError } from './check';
import { defineCommand, type Command, type ObjectSchema } from './types';

/** A part of the photo as it looks now, each side from 0 to 1. */
export const PART = {
  type: 'object',
  description: 'For example the top left quarter: {"left":0,"top":0,"right":0.5,"bottom":0.5}',
  properties: {
    left: { type: 'number', minimum: 0, maximum: 1 },
    top: { type: 'number', minimum: 0, maximum: 1 },
    right: { type: 'number', minimum: 0, maximum: 1 },
    bottom: { type: 'number', minimum: 0, maximum: 1 },
  },
  required: ['left', 'top', 'right', 'bottom'],
} as const satisfies ObjectSchema;

/** Smaller than this, a picture has too few pixels left. The same as dragging the crop. */
const MIN_SIDE = 0.05;
const TOLERANCE = 1e-4;
const FULL_SIZE = { centerX: 0.5, centerY: 0.5, width: 1, height: 1 };

const SHAPES: Record<string, { aspect: AspectKey; isTall?: boolean }> = {
  original: { aspect: 'original' },
  '1:1': { aspect: '1:1' },
  '4:5': { aspect: '4:5', isTall: true },
  '5:4': { aspect: '4:5', isTall: false },
  '2:3': { aspect: '3:2', isTall: true },
  '3:2': { aspect: '3:2', isTall: false },
  '9:16': { aspect: '16:9', isTall: true },
  '16:9': { aspect: '16:9', isTall: false },
};

/** Everything that fits with this tilt. */
const getWholeCrop = (crop: Crop, size: Dimensions): Crop =>
  fitCrop({ ...crop, ...FULL_SIZE }, size);

const isWhole = (crop: Crop, size: Dimensions): boolean => {
  const whole = getWholeCrop(crop, size);
  return (['width', 'height', 'centerX', 'centerY'] as const).every((key) => Math.abs(crop[key] - whole[key]) < TOLERANCE);
};

/** Cuts a part out of what the crop shows now. */
export const cropToPart = (crop: Crop, size: Dimensions, { left, top, right, bottom }: Box): Crop => {
  if (right - left < MIN_SIDE || bottom - top < MIN_SIDE) {
    throw new CommandError('The part is too small or turned around. "right" must be at least 0.05 more than "left", and "bottom" at least 0.05 more than "top".');
  }
  const shown = getCropSize(crop, size);
  return moveCrop(
    { ...crop, width: crop.width * (right - left), height: crop.height * (bottom - top) },
    size,
    { x: ((left + right) / 2 - 0.5) * shown.width, y: ((top + bottom) / 2 - 0.5) * shown.height },
  );
};

/** Where a place on the photo as it looks now is on the photo as it was taken. Both from 0 to 1. */
export const toPhotoPlace = ({ x, y }: Point, crop: Crop, size: Dimensions): Point => {
  const { left, top } = getPhotoBounds(crop, size, { left: x - 0.5, top: y - 0.5, right: x - 0.5, bottom: y - 0.5 });
  return { x: left, y: top };
};

/** The other way around. Below 0 or above 1 when the crop leaves the place out. */
export const toShownPlace = ({ x, y }: Point, crop: Crop, size: Dimensions): Point => {
  const start = toPhotoPlace({ x: 0, y: 0 }, crop, size);
  const across = toPhotoPlace({ x: 1, y: 0 }, crop, size);
  const down = toPhotoPlace({ x: 0, y: 1 }, crop, size);
  const [a, b] = [across.x - start.x, down.x - start.x];
  const [c, d] = [across.y - start.y, down.y - start.y];
  const area = a * d - b * c;
  return {
    x: ((x - start.x) * d - (y - start.y) * b) / area,
    y: ((y - start.y) * a - (x - start.x) * c) / area,
  };
};

/** Masks and removed spots stay on the same things when leaning lines are straightened. */
export const withCrop = (edits: Edits, crop: Crop): Edits => ({
  ...edits,
  ...(!isSamePerspective(edits.crop, crop) && moveWithPerspective(edits, edits.crop, crop)),
  crop,
});

/** What the crop keeps, in the words of the two commands below. */
export const describeFrame = (crop: Crop, size: Dimensions) => {
  const { width, height } = getCropSize(crop, size);
  return {
    width: Math.round(width),
    height: Math.round(height),
    isCropped: !isWhole(crop, size),
    angle: getShownAngle(crop),
    quarterTurns: crop.turns,
    isMirrored: crop.isFlipped,
    vertical: crop.vertical,
    horizontal: crop.horizontal,
  };
};

const cropPhoto = defineCommand({
  name: 'crop_photo',
  description:
    'Cuts the photo. Give "part" or "shape", not both. Places are on the photo as it looks now. {"shape":"whole"} brings back everything that was cut off.',
  parameters: {
    type: 'object',
    properties: {
      part: PART,
      shape: {
        type: 'string',
        enum: ['whole', 'original', '1:1', '4:5', '5:4', '2:3', '3:2', '9:16', '16:9'],
        description: 'Width to height. Keeps as much as fits around the same middle. 4:5 is tall, 16:9 is wide.',
      },
    },
    required: [],
  },
  run: ({ part, shape }, { edits, size }) => {
    if ((part === undefined) === (shape === undefined)) {
      throw new CommandError('Give either "part" or "shape". For example {"shape":"4:5"}.');
    }
    let { crop } = edits;
    if (part) {
      crop = cropToPart(crop, size, part);
    } else if (shape === 'whole') {
      crop = getWholeCrop(crop, size);
    } else if (shape) {
      const whole = getCropSize({ ...crop, ...FULL_SIZE }, size);
      const { aspect, isTall = whole.height > whole.width } = SHAPES[shape];
      crop = setDraftAspect(startCropDraft(crop, size), size, aspect, isTall).crop;
    }
    return { edits: withCrop(edits, crop), data: { crop: describeFrame(crop, size) } };
  },
});

const straightenPhoto = defineCommand({
  name: 'straighten_photo',
  description:
    'Turns, mirrors or straightens the photo. "turn" is done first and adds to how the photo stands now. The other values replace the old ones.',
  parameters: {
    type: 'object',
    properties: {
      turn: { type: 'string', enum: ['right', 'left', 'upside_down'], description: 'Turns the whole photo by a quarter or a half' },
      isMirrored: { type: 'boolean', description: 'true swaps left and right, false shows it as it was taken' },
      angle: {
        type: 'number',
        minimum: -MAX_ANGLE,
        maximum: MAX_ANGLE,
        description: 'Degrees clockwise, for a tilted horizon. If the right side hangs down by 2 degrees, use -2',
      },
      vertical: { type: 'number', minimum: -100, maximum: 100, description: 'Straightens buildings that lean back' },
      horizontal: { type: 'number', minimum: -100, maximum: 100, description: 'Straightens walls seen from the side' },
    },
    required: [],
  },
  run: ({ turn, isMirrored, angle, vertical, horizontal }, { edits, size }) => {
    if (isEqual([turn, isMirrored, angle, vertical, horizontal], Array(5).fill(undefined))) {
      throw new CommandError('Nothing to change. Give at least one of: turn, isMirrored, angle, vertical, horizontal. For example {"angle":-2}.');
    }
    let draft = startCropDraft(edits.crop, size);
    const turns = turn ? { right: 1, upside_down: 2, left: 3 }[turn] : 0;
    for (let count = 0; count < turns; count += 1) {
      draft = turnDraft(draft);
    }
    if (isMirrored !== undefined && isMirrored !== draft.crop.isFlipped) {
      draft = flipDraft(draft);
    }
    if (angle !== undefined) {
      // Tilting cuts off the corners. Starting from everything brings them back when the tilt gets smaller again.
      const anchor = isWhole(draft.crop, size) ? { ...draft.crop, ...FULL_SIZE } : draft.crop;
      draft = setDraftAngle({ ...draft, anchor }, size, angle);
    }
    const crop = {
      ...draft.crop,
      vertical: vertical ?? draft.crop.vertical,
      horizontal: horizontal ?? draft.crop.horizontal,
    };
    return { edits: withCrop(edits, crop), data: { crop: describeFrame(crop, size) } };
  },
});

export const FRAME_COMMANDS: Command[] = [cropPhoto, straightenPhoto];
