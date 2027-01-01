import { clamp } from 'lodash-es';
import type { Dimensions } from './crop';
import { isRawImage, type EditorImage } from './rawDecoder';
import type { Patch } from './spots';

/** What lies around each part of the photo, which clarity, texture and dehaze compare each pixel with. */
export interface Surroundings extends Dimensions {
  /** Four values each: brightness nearby, brightness further around, how much is haze, and nothing. */
  data: Float32Array;
  /** The brightness that haze fades to. */
  haze: number;
}

export interface SurroundingsReader {
  /** Only worked out again when these change. */
  read: (patches: Patch[]) => Surroundings;
}

interface Sample extends Dimensions {
  /** As the eye sees it, from 0 to 1, or more in RAW photos. */
  level: Float32Array;
  /** The weakest of the three colors, in linear light. Haze lifts it everywhere. */
  weakest: Float32Array;
}

/** One size for every copy of a photo, so the preview, the full detail and the download all match. */
const MAP_EDGE = 1024;
/** The wide view changes slowly, so it is worked out smaller, which is much faster. */
const WIDE_EDGE = 256;
const NEAR_RADIUS = 1.5 / MAP_EDGE;
const WIDE_RADIUS = 0.035;
const HAZE_RADIUS = 0.012;
/** Differences larger than this are edges, and are kept so no bright outline appears along them. */
const EDGE_STRENGTH = 0.003;
const HAZE_EDGE_STRENGTH = 0.002;
const MIN_HAZE = 0.35;
const GAMMA = 1 / 2.2;

/** What every value of a normal picture is in linear light. */
export const LINEAR = Float32Array.from({ length: 256 }, (_, value) => {
  const share = value / 255;
  return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
});

type SetPixel = (index: number, red: number, green: number, blue: number) => void;

const createSample = ({ width, height }: Dimensions): Sample => ({
  width,
  height,
  level: new Float32Array(width * height),
  weakest: new Float32Array(width * height),
});

const setPixel = (sample: Sample, index: number, red: number, green: number, blue: number): void => {
  sample.level[index] = (red * 0.2126 + green * 0.7152 + blue * 0.0722) ** GAMMA;
  sample.weakest[index] = Math.min(red, green, blue);
};

const fit = ({ width, height }: Dimensions, edge: number): Dimensions => {
  const scale = Math.min(1, edge / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
};

const readBitmap = (image: ImageBitmap, { width, height }: Dimensions, setPixel: SetPixel): void => {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) {
    return;
  }
  // Transparent parts are shown on white.
  context.fillStyle = '#fff';
  context.fillRect(0, 0, width, height);
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, 0, 0, width, height);
  const { data } = context.getImageData(0, 0, width, height);
  for (let index = 0; index < width * height; index += 1) {
    setPixel(index, LINEAR[data[index * 4]], LINEAR[data[index * 4 + 1]], LINEAR[data[index * 4 + 2]]);
  }
  canvas.width = 0;
};

/** Averages the pixels that each place on the map stands for. */
export const averageInto = (
  sample: Dimensions,
  source: Dimensions & { data: Uint16Array | Uint8ClampedArray | Uint8Array; channels: 3 | 4; x: number; y: number },
  photo: Dimensions,
  toLinear: (value: number) => number,
  setPixel: SetPixel,
): void => {
  const across = photo.width / sample.width;
  const down = photo.height / sample.height;
  // Half of the pixels are plenty for an average, and take a quarter of the time.
  const step = Math.min(across, down) >= 4 ? 2 : 1;
  const firstColumn = Math.max(0, Math.ceil(source.x / across - 0.5));
  const lastColumn = Math.min(sample.width - 1, Math.floor((source.x + source.width) / across - 0.5));
  const firstRow = Math.max(0, Math.ceil(source.y / down - 0.5));
  const lastRow = Math.min(sample.height - 1, Math.floor((source.y + source.height) / down - 0.5));

  for (let row = firstRow; row <= lastRow; row += 1) {
    const top = clamp(Math.floor(row * down) - source.y, 0, source.height - 1);
    const bottom = clamp(Math.floor((row + 1) * down) - source.y, top + 1, source.height);
    for (let column = firstColumn; column <= lastColumn; column += 1) {
      const left = clamp(Math.floor(column * across) - source.x, 0, source.width - 1);
      const right = clamp(Math.floor((column + 1) * across) - source.x, left + 1, source.width);
      let red = 0;
      let green = 0;
      let blue = 0;
      let count = 0;
      for (let y = top; y < bottom; y += step) {
        for (let x = left; x < right; x += step) {
          const at = (y * source.width + x) * source.channels;
          red += toLinear(source.data[at]);
          green += toLinear(source.data[at + 1]);
          blue += toLinear(source.data[at + 2]);
          count += 1;
        }
      }
      setPixel(row * sample.width + column, red / count, green / count, blue / count);
    }
  }
};

