import { isEqual } from 'lodash-es';
import { applyCropTransform, getOutputSize, getPhotoBounds, type Dimensions } from './crop';
import { DEFAULT_DOWNLOAD, type DownloadQuality, type DownloadSettings, type DownloadSize, type DownloadType } from './download';
import { findLensFix, readJpegLensInfo, type LensFix } from './lens';
import { copyDetails } from './photoDetails';
import { readTakenAt } from './photoInfo';
import {
  decodeRaw,
  developPhoto,
  isRawFile,
  isRawImage,
  reduceRaw,
  type EditorImage,
  type RawDecodeResult,
} from './rawDecoder';
import { NO_PERSPECTIVE, type Perspective } from './perspective';
import { createRenderer, DETAIL_REACH, hasDetail, hasEffects, type Region } from './renderer';
import { createSurroundings } from './surroundings';
import { createBackdrop } from './backdrop';
import { createGlowMap } from './glow';
import { hasBlur } from './masks';
import { createHealer } from './spots';
import { DEFAULT_EDITS, type Adjustments, type CameraSettings, type Crop, type Edits } from './types';

const PREVIEW_MAX_EDGE = 2048;
const RAW_PREVIEW_MAX_EDGE = 3000;
const THUMBNAIL_MAX_EDGE = 720;
const LOOK_MAX_EDGE = 240;
const LOOK_QUALITY = 0.8;
const TILE_SIZE = 2048;
// Tiles share a few pixels so their softened edges don't leave lines across a tilted photo.
const TILE_OVERLAP = 4;
const JPEG_QUALITY = 0.92;
const DOWNLOAD_QUALITY: Record<DownloadQuality, number> = {
  high: JPEG_QUALITY,
  small: 0.8,
};
const EXPORT_SCALES = [1, 0.75, 0.5, 0.35, 0.25];
// RAW shrinks by whole-number steps so it can stay 16-bit.
const RAW_EXPORT_SCALES = [1, 0.5, 0.25];

const LARGE_EDGE = 2048;
/** What social media shows posts at. Tall photos get more height, which they allow. */
const SOCIAL_WIDTH = 1080;

export interface ExportResult {
  blob: Blob;
  width: number;
  height: number;
  wasDownscaled: boolean;
}

interface PictureOptions {
  /** The part to draw. */
  crop: Crop;
  maxSide: number;
  /** Size of the image compared with the full photo. */
  photoScale: number;
  type: DownloadType;
  /** The area of this mask gets a red tint. */
  shownMaskId?: string;
}

interface OpenedPhoto {
  /** As it was taken, for switching the camera settings without opening the file again. */
  preview: EditorImage;
  lensFix: LensFix | null;
  /** Size of the full photo, which the preview may be smaller than. */
  width: number;
  height: number;
  notice: string | null;
  /** What a RAW file says, which others keep where readTakenAt finds it. */
  takenAt?: number | null;
}

interface NewPhoto extends OpenedPhoto {
  thumbnail: Blob;
  /** Null for photos that don't say. */
  takenAt: number | null;
}

const decode = async (file: Blob, isPreview: boolean): Promise<RawDecodeResult> => {
  if (isRawFile(file)) {
    return decodeRaw(file, isPreview);
  }
  try {
    const image = await createImageBitmap(file);
    const info = await readJpegLensInfo(file).catch(() => null);
    return { image, lensFix: await findLensFix(info, image), notice: null };
  } catch {
    throw new Error("This browser can't open that file. Try a JPEG, PNG, WebP or camera RAW photo.");
  }
};

const resize = async (image: EditorImage, scale: number): Promise<EditorImage> => {
  if (isRawImage(image)) {
    return reduceRaw(image, Math.ceil(1 / scale));
  }
  return createImageBitmap(image, {
    resizeWidth: Math.max(1, Math.round(image.width * scale)),
    resizeHeight: Math.max(1, Math.round(image.height * scale)),
    resizeQuality: 'high',
  });
};

const fitScale = (image: EditorImage, maxEdge: number): number =>
  Math.min(1, maxEdge / Math.max(image.width, image.height));

const toJpeg = (canvas: HTMLCanvasElement, quality = JPEG_QUALITY): Promise<Blob | null> =>
  new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));

const toPicture = (canvas: HTMLCanvasElement, { type, quality }: Omit<DownloadSettings, 'size'>): Promise<Blob | null> =>
  type === 'png'
    ? new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
    : toJpeg(canvas, DOWNLOAD_QUALITY[quality]);

