import { clamp } from 'lodash-es';
import type { Dimensions, Point } from './crop';
import type { Warp } from './perspective';
import type { Edits, Mask } from './types';

/** What a photo's own data says about how it was taken. */
export interface LensInfo {
  make: string;
  model: string;
  lens: string;
  focal: number;
  aperture: number;
  /** What the focal length would be on a full-frame camera; 0 when unknown. */
  fullFrameFocal: number;
  /** Corrections the camera stored in the photo. */
  stored: LensCurves | null;
}

/**
 * Both take a distance from the middle, from 0 to 1 in the corners. `bend` returns how much further out
 * (above 1) or in (below 1) the photo has what belongs there. `light` returns how much to brighten.
 */
interface LensCurves {
  bend: ((radius: number) => number) | null;
  light: ((radius: number) => number) | null;
}

/** Ready to use on a photo of one shape. */
export interface LensFix {
  name: string;
  /** Lensfun has to be credited where its data is used. */
  isFromLensfun: boolean;
  /** Read by the squared distance from the middle, so no square root is needed for each pixel. */
  bend: Float32Array | null;
  light: Float32Array | null;
}

type Coefficients = number[];
type LensfunLens = [
  maker: string,
  model: string,
  mounts: string[],
  crop: number,
  aspect: number,
  distortion: Coefficients[],
  vignetting: Coefficients[],
];

interface LensfunData {
  mounts: Record<string, string[]>;
  cameras: Record<string, [crop: number, mount: string]>;
  lenses: LensfunLens[];
}

const DATA_URL = '/lens-data/lensfun.json';
// Opening a photo waits for this, so a bad connection only holds it up for a moment.
const LOAD_TIMEOUT_MS = 8000;
// Enough for the details about the photo, which come first in a JPEG.
const JPEG_HEAD_BYTES = 256 * 1024;
const FULL_FRAME_DIAGONAL = Math.hypot(36, 24);
const TABLE_SIZE = 4096;
/** Zooming out a little reads from just past the corners. */
const TABLE_MAX = 1.5;
const MIN_ZOOM = 0.85;
const MAX_ZOOM = 1.4;
const ZOOM_STEPS = 24;
const EDGE_SAMPLES = 64;
const MAX_LIGHT = 6;
/** Changes smaller than this can't be seen. */
const MIN_CHANGE = 0.0005;

const TAGS = {
  make: 0x010f,
  model: 0x0110,
  innerFolders: 0x014a,
  exifFolder: 0x8769,
  aperture: 0x829d,
  focal: 0x920a,
  fullFrameFocal: 0xa405,
  lens: 0xa434,
  sonyLightSwitch: 0x7031,
  sonyLight: 0x7032,
  sonyBend: 0x7037,
  dngSteps: 0xc74e,
} as const;
const KNOWN_TAGS: ReadonlySet<number> = new Set(Object.values(TAGS));
const TYPE_SIZES: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 13: 4 };
/** With the camera's own correction on, Sony may already have brightened the corners of the RAW data. */
const SONY_LIGHT_OFF = 256;
const DNG_BEND_STEP = 1;
const DNG_LIGHT_STEP = 3;

interface Tag {
  type: number;
  count: number;
  offset: number;
}

