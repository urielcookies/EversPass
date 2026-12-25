import { clamp, mean, sum } from 'lodash-es';
import { applyCropTransform, getOutputSize, type Dimensions } from './crop';
import type { Adjustments, Crop } from './types';

/** Small enough that noise averages out and many photos go quickly. */
const SAMPLE_EDGE = 256;
const GAMMA = 2.2;
/** Where the middle tones of an evenly lit photo sit, from 0 to 1. */
const MIDDLE = 0.46;
/** Only part of the way there, so a dark or bright photo keeps its mood. */
const BRIGHTEN_SHARE = 0.6;
const DARKEN_SHARE = 0.35;
const MAX_BRIGHTEN = 1.6;
const MAX_DARKEN = -0.8;
/** Snow, sand and white walls are meant to be bright, so darkening stops once their brightest parts get here. */
const DARKEN_FLOOR = 0.93;
const WHITE_TARGET = 0.97;
const BLACK_TARGET = 0.02;
/** More color than this is taken as the color of the thing itself, or of a sunset, and not of the light. */
const MAX_GRAY_CHROMA = 0.16;
const MIN_GRAY_SHARE = 0.08;
const COLOR_SHARE = 0.4;
const MAX_COLOR_CHANGE = 10;
/** Below this a photo is black and white. */
const MIN_CHROMA = 0.02;
/** Changes smaller than this can't be seen. */
const MIN_CHANGE = 3;

type AutoAdjustments = Pick<
  Adjustments,
  'exposure' | 'contrast' | 'highlights' | 'shadows' | 'whites' | 'blacks' | 'temperature' | 'tint' | 'vibrance'
>;

interface Sample {
  /** Linear red, green and blue. */
  red: number;
  green: number;
  blue: number;
  /** Brightness as the eye sees it, from 0 to 1. */
  level: number;
  /** The strongest of the three colors on the same scale, which is the first to be lost to white. */
  peak: number;
  chroma: number;
}

const toLinear = (value: number): number =>
  value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;

const LINEAR = Float32Array.from({ length: 256 }, (_, value) => toLinear(value / 255));

const fade = (from: number, to: number, value: number): number => {
  const share = clamp((value - from) / (to - from), 0, 1);
  return share * share * (3 - 2 * share);
};

const readSamples = async (picture: Blob, crop: Crop): Promise<Sample[]> => {
  const image = await createImageBitmap(picture);
  const canvas = document.createElement('canvas');
  try {
    const scale = Math.min(1, SAMPLE_EDGE / Math.max(image.width, image.height));
    const photo: Dimensions = {
      width: Math.max(1, Math.round(image.width * scale)),
      height: Math.max(1, Math.round(image.height * scale)),
    };
    const { width, height } = getOutputSize(crop, photo);
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) {
      throw new Error('This photo could not be read.');
    }
    applyCropTransform(context, crop, photo);
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, 0, 0, photo.width, photo.height);
    const { data } = context.getImageData(0, 0, width, height);
    const samples: Sample[] = [];
    for (let index = 0; index < data.length; index += 4) {
      // Tilted crops can leave part of an edge pixel empty.
      if (data[index + 3] < 255) {
        continue;
      }
      const [r, g, b] = [data[index], data[index + 1], data[index + 2]];
      const [red, green, blue] = [LINEAR[r], LINEAR[g], LINEAR[b]];
      samples.push({
        red,
        green,
        blue,
        level: (red * 0.2126 + green * 0.7152 + blue * 0.0722) ** (1 / GAMMA),
        peak: Math.max(red, green, blue) ** (1 / GAMMA),
        chroma: (Math.max(r, g, b) - Math.min(r, g, b)) / 255,
      });
    }
    return samples;
  } finally {
    image.close();
    // iOS keeps canvas memory until the canvas is shrunk.
    canvas.width = 1;
    canvas.height = 1;
  }
};

/** Looks at what should be gray, because its color can only come from the light. */
const balanceColor = (samples: Sample[]): Pick<AutoAdjustments, 'temperature' | 'tint'> => {
  const grays = samples.filter(({ level, chroma }) => level > 0.15 && level < 0.95 && chroma < MAX_GRAY_CHROMA);
  if (grays.length < samples.length * MIN_GRAY_SHARE) {
    return { temperature: 0, tint: 0 };
  }
  const average = (pick: (sample: Sample) => number) => Math.log2(Math.max(mean(grays.map(pick)), 1e-4));
  const red = average((sample) => sample.red);
  const green = average((sample) => sample.green);
  const blue = average((sample) => sample.blue);
  // Undoes what the two sliders do in the shader.
  const limit = (value: number) => clamp(value * 100 * COLOR_SHARE, -MAX_COLOR_CHANGE, MAX_COLOR_CHANGE);
  return { temperature: limit((blue - red) / 0.8), tint: limit((green - (red + blue) / 2) / 0.3) };
};

