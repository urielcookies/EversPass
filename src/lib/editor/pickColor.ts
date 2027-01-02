import { clamp } from 'lodash-es';
import type { Point } from './crop';
import { isRawImage, type EditorImage } from './rawDecoder';
import type { Adjustments, ColorMask } from './types';

type Color = [red: number, green: number, blue: number];

/** Radius that is averaged, as a share of the longest side, so noise doesn't decide the color. */
const PICK_RADIUS = 0.004;
/** Past these there is no real color left to measure. */
const DARKEST = 0.004;
const BRIGHTEST = 0.985;
/** Past the end of the sliders by more than this, it is the color of the thing itself and not of the light. */
const MAX_CAST = 220;

export const toLinear = (value: number): number => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);

/** The photo's own color at a spot in linear light, the way the first drawing step reads it. */
const readColor = (image: EditorImage, { x, y }: Point): Color => {
  const radius = Math.max(1, Math.round(PICK_RADIUS * Math.max(image.width, image.height)));
  const left = clamp(Math.round(x * image.width) - radius, 0, image.width - 1);
  const top = clamp(Math.round(y * image.height) - radius, 0, image.height - 1);
  const width = Math.min(radius * 2 + 1, image.width - left);
  const height = Math.min(radius * 2 + 1, image.height - top);
  const total: Color = [0, 0, 0];
  const count = width * height;

  if (isRawImage(image)) {
    for (let row = top; row < top + height; row += 1) {
      for (let column = left; column < left + width; column += 1) {
        const at = (row * image.width + column) * 3;
        total[0] += image.data[at];
        total[1] += image.data[at + 1];
        total[2] += image.data[at + 2];
      }
    }
    const [red, green, blue] = total.map((value) => (value / count / 65535) * image.gain);
    if (!image.look) {
      return [red, green, blue];
    }
    const { matrix } = image.look;
    return [0, 1, 2].map((row) =>
      Math.max(0, matrix[row] * red + matrix[row + 3] * green + matrix[row + 6] * blue),
    ) as Color;
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) {
    throw new Error('This browser could not read the photo.');
  }
  context.fillStyle = '#fff';
  context.fillRect(0, 0, width, height);
  context.drawImage(image, left, top, width, height, 0, 0, width, height);
  const { data } = context.getImageData(0, 0, width, height);
  for (let at = 0; at < data.length; at += 4) {
    total[0] += toLinear(data[at] / 255);
    total[1] += toLinear(data[at + 1] / 255);
    total[2] += toLinear(data[at + 2] / 255);
  }
  return total.map((value) => value / count) as Color;
};

/**
 * The white balance that turns this spot gray, or as close as the sliders go. Null when the spot was
 * never gray. Reverses the shader's formula.
 */
export const findWhiteBalance = (
  image: EditorImage,
  point: Point,
): { balance: Pick<Adjustments, 'temperature' | 'tint'>; isExact: boolean } | null => {
  const color = readColor(image, point);
  const [red, green, blue] = color;
  const isLost = !isRawImage(image) && Math.max(...color) > BRIGHTEST;
  if (Math.min(...color) < DARKEST || isLost) {
    return null;
  }
  const temperature = Math.round((Math.log2(blue / red) / 0.8) * 100);
  const tint = Math.round((Math.log2(green / Math.sqrt(red * blue)) / 0.3) * 100);
  if (Math.abs(temperature) > MAX_CAST || Math.abs(tint) > MAX_CAST) {
    return null;
  }
  const balance = { temperature: clamp(temperature, -100, 100), tint: clamp(tint, -100, 100) };
  return { balance, isExact: balance.temperature === temperature && balance.tint === tint };
};

/** Must match the list in the shader: where each of MIXER_COLORS sits on the OKLCH color wheel. */
export const MIXER_HUES = [29, 60, 105, 142, 195, 253, 300, 345];

/** Must match toOklab in the shader. */
export const toOklab = (red: number, green: number, blue: number): NonNullable<ColorMask['color']> => {
  const long = Math.cbrt(0.4122214708 * red + 0.5363325363 * green + 0.0514459929 * blue);
  const medium = Math.cbrt(0.2119034982 * red + 0.6806995451 * green + 0.1073969566 * blue);
  const short = Math.cbrt(0.0883024619 * red + 0.2817188376 * green + 0.6299787005 * blue);
  return [
    0.2104542553 * long + 0.793617785 * medium - 0.0040720468 * short,
    1.9779984951 * long - 2.428592205 * medium + 0.4505937099 * short,
    0.0259040371 * long + 0.7827717662 * medium - 0.808675766 * short,
  ];
};

/** Other apps name a hue after the color wheel of screens. This is where the same color is on the OKLCH one. */
export const pickHue = (screenHue: number): number => {
  const [red, green, blue] = [0, 8, 4].map((offset) => {
    const place = (offset + screenHue / 30) % 12;
    return toLinear(0.5 - 0.5 * Math.max(-1, Math.min(place - 3, 9 - place, 1)));
  });
  const [, a, b] = toOklab(red, green, blue);
  return Math.round((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
};

/** What a color mask looks for. */
export const pickMaskColor = (image: EditorImage, point: Point): NonNullable<ColorMask['color']> => {
  const lab = toOklab(...readColor(image, point));
  return lab.map((value) => Number(value.toFixed(4))) as NonNullable<ColorMask['color']>;
};