const readFolders = (view: DataView, start: number, isLittle: boolean): Map<number, Tag> => {
  const found = new Map<number, Tag>();
  const visited = new Set<number>();
  const waiting = [view.getUint32(start + 4, isLittle)];

  while (waiting.length > 0 && visited.size < 24) {
    const folder = waiting.shift();
    if (!folder || visited.has(folder) || start + folder + 2 > view.byteLength) {
      continue;
    }
    visited.add(folder);
    const count = view.getUint16(start + folder, isLittle);
    for (let index = 0; index < count; index += 1) {
      const entry = start + folder + 2 + index * 12;
      if (entry + 12 > view.byteLength) {
        break;
      }
      const id = view.getUint16(entry, isLittle);
      if (!KNOWN_TAGS.has(id)) {
        continue;
      }
      const type = view.getUint16(entry + 2, isLittle);
      const length = view.getUint32(entry + 4, isLittle);
      const bytes = (TYPE_SIZES[type] ?? 1) * length;
      const offset = bytes <= 4 ? entry + 8 : start + view.getUint32(entry + 8, isLittle);
      if (offset + bytes > view.byteLength) {
        continue;
      }
      if (id === TAGS.innerFolders || id === TAGS.exifFolder) {
        for (let item = 0; item < Math.min(length, 8); item += 1) {
          waiting.push(view.getUint32(offset + item * 4, isLittle));
        }
      } else if (!found.has(id)) {
        found.set(id, { type, count: length, offset });
      }
    }
    const next = start + folder + 2 + count * 12;
    if (next + 4 <= view.byteLength) {
      waiting.push(view.getUint32(next, isLittle));
    }
  }
  return found;
};

const interpolate = (values: number[], position: number): number => {
  const index = clamp(Math.floor(position), 0, values.length - 2);
  const share = clamp(position - index, 0, 1);
  return values[index] + (values[index + 1] - values[index]) * share;
};

/** DNG files list what to do to the photo as numbered steps. */
const readDngSteps = (view: DataView, { offset, count }: Tag): LensCurves => {
  const curves: LensCurves = { bend: null, light: null };
  const end = offset + count;
  const steps = view.getUint32(offset);
  let position = offset + 4;
  for (let step = 0; step < steps && position + 16 <= end; step += 1) {
    const id = view.getUint32(position);
    const size = view.getUint32(position + 12);
    const start = position + 16;
    position = start + size;
    if (position > end) {
      break;
    }
    if (id === DNG_BEND_STEP) {
      const planes = view.getUint32(start);
      // Red and blue can have their own; green stands for all.
      const first = start + 4 + (planes === 3 ? 48 : 0);
      const [k0, k1, k2, k3] = [0, 8, 16, 24].map((byte) => view.getFloat64(first + byte));
      curves.bend = (radius) => {
        const square = radius * radius;
        return k0 + square * (k1 + square * (k2 + square * k3));
      };
    } else if (id === DNG_LIGHT_STEP) {
      const [k0, k1, k2, k3, k4] = [0, 8, 16, 24, 32].map((byte) => view.getFloat64(start + byte));
      curves.light = (radius) => {
        const square = radius * radius;
        return 1 + square * (k0 + square * (k1 + square * (k2 + square * (k3 + square * k4))));
      };
    }
  }
  return curves;
};

const readInfo = (view: DataView, start: number): LensInfo | null => {
  const order = view.getUint16(start);
  if (order !== 0x4949 && order !== 0x4d4d) {
    return null;
  }
  const isLittle = order === 0x4949;
  const tags = readFolders(view, start, isLittle);

  const readText = (id: number): string => {
    const tag = tags.get(id);
    if (!tag) {
      return '';
    }
    const bytes = new Uint8Array(view.buffer, view.byteOffset + tag.offset, tag.count);
    return new TextDecoder().decode(bytes).split('\0')[0].trim();
  };
  const readNumber = (id: number): number => {
    const tag = tags.get(id);
    if (!tag) {
      return 0;
    }
    if (tag.type === 5) {
      const divisor = view.getUint32(tag.offset + 4, isLittle);
      return divisor ? view.getUint32(tag.offset, isLittle) / divisor : 0;
    }
    return tag.type === 4 ? view.getUint32(tag.offset, isLittle) : view.getUint16(tag.offset, isLittle);
  };
  /** Sony stores how many numbers follow, then a value for each distance from the middle to the corner. */
  const readSonyTable = (id: number): number[] | null => {
    const tag = tags.get(id);
    if (!tag || (tag.type !== 8 && tag.type !== 3) || tag.count < 3) {
      return null;
    }
    const length = view.getInt16(tag.offset, isLittle);
    if (length < 2 || length > tag.count - 1) {
      return null;
    }
    const values = Array.from({ length }, (_, index) => view.getInt16(tag.offset + 2 + index * 2, isLittle));
    return values.some((value) => value !== 0) ? values : null;
  };

  const dngSteps = tags.get(TAGS.dngSteps);
  const stored: LensCurves = dngSteps ? readDngSteps(view, dngSteps) : { bend: null, light: null };
  const sonyBend = readSonyTable(TAGS.sonyBend);
  if (sonyBend) {
    stored.bend = (radius) => 1 + interpolate(sonyBend, radius * (sonyBend.length - 1)) / 2 ** 14;
  }
  const sonyLight = readNumber(TAGS.sonyLightSwitch) === SONY_LIGHT_OFF ? readSonyTable(TAGS.sonyLight) : null;
  if (sonyLight) {
    stored.light = (radius) =>
      2 ** (2 ** (interpolate(sonyLight, radius * (sonyLight.length - 1)) / 2 ** 13 - 1) - 0.5);
  }

  return {
    make: readText(TAGS.make),
    model: readText(TAGS.model),
    lens: readText(TAGS.lens),
    focal: readNumber(TAGS.focal),
    aperture: readNumber(TAGS.aperture),
    fullFrameFocal: readNumber(TAGS.fullFrameFocal),
    stored: stored.bend || stored.light ? stored : null,
  };
};