// iOS keeps canvas memory until the canvas is shrunk, not when it goes out of scope.
const releaseCanvas = (canvas: HTMLCanvasElement): void => {
  canvas.width = 1;
  canvas.height = 1;
};

// Browsers don't throw when a canvas is too big; drawing silently does nothing, so test a pixel.
const createOutputCanvas = (
  width: number,
  height: number,
): { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D } | null => {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  const context = canvas.getContext('2d');
  if (context) {
    try {
      context.fillStyle = '#ffffff';
      context.fillRect(width - 1, height - 1, 1, 1);
      if (context.getImageData(width - 1, height - 1, 1, 1).data[3] === 255) {
        return { canvas, context };
      }
    } catch {
      // Treated the same as a failed pixel test: the caller retries smaller.
    }
  }

  releaseCanvas(canvas);
  return null;
};

/** Cuts out a part of a photo. Chrome cuts the wrong part of photos saved on their side, except when it draws them. */
export const cutPart = async (image: ImageBitmap, { x, y, width, height }: Region): Promise<ImageBitmap> => {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  try {
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('This browser could not read the photo.');
    }
    context.drawImage(image, x, y, width, height, 0, 0, width, height);
    return await createImageBitmap(canvas);
  } finally {
    releaseCanvas(canvas);
  }
};

/** Draws the edited photo, cropped to fill the canvas. */
const renderTiles = async (
  image: EditorImage,
  { adjustments, crop, masks, spots }: Edits,
  context: CanvasRenderingContext2D,
  /** Size compared with the full photo; 0 leaves out noise reduction and sharpening. */
  photoScale: number,
  { frame = crop, shownMaskId }: { /** What a vignette frames, when only a part of it is drawn. */ frame?: Crop; shownMaskId?: string } = {},
): Promise<void> => {
  const bounds = getPhotoBounds(crop, image);
  applyCropTransform(context, crop, image);
  const patches = createHealer(image).update(spots);
  const around = hasEffects(adjustments, masks) ? createSurroundings(image).read(patches) : null;
  const isGlowing = adjustments.glow > 0;
  const backdrop = isGlowing || masks.some(hasBlur) ? createBackdrop(image).read(patches) : null;
  const glow = isGlowing && backdrop ? createGlowMap(backdrop) : null;
  const tileCanvas = document.createElement('canvas');
  const renderer = createRenderer(tileCanvas);
  // Those two look at the pixels around each pixel, so tiles bring some along that aren't drawn.
  const reach = photoScale > 0 && hasDetail(adjustments, masks) ? DETAIL_REACH : 0;

  try {
    for (let y = 0; y < image.height; y += TILE_SIZE) {
      for (let x = 0; x < image.width; x += TILE_SIZE) {
        const width = Math.min(TILE_SIZE + TILE_OVERLAP, image.width - x);
        const height = Math.min(TILE_SIZE + TILE_OVERLAP, image.height - y);
        const isOutside =
          x > bounds.right * image.width + TILE_OVERLAP ||
          x + width < bounds.left * image.width - TILE_OVERLAP ||
          y > bounds.bottom * image.height + TILE_OVERLAP ||
          y + height < bounds.top * image.height - TILE_OVERLAP;
        if (isOutside) {
          continue;
        }
        const left = Math.max(0, x - reach);
        const top = Math.max(0, y - reach);
        const region = {
          x: left,
          y: top,
          width: Math.min(image.width, x + width + reach) - left,
          height: Math.min(image.height, y + height + reach) - top,
        };
        if (isRawImage(image)) {
          renderer.setImage(image, photoScale, region, image);
        } else {
          const tile = await cutPart(image, region);
          renderer.setImage(tile, photoScale, region, image);
          tile.close();
        }
        renderer.setPatches(patches);
        renderer.render(adjustments, masks, { around, backdrop, glow, crop: frame, shownMaskId });
        context.drawImage(tileCanvas, x - left, y - top, width, height, x, y, width, height);
      }
    }
  } finally {
    renderer.dispose();
    tileCanvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
    releaseCanvas(tileCanvas);
  }
};

/**
 * Draws a photo that is open already the way a download would look, no larger than maxSide.
 * Expects a photo that developPhoto returned.
 */