const balanceLight = (
  samples: Sample[],
): Pick<AutoAdjustments, 'exposure' | 'contrast' | 'highlights' | 'shadows' | 'whites' | 'blacks'> => {
  const levels = Float32Array.from(samples, ({ level }) => level).sort();
  const peaks = Float32Array.from(samples, ({ peak }) => peak).sort();
  const read = (sorted: Float32Array, share: number): number => sorted[Math.round(share * (sorted.length - 1))];
  const at = (share: number): number => read(levels, share);
  const shareOf = (isCounted: (level: number) => boolean): number =>
    levels.reduce((count, level) => count + (isCounted(level) ? 1 : 0), 0) / levels.length;

  const middle = Math.max(mean([at(0.25), at(0.5), at(0.75)]), 0.01);
  const missing = GAMMA * Math.log2(MIDDLE / middle);
  const stopsTo = (target: number, level: number): number => GAMMA * Math.log2(target / Math.max(level, 0.01));
  const brightest = read(peaks, 0.99);
  // Night photos are meant to be dark, and lifting them mostly shows noise. A photo with nothing
  // bright in it, not even a lamp, is more likely to have been taken too dark.
  const daylight = Math.max(fade(0.04, 0.3, middle), 0.8 * (1 - fade(0.4, 0.65, brightest)));
  // The brightest parts, such as a sky or a lamp, limit how far the rest can go.
  const room = Math.max(stopsTo(1, read(peaks, 0.97)), 0) + 0.2;
  const wanted = Math.max(missing * BRIGHTEN_SHARE, stopsTo(DARKEN_FLOOR, brightest) * BRIGHTEN_SHARE);
  const exposure =
    wanted > 0
      ? Math.min(wanted * daylight, room, MAX_BRIGHTEN)
      : Math.min(Math.max(missing * DARKEN_SHARE, stopsTo(DARKEN_FLOOR, at(0.97)), MAX_DARKEN), 0);

  const gain = 2 ** (exposure / GAMMA);
  const shadows = clamp(shareOf((level) => level * gain < 0.25) * 70, 0, 40) * daylight;
  const highlights = -clamp(shareOf((level) => level * gain > 0.82) * 130, 0, 50);

  // The same steps the shader takes, to know where the brightest and darkest parts end up.
  const adjust = (level: number): number => {
    const lit = clamp(level * gain, 0, 1);
    const lifted = clamp(lit + (shadows / 100) * 0.948 * lit * (1 - lit) ** 3, 0, 1);
    return lifted + (highlights / 100) * 0.948 * lifted ** 3 * (1 - lifted);
  };
  const whites = clamp((WHITE_TARGET / Math.max(adjust(at(0.995)), 0.01) - 1) / 0.2, 0, 0.6) * 100 * daylight;
  const lowest = adjust(at(0.005)) * (1 + (whites / 100) * 0.2);
  const blacks = -clamp((lowest - BLACK_TARGET) / (1 - BLACK_TARGET) / 0.12, 0, 0.75) * 80;
  const spread = adjust(at(0.9)) - adjust(at(0.1));
  const contrast = clamp((0.5 - spread) * 50, 0, 15) * daylight;
  return { exposure, contrast, highlights, shadows, whites, blacks };
};

const tidy = (value: number): number => (Math.abs(value) < MIN_CHANGE ? 0 : Math.round(value));

/** Works out the light and color for one photo. Expects a picture of it without any edits. */
export const getAutoAdjustments = async (picture: Blob, crop: Crop): Promise<AutoAdjustments> => {
  const samples = await readSamples(picture, crop);
  if (samples.length === 0) {
    throw new Error('This photo could not be read.');
  }
  const chroma = sum(samples.map((sample) => sample.chroma)) / samples.length;
  const hasColor = chroma > MIN_CHROMA;
  const { exposure, ...light } = balanceLight(samples);
  const { temperature, tint } = hasColor ? balanceColor(samples) : { temperature: 0, tint: 0 };
  return {
    exposure: Math.abs(exposure) < 0.08 ? 0 : Math.round(exposure * 20) / 20,
    contrast: tidy(light.contrast),
    highlights: tidy(light.highlights),
    shadows: tidy(light.shadows),
    whites: tidy(light.whites),
    blacks: tidy(light.blacks),
    temperature: tidy(temperature),
    tint: tidy(tint),
    vibrance: hasColor ? tidy(clamp((0.32 - chroma) * 70, 0, 18)) : 0,
  };
};