const findJpegInfo = (view: DataView): number | null => {
  let position = 2;
  while (position + 10 < view.byteLength && view.getUint8(position) === 0xff) {
    // "Exif" followed by two empty bytes.
    if (view.getUint8(position + 1) === 0xe1 && view.getUint32(position + 4) === 0x45786966) {
      return position + 10;
    }
    position += 2 + view.getUint16(position + 2);
  }
  return null;
};

/** Never throws: a photo without readable details just has no lens fix. */
export const readLensInfo = (bytes: ArrayBuffer): LensInfo | null => {
  try {
    const view = new DataView(bytes);
    const start = view.getUint16(0) === 0xffd8 ? findJpegInfo(view) : 0;
    return start === null ? null : readInfo(view, start);
  } catch {
    return null;
  }
};

export const readJpegLensInfo = async (file: Blob): Promise<LensInfo | null> =>
  readLensInfo(await file.slice(0, JPEG_HEAD_BYTES).arrayBuffer());

let lensfunData: Promise<LensfunData> | null = null;

const loadLensfun = (): Promise<LensfunData> => {
  lensfunData ??= fetch(DATA_URL, { signal: AbortSignal.timeout(LOAD_TIMEOUT_MS) }).then((response) => {
    if (!response.ok) {
      throw new Error('The lens data could not be loaded.');
    }
    return response.json() as Promise<LensfunData>;
  });
  // A failed download is tried again with the next photo.
  lensfunData.catch(() => {
    lensfunData = null;
  });
  return lensfunData;
};

/** "FE 24-70mm F2.8 GM" and "Sony FE 24-70mm f/2.8 GM" have the same words. */
const getWords = (name: string, maker: string): string[] =>
  name
    .toLowerCase()
    .replace(/f\/?\s?(?=\d)/g, ' f')
    .replace(/(\d)\s*mm/g, '$1mm ')
    .replace(/( f[\d.]+(?:-[\d.]+)?)(?=[a-z])/g, '$1 ')
    .split(/[^a-z0-9.\-*+]+/)
    .filter((word) => word && !maker.toLowerCase().split(' ').includes(word));

const findCamera = (data: LensfunData, make: string, model: string): [crop: number, mount: string] | null => {
  const maker = make.toLowerCase().split(' ')[0];
  const simplify = (name: string) => getWords(name, maker).join(' ');
  const exact = data.cameras[`${make}|${model}`.toLowerCase()];
  if (exact || !maker) {
    return exact ?? null;
  }
  const wanted = simplify(model);
  const key = Object.keys(data.cameras).find((item) => {
    const [itemMaker, itemModel] = item.split('|');
    return itemMaker.split(' ')[0] === maker && simplify(itemModel) === wanted;
  });
  return key ? data.cameras[key] : null;
};