/** Goes through a smaller copy of a photo, in linear light. */
export const readPixels = (image: EditorImage, size: Dimensions, setPixel: SetPixel): void => {
  if (!isRawImage(image)) {
    readBitmap(image, size, setPixel);
    return;
  }
  const { width, height, data, gain } = image;
  averageInto(size, { data, width, height, channels: 3, x: 0, y: 0 }, image, (value) => (value / 65535) * gain, setPixel);
};

/** Averages the square around each pixel, in the same time however large the square is. */
export const blur = (values: Float32Array, { width, height }: Dimensions, radius: number): Float32Array => {
  if (radius < 1) {
    return values;
  }
  const middle = new Float32Array(values.length);
  const result = new Float32Array(values.length);
  const pass = (from: Float32Array, to: Float32Array, length: number, lines: number, step: number, lineStep: number) => {
    for (let line = 0; line < lines; line += 1) {
      const start = line * lineStep;
      let total = 0;
      let count = 0;
      for (let index = 0; index < Math.min(radius, length); index += 1) {
        total += from[start + index * step];
        count += 1;
      }
      for (let index = 0; index < length; index += 1) {
        if (index + radius < length) {
          total += from[start + (index + radius) * step];
          count += 1;
        }
        if (index - radius - 1 >= 0) {
          total -= from[start + (index - radius - 1) * step];
          count -= 1;
        }
        to[start + index * step] = total / count;
      }
    }
  };
  pass(values, middle, width, height, 1, width);
  pass(middle, result, height, width, width, 1);
  return result;
};

const findWeakest = (values: Float32Array, { width, height }: Dimensions, radius: number): Float32Array => {
  const middle = new Float32Array(values.length);
  const result = new Float32Array(values.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let least = Infinity;
      for (let near = Math.max(0, x - radius); near <= Math.min(width - 1, x + radius); near += 1) {
        least = Math.min(least, values[y * width + near]);
      }
      middle[y * width + x] = least;
    }
  }
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let least = Infinity;
      for (let near = Math.max(0, y - radius); near <= Math.min(height - 1, y + radius); near += 1) {
        least = Math.min(least, middle[near * width + x]);
      }
      result[y * width + x] = least;
    }
  }
  return result;
};

const multiply = (a: Float32Array, b: Float32Array): Float32Array => a.map((value, index) => value * b[index]);

/** Finds, for each place, the straight line that best turns the guide's brightness into the values around it. */
export const followGuide = (
  guide: Float32Array,
  values: Float32Array,
  size: Dimensions,
  radius: number,
  edgeStrength: number,
): { slope: Float32Array; base: Float32Array } => {
  const guideMean = blur(guide, size, radius);
  const valueMean = blur(values, size, radius);
  const together = blur(multiply(guide, values), size, radius);
  const squares = blur(multiply(guide, guide), size, radius);
  const slope = guideMean.map(
    (mean, index) => (together[index] - mean * valueMean[index]) / (squares[index] - mean * mean + edgeStrength),
  );
  const base = valueMean.map((mean, index) => mean - slope[index] * guideMean[index]);
  return { slope: blur(slope, size, radius), base: blur(base, size, radius) };
};

