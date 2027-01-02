import { clamp, sortBy, sum } from 'lodash-es';
import { MIXER_HUES, toLinear, toOklab } from '../pickColor';
import { MIXER_COLORS, type MixerColor } from '../types';
import { PART } from './frame';
import { renderView, WHICH } from './look';
import { defineCommand, type Command } from './types';

/** Enough for steady numbers, and quick to count. */
const MEASURE_EDGE = 512;
const LEVELS = 100;
/** Where dark parts end and bright parts begin, in lightness from 0 to 100. */
const ZONES = { dark: [0, 40], middle: [40, 70], bright: [70, 101] } as const;
/** Grayer than this, a pixel has no color worth naming. */
const MIN_CHROMA = 0.04;
/** The strongest color screens can show is about this far from gray. */
const MAX_CHROMA = 0.32;
/** Turns a tint into numbers about as large as the sliders'. A clear warm light is around 20. */
const TINT_SCALE = 400;
const MAX_COLORS = 4;

interface Tint {
  count: number;
  a: number;
  b: number;
}

const toPercent = (part: number, whole: number): number => Math.round((part / whole) * 100);

const toTint = (value: number): number => Math.round(clamp(value * TINT_SCALE, -100, 100)) + 0;

const findNearestColor = (hue: number): MixerColor => {
  const distances = MIXER_HUES.map((center) => Math.abs(((hue - center + 540) % 360) - 180));
  return MIXER_COLORS[distances.indexOf(Math.min(...distances))];
};

/** What a small model can't see well in a picture, as numbers. */
export const measurePixels = (data: Uint8ClampedArray) => {
  const levels = new Array<number>(LEVELS + 1).fill(0);
  const zones: Record<keyof typeof ZONES, Tint> = {
    dark: { count: 0, a: 0, b: 0 },
    middle: { count: 0, a: 0, b: 0 },
    bright: { count: 0, a: 0, b: 0 },
  };
  const colors = new Map<MixerColor, { count: number; weight: number; total: [number, number, number] }>();
  const total = data.length / 4;
  let black = 0;
  let white = 0;
  let chromaSum = 0;

  for (let at = 0; at < data.length; at += 4) {
    const [red, green, blue] = [data[at], data[at + 1], data[at + 2]];
    const [light, a, b] = toOklab(toLinear(red / 255), toLinear(green / 255), toLinear(blue / 255));
    const level = clamp(Math.round(light * LEVELS), 0, LEVELS);
    levels[level] += 1;
    black += red + green + blue === 0 ? 1 : 0;
    white += red + green + blue === 765 ? 1 : 0;

    const zone = level < ZONES.dark[1] ? zones.dark : level < ZONES.middle[1] ? zones.middle : zones.bright;
    zone.count += 1;
    zone.a += a;
    zone.b += b;

    const chroma = Math.hypot(a, b);
    chromaSum += chroma;
    if (chroma >= MIN_CHROMA) {
      const name = findNearestColor((Math.atan2(b, a) * 180) / Math.PI);
      const color = colors.get(name) ?? { count: 0, weight: 0, total: [0, 0, 0] };
      color.count += 1;
      color.weight += chroma;
      color.total = [color.total[0] + red, color.total[1] + green, color.total[2] + blue];
      colors.set(name, color);
    }
  }

  const getLevelAt = (share: number): number => {
    let counted = 0;
    return levels.findIndex((count) => {
      counted += count;
      return counted >= share * total;
    });
  };
  const describeZone = ({ count, a, b }: Tint) =>
    count === 0 ? { share: 0 } : { share: toPercent(count, total), warmth: toTint(b / count), pinkness: toTint(a / count) };
  const darkest = getLevelAt(0.02);
  const brightest = getLevelAt(0.98);

  return {
    brightness: Math.round(sum(levels.map((count, level) => count * level)) / total),
    contrast: brightest - darkest,
    darkest,
    brightest,
    pureBlackPercent: toPercent(black, total),
    pureWhitePercent: toPercent(white, total),
    colorfulness: Math.round(clamp((chromaSum / total / MAX_CHROMA) * 100, 0, 100)),
    darkParts: describeZone(zones.dark),
    middleParts: describeZone(zones.middle),
    brightParts: describeZone(zones.bright),
    strongestColors: sortBy([...colors], ([, { weight }]) => -weight)
      .filter(([, { count }]) => toPercent(count, total) > 0)
      .slice(0, MAX_COLORS)
      .map(([color, { count, total: mixed }]) => ({
        color,
        share: toPercent(count, total),
        example: `#${mixed.map((value) => Math.round(value / count).toString(16).padStart(2, '0')).join('')}`,
      })),
  };
};

const measurePhoto = defineCommand({
  name: 'measure_photo',
  description:
    'Numbers about how the photo looks now. To copy a look, measure "second" and "this" and bring the numbers closer. brightness, contrast, darkest, brightest and colorfulness go from 0 to 100. warmth: above 0 is yellow, below 0 is blue. pinkness: above 0 is pink, below 0 is green. share is percent of the photo.',
  parameters: { type: 'object', properties: { photo: WHICH, part: PART }, required: [] },
  run: async (input, context) => {
    const picture = await renderView(context, { ...input, longSide: MEASURE_EDGE, type: 'png' });
    const bitmap = await createImageBitmap(picture);
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const drawing = canvas.getContext('2d', { willReadFrequently: true });
    if (!drawing) {
      throw new Error('This browser could not read the photo.');
    }
    drawing.drawImage(bitmap, 0, 0);
    bitmap.close();
    return { data: measurePixels(drawing.getImageData(0, 0, canvas.width, canvas.height).data) };
  },
});

export const MEASURE_COMMANDS: Command[] = [measurePhoto];