const findLens = (data: LensfunData, info: LensInfo, crop: number, mount: string | null): LensfunLens | null => {
  const mounts = mount ? [mount, ...(data.mounts[mount] ?? [])] : null;
  // Measured on a smaller sensor, the data stops before this photo's corners.
  const usable = data.lenses.filter(
    ([, , lensMounts, lensCrop]) =>
      lensCrop <= crop * 1.05 && (!mounts || lensMounts.some((item) => mounts.includes(item))),
  );
  const closest = (lenses: LensfunLens[]): LensfunLens | null =>
    lenses.reduce<LensfunLens | null>(
      (best, lens) => (!best || Math.abs(lens[3] - crop) < Math.abs(best[3] - crop) ? lens : best),
      null,
    );

  if (info.lens) {
    const matches = usable.filter(([maker, model]) => {
      const words = getWords(info.lens, maker);
      const modelWords = getWords(model, maker);
      return words.length === modelWords.length && words.every((word) => modelWords.includes(word));
    });
    if (matches.length > 0) {
      return closest(matches);
    }
  }
  // Lensfun gives cameras with a lens that doesn't come off a mount of their own, written in lower case.
  const isFixedLens = mount !== null && /^[a-z]/.test(mount);
  const own = isFixedLens ? usable.filter(([, , lensMounts]) => lensMounts.includes(mount)) : [];
  return own.length === 1 ? own[0] : null;
};

/** The two measurements around a value, and how far it is from the first to the second. */
const getAround = (values: number[], value: number): [low: number, high: number, share: number] => {
  const sorted = [...new Set(values)].sort((a, b) => a - b);
  const high = sorted.find((item) => item >= value) ?? sorted[sorted.length - 1];
  const low = sorted.filter((item) => item <= value).at(-1) ?? sorted[0];
  return [low, high, high > low ? (value - low) / (high - low) : 0];
};

const blend = (from: Coefficients, to: Coefficients, share: number): Coefficients =>
  from.map((value, index) => value + (to[index] - value) * share);

const getDistortion = (rows: Coefficients[], focal: number): Coefficients | null => {
  if (rows.length === 0) {
    return null;
  }
  const [low, high, share] = getAround(rows.map(([rowFocal]) => rowFocal), focal);
  const at = (wanted: number) => (rows.find(([rowFocal]) => rowFocal === wanted) ?? rows[0]).slice(1);
  return blend(at(low), at(high), share);
};

const getVignetting = (rows: Coefficients[], focal: number, aperture: number): Coefficients | null => {
  if (rows.length === 0 || aperture <= 0) {
    return null;
  }
  const atFocal = (wanted: number): Coefficients => {
    const group = rows.filter(([rowFocal]) => rowFocal === wanted);
    const [low, high, share] = getAround(group.map(([, stop]) => Math.log2(stop)), Math.log2(aperture));
    const at = (stop: number) => (group.find((row) => Math.log2(row[1]) === stop) ?? group[0]).slice(2);
    return blend(at(low), at(high), share);
  };
  const [low, high, share] = getAround(rows.map(([rowFocal]) => rowFocal), focal);
  return blend(atFocal(low), atFocal(high), share);
};