const shrink = (sample: Sample, size: Dimensions): Sample => {
  const small = createSample(size);
  for (let row = 0; row < size.height; row += 1) {
    const top = Math.floor((row * sample.height) / size.height);
    const bottom = Math.max(top + 1, Math.floor(((row + 1) * sample.height) / size.height));
    for (let column = 0; column < size.width; column += 1) {
      const left = Math.floor((column * sample.width) / size.width);
      const right = Math.max(left + 1, Math.floor(((column + 1) * sample.width) / size.width));
      let level = 0;
      let weakest = 0;
      for (let y = top; y < bottom; y += 1) {
        for (let x = left; x < right; x += 1) {
          level += sample.level[y * sample.width + x];
          weakest += sample.weakest[y * sample.width + x];
        }
      }
      const count = (bottom - top) * (right - left);
      small.level[row * size.width + column] = level / count;
      small.weakest[row * size.width + column] = weakest / count;
    }
  }
  return small;
};

const build = (sample: Sample): Surroundings => {
  const { width, height, level } = sample;
  const longEdge = Math.max(width, height);
  const nearRadius = Math.round(NEAR_RADIUS * longEdge);
  const near = blur(blur(level, sample, nearRadius), sample, nearRadius);

  const small = shrink(sample, fit(sample, WIDE_EDGE));
  const smallEdge = Math.max(small.width, small.height);
  const brightest = small.level.slice().sort()[Math.floor(small.level.length * 0.995)];
  const haze = clamp(brightest ** (1 / GAMMA), MIN_HAZE, 1);
  const veil = findWeakest(small.weakest, small, Math.max(1, Math.round(HAZE_RADIUS * smallEdge))).map((value) =>
    Math.min(1, value / haze),
  );
  const wideRadius = Math.max(1, Math.round(WIDE_RADIUS * smallEdge));
  const wide = followGuide(small.level, small.level, small, wideRadius, EDGE_STRENGTH);
  const hazy = followGuide(small.level, veil, small, wideRadius, HAZE_EDGE_STRENGTH);

  const data = new Float32Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const down = clamp(((y + 0.5) / height) * small.height - 0.5, 0, small.height - 1);
    const above = Math.floor(down);
    const below = Math.min(small.height - 1, above + 1);
    const lower = down - above;
    for (let x = 0; x < width; x += 1) {
      const across = clamp(((x + 0.5) / width) * small.width - 0.5, 0, small.width - 1);
      const left = Math.floor(across);
      const right = Math.min(small.width - 1, left + 1);
      const further = across - left;
      const a = above * small.width + left;
      const b = above * small.width + right;
      const c = below * small.width + left;
      const d = below * small.width + right;
      const weightA = (1 - lower) * (1 - further);
      const weightB = (1 - lower) * further;
      const weightC = lower * (1 - further);
      const weightD = lower * further;
      const read = (values: Float32Array): number =>
        values[a] * weightA + values[b] * weightB + values[c] * weightC + values[d] * weightD;
      const index = y * width + x;
      const brightness = near[index];
      data[index * 4] = brightness;
      data[index * 4 + 1] = read(wide.slope) * brightness + read(wide.base);
      data[index * 4 + 2] = clamp(read(hazy.slope) * brightness + read(hazy.base), 0, 1);
    }
  }
  return { width, height, data, haze };
};

/** Costs nothing until it is read, because most photos never use it. */
export const createSurroundings = (image: EditorImage): SurroundingsReader => {
  let whole: Sample | null = null;
  let result: { patches: Patch[]; surroundings: Surroundings } | null = null;

  const readWhole = (): Sample => {
    const sample = createSample(fit(image, MAP_EDGE));
    readPixels(image, sample, (...pixel) => setPixel(sample, ...pixel));
    return sample;
  };

  return {
    read: (patches) => {
      const isSame = result && (result.patches === patches || (result.patches.length === 0 && patches.length === 0));
      if (result && isSame) {
        return result.surroundings;
      }
      whole ??= readWhole();
      let sample = whole;
      // Without these, something that was removed would still leave its shape behind.
      if (patches.length > 0) {
        sample = { ...whole, level: whole.level.slice(), weakest: whole.weakest.slice() };
        patches.forEach(({ x, y, width, height, healed }) => {
          averageInto(
            sample,
            { data: healed, width, height, channels: isRawImage(image) ? 3 : 4, x, y },
            image,
            isRawImage(image) ? (value) => (value / 65535) * image.gain : (value) => LINEAR[value],
            (...pixel) => setPixel(sample, ...pixel),
          );
        });
      }
      result = { patches, surroundings: build(sample) };
      return result.surroundings;
    },
  };
};