export const renderPicture = async (
  image: EditorImage,
  edits: Edits,
  { crop, maxSide, photoScale, type, shownMaskId }: PictureOptions,
): Promise<Blob> => {
  const { width, height } = getOutputSize(crop, image);
  const output = createOutputCanvas(width, height);
  if (!output) {
    throw new Error('This photo is too large for this device to draw.');
  }
  let small: HTMLCanvasElement | null = null;
  try {
    await renderTiles(image, { ...edits, crop }, output.context, photoScale, { frame: edits.crop, shownMaskId });
    const scale = Math.min(1, maxSide / Math.max(width, height));
    if (scale < 1) {
      small = await shrink(output.canvas, {
        width: Math.max(1, Math.round(width * scale)),
        height: Math.max(1, Math.round(height * scale)),
      });
    }
    const blob = await toPicture(small ?? output.canvas, { type, quality: 'high' });
    if (!blob) {
      throw new Error('This browser could not draw the photo.');
    }
    return blob;
  } finally {
    releaseCanvas(output.canvas);
    if (small) {
      releaseCanvas(small);
    }
  }
};

/** Opens a photo at full size, ready for every other edit. */
export const decodeFull = async (file: Blob, camera: CameraSettings, perspective: Perspective): Promise<EditorImage> => {
  const { image, lensFix } = await decode(file, false);
  const developed = developPhoto(image, lensFix, camera, perspective);
  if (developed !== image) {
    image.close();
  }
  return developed;
};

/** Expects a photo that developPhoto returned. */
export const createThumbnail = async (image: EditorImage): Promise<Blob> => {
  const small = await resize(image, fitScale(image, THUMBNAIL_MAX_EDGE));
  const output = createOutputCanvas(small.width, small.height);
  if (!output) {
    throw new Error('Could not create a thumbnail.');
  }

  try {
    await renderTiles(small, DEFAULT_EDITS, output.context, 0);
    const blob = await toJpeg(output.canvas);
    if (!blob) {
      throw new Error('Could not create a thumbnail.');
    }
    return blob;
  } finally {
    releaseCanvas(output.canvas);
    if (small !== image) {
      small.close();
    }
  }
};

// One at a time, because browsers only allow a few GPU canvases before dropping the main one.
let thumbnailQueue: Promise<unknown> = Promise.resolve();

/** Redraws a saved thumbnail with a photo's edits. */
export const renderThumbnail = (thumbnail: Blob, edits: Edits): Promise<Blob> => {
  // The saved picture already has the camera settings in it.
  if (isEqual({ ...edits, camera: DEFAULT_EDITS.camera }, DEFAULT_EDITS)) {
    return Promise.resolve(thumbnail);
  }
  const result = thumbnailQueue.then(async () => {
    const image = await createImageBitmap(thumbnail);
    const { width, height } = getOutputSize(edits.crop, image);
    const output = createOutputCanvas(width, height);
    try {
      if (!output) {
        return thumbnail;
      }
      // Too small to show noise or sharpness.
      await renderTiles(image, edits, output.context, 0);
      return (await toJpeg(output.canvas)) ?? thumbnail;
    } finally {
      image.close();
      if (output) {
        releaseCanvas(output.canvas);
      }
    }
  });
  thumbnailQueue = result.catch(() => undefined);
  return result;
};

/** For a photo that is saved already, so its picture for the list is there too. */
export const openSavedPhoto = async (file: Blob): Promise<OpenedPhoto> => {
  const { image: full, lensFix, notice, takenAt } = await decode(file, true);
  // RAW previews are decoded at half size.
  const sizeFactor = isRawImage(full) ? 2 : 1;
  const width = full.width * sizeFactor;
  const height = full.height * sizeFactor;
  const maxEdge = isRawImage(full) ? RAW_PREVIEW_MAX_EDGE : PREVIEW_MAX_EDGE;
  const preview = await resize(full, fitScale(full, maxEdge));
  if (preview !== full) {
    full.close();
  }
  return { preview, lensFix, width, height, notice, takenAt };
};

/** Also makes what the list needs. */
export const decodePhoto = async (file: Blob, camera: CameraSettings): Promise<NewPhoto> => {
  const opened = await openSavedPhoto(file);
  const { preview, lensFix, takenAt } = opened;
  const developed = developPhoto(preview, lensFix, camera, NO_PERSPECTIVE);
  const thumbnail = await createThumbnail(developed);
  if (developed !== preview) {
    developed.close();
  }
  const savedDate = await readTakenAt(file).catch(() => null);
  return { ...opened, thumbnail, takenAt: savedDate ?? takenAt ?? null };
};