const findLensfunCurves = async (info: LensInfo): Promise<{ name: string; curves: LensCurves } | null> => {
  if (info.focal <= 0 || !info.model) {
    return null;
  }
  const data = await loadLensfun();
  const camera = findCamera(data, info.make, info.model);
  const crop = camera?.[0] ?? (info.fullFrameFocal > 0 ? info.fullFrameFocal / info.focal : 0);
  if (crop <= 0) {
    return null;
  }
  const lens = findLens(data, info, crop, camera?.[1] ?? null);
  if (!lens) {
    return null;
  }

  const [, model, , lensCrop, aspect, distortionRows, vignettingRows] = lens;
  const distortion = getDistortion(distortionRows, info.focal);
  const vignetting = getVignetting(vignettingRows, info.focal, info.aperture);
  // Lensfun measures light from the middle to the corner, but bending only to the middle of the long side.
  const toCorner = lensCrop / crop;
  const toSide = toCorner * Math.hypot(aspect, 1);
  return {
    name: info.lens || model,
    curves: {
      bend: distortion && ((radius) => distortion.reduceRight((sum, value) => sum * radius * toSide + value, 0)),
      light:
        vignetting &&
        ((radius) => {
          const square = (radius * toCorner) ** 2;
          const [k1, k2, k3] = vignetting;
          return 1 / Math.max(1 + square * (k1 + square * (k2 + square * k3)), 1 / MAX_LIGHT);
        }),
    },
  };
};

/** The smallest zoom that leaves no empty edges after bending. */
const getZoom = (bend: (radius: number) => number, { width, height }: Dimensions): number => {
  const diagonal = Math.hypot(width, height);
  const halfWidth = width / diagonal;
  const halfHeight = height / diagonal;
  const edge = Array.from({ length: EDGE_SAMPLES + 1 }, (_, index) => index / EDGE_SAMPLES).flatMap((share) => [
    [halfWidth, halfHeight * share],
    [halfWidth * share, halfHeight],
  ]);
  const isFilled = (zoom: number): boolean =>
    edge.every(([x, y]) => {
      const factor = bend(Math.hypot(x, y) / zoom) / zoom;
      return x * factor <= halfWidth + 1e-6 && y * factor <= halfHeight + 1e-6;
    });

  let low = MIN_ZOOM;
  let high = MAX_ZOOM;
  for (let step = 0; step < ZOOM_STEPS; step += 1) {
    const middle = (low + high) / 2;
    if (isFilled(middle)) {
      high = middle;
    } else {
      low = middle;
    }
  }
  return high;
};

const bakeTable = (curve: (radius: number) => number): Float32Array =>
  Float32Array.from({ length: TABLE_SIZE + 1 }, (_, index) => curve(Math.sqrt((index / TABLE_SIZE) * TABLE_MAX)));

const readTable = (table: Float32Array, square: number): number => {
  const position = Math.min((square / TABLE_MAX) * TABLE_SIZE, TABLE_SIZE - 0.001);
  const index = position | 0;
  return table[index] + (table[index + 1] - table[index]) * (position - index);
};

const hasChange = (table: Float32Array): boolean => table.some((value) => Math.abs(value - 1) > MIN_CHANGE);

/** Finds how to fix this photo's lens: from the camera's own numbers if it stored any, or from Lensfun. */
export const findLensFix = async (info: LensInfo | null, photo: Dimensions): Promise<LensFix | null> => {
  if (!info) {
    return null;
  }
  // A download that fails must not keep a photo from opening.
  const found = info.stored
    ? { name: info.lens || 'Your camera', curves: info.stored }
    : await findLensfunCurves(info).catch(() => null);
  if (!found) {
    return null;
  }

  const { bend, light } = found.curves;
  const zoom = bend ? getZoom(bend, photo) : 1;
  const bendTable = bend && bakeTable((radius) => bend(radius / zoom) / zoom);
  const getSource = (radius: number) => (bend ? (radius * bend(radius / zoom)) / zoom : radius);
  const lightTable = light && bakeTable((radius) => clamp(light(Math.min(getSource(radius), 1)), 0.2, MAX_LIGHT));
  const fix: LensFix = {
    name: found.name,
    isFromLensfun: info.stored === null,
    bend: bendTable && hasChange(bendTable) ? bendTable : null,
    light: lightTable && hasChange(lightTable) ? lightTable : null,
  };
  return fix.bend || fix.light ? fix : null;
};

