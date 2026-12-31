import type LibRaw from 'libraw-wasm-nothread';
import type { LibRawSettings } from 'libraw-wasm-nothread';
import { isOffline } from '@/lib/offline';
import { matchCamera, type CameraLook } from './cameraMatch';
import { getWarp, hasPerspective, type Perspective, type Warp } from './perspective';
import { findLensFix, fixPixels, readLensInfo, type LensFix, type LensInfo } from './lens';
import type { CameraSettings } from './types';

const RAW_EXTENSIONS = [
  'arw', 'sr2', 'srf',
  'cr2', 'cr3', 'crw',
  'nef', 'nrw',
  'raf',
  'rw2', 'rwl', 'raw',
  'orf', 'ori',
  'pef',
  'dng', 'gpr',
  'srw',
  '3fr', 'fff',
  'iiq',
  'x3f',
];

const DECODE_TIMEOUT_MS = 120_000;
const SAMPLE_TARGET = 20_000;
const MAX_16_BIT = 65535;

// The package types gamm as two values but silently ignores it unless it gets all six.
const LINEAR_GAMMA = [1, 1, 0, 0, 0, 0] as unknown as [number, number];

// Linear, 16-bit and without auto-brightening, so highlight detail survives until the sliders run.
const DECODE_SETTINGS: LibRawSettings = {
  outputBps: 16,
  outputColor: 1,
  gamm: LINEAR_GAMMA,
  noAutoBright: true,
  useCameraWb: true,
  highlight: 2,
};

export interface RawImage {
  kind: 'raw';
  width: number;
  height: number;
  /** Linear RGB, three values per pixel. */
  data: Uint16Array;
  /** Brightness multiplier that matches the camera's own rendering. */
  gain: number;
  /** Null when it shouldn't or can't be drawn in the camera's colors. */
  look: CameraLook | null;
  close: () => void;
}

export type EditorImage = ImageBitmap | RawImage;

export interface RawDecodeResult {
  image: EditorImage;
  lensFix: LensFix | null;
  notice: string | null;
  /** When it was taken, for files that keep it where only the decoder can read it. */
  takenAt?: number | null;
}

export const PHOTO_ACCEPT = ['image/*', ...RAW_EXTENSIONS.map((extension) => `.${extension}`)].join(',');

export const isRawName = (name: string): boolean =>
  RAW_EXTENSIONS.includes(name.split('.').pop()?.toLowerCase() ?? '');

export const isRawFile = (file: Blob): boolean => file instanceof File && isRawName(file.name);

export const isRawImage = (image: EditorImage): image is RawImage => 'kind' in image;

const createRawImage = (
  width: number,
  height: number,
  data: Uint16Array,
  gain: number,
  look: CameraLook | null,
): RawImage => ({
  kind: 'raw',
  width,
  height,
  data,
  gain,
  look,
  close: () => undefined,
});

const toLinear = (value: number): number =>
  value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;

const luminance = (red: number, green: number, blue: number): number =>
  0.2126 * red + 0.7152 * green + 0.0722 * blue;

const percentile = (sorted: number[], position: number): number =>
  sorted[Math.floor((sorted.length - 1) * position)] ?? 0;

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

const sampleRaw = (data: Uint16Array): number[] => {
  const pixels = data.length / 3;
  const step = Math.max(1, Math.floor(pixels / SAMPLE_TARGET));
  const samples: number[] = [];
  for (let pixel = 0; pixel < pixels; pixel += step) {
    const index = pixel * 3;
    samples.push(luminance(data[index], data[index + 1], data[index + 2]) / MAX_16_BIT);
  }
  return samples.sort((a, b) => a - b);
};

const sampleBitmap = (bitmap: ImageBitmap): number[] => {
  const scale = Math.min(1, 160 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));

  const context = canvas.getContext('2d');
  if (!context) {
    return [];
  }
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  const samples: number[] = [];
  for (let index = 0; index < data.length; index += 4) {
    samples.push(
      luminance(
        toLinear(data[index] / 255),
        toLinear(data[index + 1] / 255),
        toLinear(data[index + 2] / 255),
      ),
    );
  }
  return samples.sort((a, b) => a - b);
};