/** Renders one small picture per look, as data URLs. */
export const renderLooks = async (image: EditorImage, looks: Adjustments[]): Promise<string[]> => {
  const small = await resize(image, fitScale(image, LOOK_MAX_EDGE));
  const canvas = document.createElement('canvas');
  const renderer = createRenderer(canvas);
  try {
    renderer.setImage(small, 0);
    const surroundings = createSurroundings(small);
    const glow = looks.some((look) => look.glow > 0) ? createGlowMap(createBackdrop(small).read([])) : null;
    return looks.map((look) => {
      renderer.render(look, [], { around: hasEffects(look) ? surroundings.read([]) : null, glow });
      return canvas.toDataURL('image/jpeg', LOOK_QUALITY);
    });
  } finally {
    renderer.dispose();
    canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
    releaseCanvas(canvas);
    if (small !== image) {
      small.close();
    }
  }
};

/** How much smaller the chosen size is. Photos are never made larger. */
const getSizeScale = (size: DownloadSize, { width, height }: Dimensions): number => {
  if (size === 'full') {
    return 1;
  }
  return Math.min(1, size === 'large' ? LARGE_EDGE / Math.max(width, height) : SOCIAL_WIDTH / width);
};

/** Draws a finished photo at its chosen size. */
const shrink = async (canvas: HTMLCanvasElement, { width, height }: Dimensions): Promise<HTMLCanvasElement | null> => {
  const small = await createImageBitmap(canvas, { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' });
  const output = createOutputCanvas(width, height);
  output?.context.drawImage(small, 0, 0);
  small.close();
  return output?.canvas ?? null;
};

const exportAtScale = async (
  full: EditorImage,
  scale: number,
  edits: Edits,
  settings: DownloadSettings,
): Promise<ExportResult | null> => {
  const measure = isRawImage(full) ? Math.floor : Math.round;
  const scaled: Dimensions = {
    width: Math.max(1, measure(full.width * scale)),
    height: Math.max(1, measure(full.height * scale)),
  };
  const { width, height } = getOutputSize(edits.crop, scaled);
  const output = createOutputCanvas(width, height);
  if (!output) {
    return null;
  }

  const image = scale === 1 ? full : await resize(full, scale);
  try {
    await renderTiles(image, edits, output.context, scale);
    const wholeSize = getOutputSize(edits.crop, full);
    const sizeScale = getSizeScale(settings.size, wholeSize);
    const chosen: Dimensions = {
      width: Math.max(1, Math.round(wholeSize.width * sizeScale)),
      height: Math.max(1, Math.round(wholeSize.height * sizeScale)),
    };
    if (sizeScale === 1 || width <= chosen.width) {
      const blob = await toPicture(output.canvas, settings);
      return blob
        ? {
            blob,
            width,
            height,
            // Rounding can leave it one pixel short.
            wasDownscaled: chosen.width - width > 1,
          }
        : null;
    }
    const small = await shrink(output.canvas, chosen);
    if (!small) {
      return null;
    }
    const blob = await toPicture(small, settings);
    releaseCanvas(small);
    return blob ? { blob, ...chosen, wasDownscaled: false } : null;
  } finally {
    releaseCanvas(output.canvas);
    if (image !== full) {
      image.close();
    }
  }
};

export const exportPhoto = async (
  file: Blob,
  edits: Edits,
  settings: DownloadSettings = DEFAULT_DOWNLOAD,
): Promise<ExportResult> => {
  const full = await decodeFull(file, edits.camera, edits.crop);
  try {
    const scales = isRawImage(full) ? RAW_EXPORT_SCALES : EXPORT_SCALES;
    const needed = getSizeScale(settings.size, getOutputSize(edits.crop, full));
    // Starts from the smallest one that still has every pixel of the chosen size.
    const first = scales.findLastIndex((scale) => scale >= needed);
    for (const scale of scales.slice(first)) {
      const result = await exportAtScale(full, scale, edits, settings);
      if (result) {
        return result;
      }
    }
    throw new Error('This photo is too large for this device to export.');
  } finally {
    full.close();
  }
};

/** Ready to save: in the chosen size and file type, with the date and camera of the original. */
export const exportDownload = async (
  file: Blob,
  edits: Edits,
  settings: DownloadSettings,
  takenAt?: number | null,
): Promise<ExportResult> => {
  const result = await exportPhoto(file, edits, settings);
  return { ...result, blob: await copyDetails(file, result.blob, settings.type, takenAt) };
};