/** Where the fixed photo's points come from on the photo as it was taken, and how much brighter they get. */
export const createLensReader = (fix: LensFix, { width, height }: Dimensions) => {
  const { bend, light } = fix;
  const centerX = (width - 1) / 2;
  const centerY = (height - 1) / 2;
  const unit = 4 / (width * width + height * height);
  const getSquare = (x: number, y: number): number => ((x - centerX) ** 2 + (y - centerY) ** 2) * unit;
  return {
    centerX,
    centerY,
    getBend: (x: number, y: number): number => (bend ? readTable(bend, getSquare(x, y)) : 1),
    getLight: (x: number, y: number): number => (light ? readTable(light, getSquare(x, y)) : 1),
  };
};

const getMaxLight = ({ light }: Pick<LensFix, 'light'>): number => (light ? Math.max(1, readTable(light, 1)) : 1);

interface Pixels<T extends Uint16Array | Uint8ClampedArray> extends Dimensions {
  data: T;
  channels: 3 | 4;
}

/**
 * Returns the fixed pixels. RAW values are divided by `scale` afterwards, so that brighter corners still fit.
 * Reads four by four pixels for each one, which keeps fine detail that a simple average would soften.
 */
export const fixPixels = <T extends Uint16Array | Uint8ClampedArray>(
  { data, width, height, channels }: Pixels<T>,
  fix: Pick<LensFix, 'bend' | 'light'>,
  /** Also straightens the photo in the same pass, so it is only resampled once. */
  warp: Warp | null = null,
): { data: T; scale: number } => {
  const output = new (data.constructor as new (length: number) => T)(data.length);
  const centerX = (width - 1) / 2;
  const centerY = (height - 1) / 2;
  const isRaw = data instanceof Uint16Array;
  const top = isRaw ? 65535 : 255;
  // Values of a normal picture are gamma-encoded, so its light has to be changed by a smaller amount.
  const scale = isRaw ? getMaxLight(fix) : 1;
  // Whole numbers are cut off when stored, so half is added first. Normal pictures round by themselves.
  const rounding = isRaw ? 0.5 : 0;
  const across = new Float64Array(4);
  const down = new Float64Array(4);

  const setWeights = (weights: Float64Array, t: number): void => {
    weights[0] = t * (-0.5 + t * (1 - 0.5 * t));
    weights[1] = 1 + t * t * (-2.5 + 1.5 * t);
    weights[2] = t * (0.5 + t * (2 - 1.5 * t));
    weights[3] = t * t * (-0.5 + 0.5 * t);
  };

  const { bend } = fix;
  const amounts = Float32Array.from(fix.light ?? new Float32Array(TABLE_SIZE + 1).fill(1), (light) =>
    isRaw ? light / scale : light ** (1 / 2.2),
  );
  const toPosition = ((4 / (width * width + height * height)) * TABLE_SIZE) / TABLE_MAX;

  // Written out in full, because this runs for every pixel of the photo.
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let fromX = x - centerX;
      let fromY = y - centerY;
      if (warp) {
        const across = fromX / centerX;
        const along = fromY / centerY;
        const depth = warp[6] * across + warp[7] * along + warp[8];
        fromX = ((warp[0] * across + warp[1] * along + warp[2]) / depth) * centerX;
        fromY = ((warp[3] * across + warp[4] * along + warp[5]) / depth) * centerY;
      }
      const position = (fromX * fromX + fromY * fromY) * toPosition;
      const index = position | 0;
      const share = position - index;
      const amount = amounts[index] + (amounts[index + 1] - amounts[index]) * share;
      const target = (y * width + x) * channels;
      if (!bend && !warp) {
        for (let channel = 0; channel < channels; channel += 1) {
          const value = channel === 3 ? data[target + 3] : data[target + channel] * amount;
          output[target + channel] = value >= top ? top : value + rounding;
        }
        continue;
      }

      const factor = bend ? bend[index] + (bend[index + 1] - bend[index]) * share : 1;
      const sourceX = Math.min(width - 1, Math.max(0, centerX + fromX * factor));
      const sourceY = Math.min(height - 1, Math.max(0, centerY + fromY * factor));
      const left = sourceX | 0;
      const above = sourceY | 0;
      setWeights(across, sourceX - left);
      setWeights(down, sourceY - above);
      const a0 = across[0];
      const a1 = across[1];
      const a2 = across[2];
      const a3 = across[3];
      const c0 = Math.max(0, left - 1) * channels;
      const c1 = left * channels;
      const c2 = Math.min(width - 1, left + 1) * channels;
      const c3 = Math.min(width - 1, left + 2) * channels;
      let red = 0;
      let green = 0;
      let blue = 0;
      let alpha = 0;
      for (let row = 0; row < 4; row += 1) {
        const weight = down[row];
        const start = Math.min(height - 1, Math.max(0, above + row - 1)) * width * channels;
        const p0 = start + c0;
        const p1 = start + c1;
        const p2 = start + c2;
        const p3 = start + c3;
        red += weight * (data[p0] * a0 + data[p1] * a1 + data[p2] * a2 + data[p3] * a3);
        green += weight * (data[p0 + 1] * a0 + data[p1 + 1] * a1 + data[p2 + 1] * a2 + data[p3 + 1] * a3);
        blue += weight * (data[p0 + 2] * a0 + data[p1 + 2] * a1 + data[p2 + 2] * a2 + data[p3 + 2] * a3);
        if (channels === 4) {
          alpha += weight * (data[p0 + 3] * a0 + data[p1 + 3] * a1 + data[p2 + 3] * a2 + data[p3 + 3] * a3);
        }
      }
      output[target] = Math.min(top, Math.max(0, red * amount) + rounding);
      output[target + 1] = Math.min(top, Math.max(0, green * amount) + rounding);
      output[target + 2] = Math.min(top, Math.max(0, blue * amount) + rounding);
      if (channels === 4) {
        output[target + 3] = alpha;
      }
    }
  }
  return { data: output, scale };
};