// Sensor data is much darker than what the camera shows, so match the preview the camera embedded.
const calculateGain = (data: Uint16Array, preview: ImageBitmap | null): number => {
  const raw = sampleRaw(data);
  const rawMedian = percentile(raw, 0.5);
  const previewMedian = preview ? percentile(sampleBitmap(preview), 0.5) : 0;

  if (rawMedian > 0 && previewMedian > 0) {
    return clamp(previewMedian / rawMedian, 0.25, 16);
  }
  return clamp(0.85 / Math.max(percentile(raw, 0.99), 1e-4), 1, 8);
};

const readEmbeddedPreview = async (decoder: LibRaw): Promise<ImageBitmap | null> => {
  try {
    const thumbnail = await decoder.thumbnailData();
    if (thumbnail?.format !== 'jpeg') {
      return null;
    }
    return await createImageBitmap(new Blob([new Uint8Array(thumbnail.data)], { type: 'image/jpeg' }));
  } catch {
    return null;
  }
};

const readSensorData = async (
  decoder: LibRaw,
  preview: ImageBitmap | null,
  info: LensInfo | null,
): Promise<{ image: RawImage; lensFix: LensFix | null } | null> => {
  try {
    const image = await decoder.imageData();
    if (!image || !(image.data instanceof Uint16Array) || image.colors !== 3) {
      return null;
    }
    if (image.data.length !== image.width * image.height * 3) {
      return null;
    }
    const { width, height, data } = image;
    const gain = calculateGain(data, preview);
    const lensFix = await findLensFix(info, { width, height });
    const look = preview && matchCamera({ width, height, data, gain }, preview, lensFix);
    return { image: createRawImage(width, height, data, gain, look), lensFix };
  } catch {
    return null;
  }
};

/** Fills in what the file's own details left out, for brands that keep them somewhere else. */
const completeLensInfo = async (decoder: LibRaw, info: LensInfo | null): Promise<LensInfo | null> => {
  try {
    const details = await decoder.metadata(true);
    if (!details) {
      return info;
    }
    return {
      make: info?.make || details.camera_make || '',
      model: info?.model || details.camera_model || '',
      lens: info?.lens || details.lens?.Lens || details.lens?.makernotes?.Lens || '',
      focal: info?.focal || details.focal_len || 0,
      aperture: info?.aperture || details.aperture || 0,
      fullFrameFocal: info?.fullFrameFocal || details.lens?.FocalLengthIn35mmFormat || 0,
      stored: info?.stored ?? null,
    };
  } catch {
    return info;
  }
};

const readTimestamp = async (decoder: LibRaw): Promise<number | null> => {
  try {
    const time = (await decoder.metadata(false))?.timestamp.getTime();
    return time && time > 0 ? time : null;
  } catch {
    return null;
  }
};

const withTimeout = <T>(work: Promise<T>): Promise<T> => {
  let timer: number | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = window.setTimeout(
      () => reject(new Error('This RAW file took too long to open.')),
      DECODE_TIMEOUT_MS,
    );
  });
  return Promise.race([work, timeout]).finally(() => window.clearTimeout(timer));
};

const decodeWith = async (
  decoder: LibRaw,
  file: Blob,
  settings: LibRawSettings,
): Promise<RawDecodeResult> => {
  let info: LensInfo | null = null;
  try {
    const bytes = await file.arrayBuffer();
    // Read first, because opening gives the bytes away to the decoder.
    info = readLensInfo(bytes);
    await decoder.open(new Uint8Array(bytes), settings);
  } catch {
    throw new Error("This RAW file couldn't be read. The camera or format may not be supported yet.");
  }

  const preview = await readEmbeddedPreview(decoder);
  const takenAt = await readTimestamp(decoder);
  const sensor = await readSensorData(decoder, preview, await completeLensInfo(decoder, info));
  if (sensor) {
    preview?.close();
    return { ...sensor, notice: null, takenAt };
  }
  if (preview) {
    return {
      image: preview,
      // The camera already fixed its own picture.
      lensFix: null,
      notice:
        "This camera's RAW format isn't supported yet, so you're editing the JPEG preview stored inside the file.",
      takenAt,
    };
  }
  throw new Error("This RAW file couldn't be read. The camera or format may not be supported yet.");
};

