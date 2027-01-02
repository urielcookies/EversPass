import { getCropSize, type Box, type Dimensions } from '../crop';
import type { DownloadType } from '../download';
import { decodeFull, openSavedPhoto, renderPicture } from '../exportImage';
import { NO_PERSPECTIVE } from '../perspective';
import { developPhoto, isRawFile, type EditorImage } from '../rawDecoder';
import { DEFAULT_EDITS, RAW_CAMERA, type Crop, type Edits } from '../types';
import { CommandError } from './check';
import { cropToPart, PART } from './frame';
import { defineCommand, type Command, type CommandContext, type TextSchema } from './types';

/** As many pixels as the AI looks at. It makes larger pictures smaller itself. */
const PICTURE_PIXELS = 1300 * 1300;

/** Opening the full photo takes long and a lot of memory, above all a RAW photo on a phone. So half of the pixels are enough without it. */
const ENOUGH = Math.SQRT1_2;

/** The long side of a picture with that many pixels, in any shape. Never more than the photo has. */
const getLongSide = (crop: Crop, size: Dimensions): number => {
  const { width, height } = getCropSize(crop, size);
  const longSide = Math.max(width, height);
  return Math.min(Math.round(longSide), Math.floor(Math.sqrt((PICTURE_PIXELS * longSide) / Math.min(width, height))));
};

export const WHICH = {
  type: 'string',
  enum: ['this', 'second'],
  description: '"this" is the photo being edited, and what you get without it. "second" is the picture to compare with.',
} as const satisfies TextSchema;

interface DrawOptions {
  /** Of the photo as it looks now, each side from 0 to 1. */
  part?: Box;
  longSide?: number;
  /** The area of this mask gets the same red as in the editor. */
  shownMaskId?: string;
  type?: DownloadType;
  /** How large the whole photo is, when the image is a smaller copy. Keeps grain and sharpness the way a download has them. */
  size?: Dimensions;
}

/** Draws the photo the way a download would look. */
const drawPhoto = (
  image: EditorImage,
  edits: Edits,
  { part, longSide, shownMaskId, type = 'jpeg', size = image }: DrawOptions = {},
): Promise<Blob> => {
  const crop = part ? cropToPart(edits.crop, size, part) : edits.crop;
  return renderPicture(image, edits, {
    crop,
    maxSide: longSide ?? getLongSide(crop, size),
    photoScale: Math.min(1, image.width / size.width),
    type,
    shownMaskId,
  });
};

interface ContextOptions extends Omit<DrawOptions, 'size'> {
  photo?: (typeof WHICH.enum)[number];
}

const drawSecond = async (reference: Blob | null, options: DrawOptions): Promise<Blob> => {
  if (!reference) {
    throw new CommandError('There is no second picture. Leave "photo" out, or ask for a picture to compare with.');
  }
  const camera = isRawFile(reference) ? RAW_CAMERA : DEFAULT_EDITS.camera;
  const { preview, lensFix, width, height } = await openSavedPhoto(reference);
  const image = developPhoto(preview, lensFix, camera, NO_PERSPECTIVE);
  try {
    return await drawPhoto(image, { ...DEFAULT_EDITS, camera }, { ...options, size: { width, height } });
  } finally {
    image.close();
    if (image !== preview) {
      preview.close();
    }
  }
};

/** Draws one of the two pictures a command can look at. */
export const renderView = async (
  { edits, image, size, file, reference }: CommandContext,
  { photo = 'this', ...rest }: ContextOptions,
): Promise<Blob> => {
  const options = { ...rest, size };
  const { part } = rest;
  if (photo === 'second') {
    return drawSecond(reference, options);
  }
  const crop = part ? cropToPart(edits.crop, size, part) : edits.crop;
  const turned = crop.turns % 2 === 0 ? image : { width: image.height, height: image.width };
  const shownSide = Math.max(crop.width * turned.width, crop.height * turned.height);
  if (shownSide >= (rest.longSide ?? getLongSide(crop, size) * ENOUGH) || image.width >= size.width) {
    return drawPhoto(image, edits, options);
  }
  // So far in, the editor's copy has too few pixels.
  const full = await decodeFull(file, edits.camera, edits.crop);
  try {
    return await drawPhoto(full, edits, options);
  } finally {
    full.close();
  }
};

const lookAtPhoto = defineCommand({
  name: 'look_at_photo',
  description:
    'Shows a small picture of how the photo looks now. Give "part" to look closer, for example at a face. Places in other commands always count on the whole photo, not on the part.',
  parameters: { type: 'object', properties: { photo: WHICH, part: PART }, required: [] },
  run: async (input, context) => ({ picture: await renderView(context, input) }),
});

export const LOOK_COMMANDS: Command[] = [lookAtPhoto];