/** Moves everything that was placed on the photo by hand. */
export const movePoints = (
  { masks, spots }: Pick<Edits, 'masks' | 'spots'>,
  getMoved: (point: Point) => Point,
): Pick<Edits, 'masks' | 'spots'> => {
  const move = (point: Point): Point => {
    const { x, y } = getMoved(point);
    return { x: Number(x.toFixed(5)), y: Number(y.toFixed(5)) };
  };
  const moveMask = (mask: Mask): Mask => {
    switch (mask.kind) {
      case 'brush':
      case 'object':
        return {
          ...mask,
          strokes: mask.strokes.map((stroke) => ({
            ...stroke,
            points: stroke.points.map(move),
            ...(stroke.rings && { rings: stroke.rings.map((ring) => ring.map(move)) }),
          })),
        };
      case 'linear':
        return { ...mask, start: move(mask.start), end: move(mask.end) };
      case 'radial':
        return { ...mask, center: move(mask.center) };
      case 'color':
      case 'brightness':
        return mask;
    }
  };
  return {
    masks: masks.map(moveMask),
    spots: spots.map((spot) => ({ ...spot, points: spot.points.map(move) })),
  };
};

/** Keeps masks and removed spots on the same part of the picture when the lens fix is switched. */
export const moveWithLens = (
  edits: Pick<Edits, 'masks' | 'spots'>,
  fix: LensFix,
  photo: Dimensions,
  isTurningOn: boolean,
): Pick<Edits, 'masks' | 'spots'> => {
  const reader = createLensReader(fix, photo);
  return movePoints(edits, ({ x, y }) => {
    const fromX = x * photo.width - reader.centerX;
    const fromY = y * photo.height - reader.centerY;
    let factor = reader.getBend(fromX + reader.centerX, fromY + reader.centerY);
    if (isTurningOn) {
      // Looks for the point that reads from this one.
      let guess = 1 / factor;
      for (let step = 0; step < 8; step += 1) {
        guess = 1 / reader.getBend(reader.centerX + fromX * guess, reader.centerY + fromY * guess);
      }
      factor = guess;
    }
    return {
      x: (reader.centerX + fromX * factor) / photo.width,
      y: (reader.centerY + fromY * factor) / photo.height,
    };
  });
};