/** Without internet it would wait for its files, which are only kept once a RAW photo was opened. */
export const canDecodeRaw = async (): Promise<boolean> => {
  if (!isOffline()) {
    return true;
  }
  const kept = await Promise.all((await caches.keys()).map(async (name) => (await caches.open(name)).keys()));
  const addresses = kept.flat().map(({ url }) => url);
  return [/\/libraw-[^/]*\.wasm$/, /\/worker-[^/]*\.js$/].every((file) => addresses.some((url) => file.test(url)));
};

export const decodeRaw = async (file: Blob, isPreview: boolean): Promise<RawDecodeResult> => {
  const { default: Decoder } = await import('libraw-wasm-nothread');
  const decoder = new Decoder();
  try {
    return await withTimeout(
      decodeWith(decoder, file, { ...DECODE_SETTINGS, halfSize: isPreview }),
    );
  } finally {
    // The decoder keeps the whole photo in memory until its worker is stopped.
    decoder.dispose();
  }
};

export const reduceRaw = (image: RawImage, factor: number): RawImage => {
  if (factor <= 1) {
    return image;
  }

  const width = Math.max(1, Math.floor(image.width / factor));
  const height = Math.max(1, Math.floor(image.height / factor));
  const columns = Math.min(factor, image.width);
  const rows = Math.min(factor, image.height);
  const data = new Uint16Array(width * height * 3);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let red = 0;
      let green = 0;
      let blue = 0;
      for (let row = 0; row < rows; row += 1) {
        let source = ((y * factor + row) * image.width + x * factor) * 3;
        for (let column = 0; column < columns; column += 1) {
          red += image.data[source];
          green += image.data[source + 1];
          blue += image.data[source + 2];
          source += 3;
        }
      }
      const target = (y * width + x) * 3;
      const count = rows * columns;
      data[target] = red / count;
      data[target + 1] = green / count;
      data[target + 2] = blue / count;
    }
  }

  return createRawImage(width, height, data, image.gain, image.look);
};

const NO_FIX: Pick<LensFix, 'bend' | 'light'> = { bend: null, light: null };

const fixBitmap = (image: ImageBitmap, fix: Pick<LensFix, 'bend' | 'light'>, warp: Warp | null): ImageBitmap => {
  const { width, height } = image;
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) {
    throw new Error("The photo couldn't be straightened on this device.");
  }
  context.drawImage(image, 0, 0);
  const { data } = context.getImageData(0, 0, width, height);
  const fixed = fixPixels({ data, width, height, channels: 4 }, fix, warp);
  context.putImageData(new ImageData(fixed.data, width, height), 0, 0);
  return canvas.transferToImageBitmap();
};

/** Returns the photo that every other edit starts from. The one passed in is left as it was. */
export const developPhoto = (
  image: EditorImage,
  lensFix: LensFix | null,
  { hasCameraColors, hasLensFix }: CameraSettings,
  perspective: Perspective,
): EditorImage => {
  const warp = hasPerspective(perspective) ? getWarp(perspective) : null;
  const fix = (hasLensFix && lensFix) || (warp && NO_FIX);
  if (!isRawImage(image)) {
    return fix ? fixBitmap(image, fix, warp) : image;
  }
  const { width, height, gain } = image;
  const look = hasCameraColors ? image.look : null;
  if (!fix) {
    return look === image.look ? image : createRawImage(width, height, image.data, gain, look);
  }
  const { data, scale } = fixPixels({ data: image.data, width, height, channels: 3 }, fix, warp);
  return createRawImage(width, height, data, gain * scale, look);
};
