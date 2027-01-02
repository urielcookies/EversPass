import { clamp, isEqual, times } from 'lodash-es';
import { getCropSize, getPhotoBounds, type Dimensions, type Point } from './crop';
import {
  DEFAULT_MASK_ADJUSTMENTS,
  MASK_KEYS,
  type BrushMask,
  type BrushStroke,
  type Crop,
  type Edits,
  type Mask,
  type MaskKind,
} from './types';

/** The drawing step has room for this many. */
export const MAX_MASKS = 8;
export const DEFAULT_SOFTNESS = 60;
export const DEFAULT_BRUSH_SIZE = 0.04;
export const DEFAULT_COLOR_RANGE = 40;
/** A new color shows right away when it is picked, without looking for the slider next to it. */
export const FIRST_NEW_COLOR = 80;
export const DEFAULT_BRIGHTNESS = { darkest: 70, brightest: 100, softness: 40 };

/** How long an area lights up after it was found. */
export const MASK_LIGHT_MS = 1000;

const RASTER_EDGE = 1280;
const STAMP_SPACING = 0.12;
const STAMP_STOPS = 12;
/** Softens the edge of an object a little, in pixels, so it doesn't look cut out with scissors. */
const OBJECT_EDGE = 2;
/** How far the softest edge reaches, as a share of the longest side. */
const SOFTEST_EDGE = 0.05;
const SOFTEN_ROUNDS = 3;
/** Anything sharper than this would look different at half the size. */
const MIN_SMALL_REACH = 4;

/** Turns a spot on the cropped result, from 0 to 1, into a spot on the photo. */
export const toPhotoPoint = (crop: Crop, photo: Dimensions, { x, y }: Point): Point => {
  const { left, top } = getPhotoBounds(crop, photo, {
    left: x - 0.5,
    right: x - 0.5,
    top: y - 0.5,
    bottom: y - 0.5,
  });
  return { x: left, y: top };
};

export const isPainted = (mask: Mask): mask is BrushMask => mask.kind === 'brush' || mask.kind === 'object';

export const hasBlur = (mask: Mask): boolean => (mask.blur ?? 0) > 0;

/** What compares the area with its surroundings. */
export const hasMaskEffects = ({ clarity = 0, texture = 0, dehaze = 0 }: Mask): boolean => clarity !== 0 || texture !== 0 || dehaze !== 0;

export const hasMaskSharpness = (mask: Mask): boolean => (mask.sharpness ?? 0) > 0;

export const hasMaskEffect = (mask: Mask): boolean =>
  hasBlur(mask) ||
  hasMaskEffects(mask) ||
  hasMaskSharpness(mask) ||
  (mask.newColor ?? 0) > 0 ||
  MASK_KEYS.some((key) => mask.adjustments[key] !== 0);

/** Starts where it is easy to grab: gradients cover the top half, circles the middle. */
export const createMask = (kind: MaskKind, id: string, crop: Crop, photo: Dimensions): Mask => {
  const base = { id, isInverted: false, adjustments: DEFAULT_MASK_ADJUSTMENTS };
  if (kind === 'brush' || kind === 'object') {
    return { ...base, kind, strokes: [] };
  }
  if (kind === 'linear') {
    return {
      ...base,
      kind,
      start: toPhotoPoint(crop, photo, { x: 0.5, y: 0.2 }),
      end: toPhotoPoint(crop, photo, { x: 0.5, y: 0.55 }),
    };
  }
  if (kind === 'color') {
    return { ...base, kind, color: null, range: DEFAULT_COLOR_RANGE, softness: DEFAULT_SOFTNESS };
  }
  if (kind === 'brightness') {
    return { ...base, kind, ...DEFAULT_BRIGHTNESS };
  }
  const size = getCropSize(crop, photo);
  const radius = (Math.min(size.width, size.height) * 0.28) / Math.max(photo.width, photo.height);
  return {
    ...base,
    kind,
    center: { x: crop.centerX, y: crop.centerY },
    radiusX: radius,
    radiusY: radius,
    softness: DEFAULT_SOFTNESS,
  };
};

/** Whether nothing was selected yet. Turned around, an empty one is the whole photo. */
export const isBlankMask = (mask: Mask): boolean => {
  if (mask.isInverted) {
    return false;
  }
  return isPainted(mask) ? mask.strokes.every(({ isErasing }) => isErasing) : mask.kind === 'color' && mask.color === null;
};

/** Takes out masks that were added and then left alone. None of them change the photo. */
export const dropBlankMasks = (edits: Edits, photo: Dimensions): Edits => {
  const masks = edits.masks.filter((mask) => !isBlankMask(mask) && !isEqual(mask, createMask(mask.kind, mask.id, edits.crop, photo)));
  return masks.length === edits.masks.length ? edits : { ...edits, masks };
};

const getRasterSize = ({ width, height }: Dimensions): Dimensions => {
  const scale = RASTER_EDGE / Math.max(width, height);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
};

const createCanvas = (
  { width, height }: Dimensions,
): { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D } => {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  // Read back after every brush move, which is slow from a canvas kept on the GPU.
  const context = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  if (!context) {
    throw new Error('This browser could not draw the brush.');
  }
  return { canvas, context };
};

/** One dab of the brush, solid in the middle and fading out. Erasing uses the same dab in reverse. */
const createStamp = (radius: number, { softness, isErasing }: BrushStroke): HTMLCanvasElement => {
  const size = Math.max(2, Math.ceil(radius * 2));
  const { canvas, context } = createCanvas({ width: size, height: size });
  const solid = 1 - clamp(softness / 100, 0.05, 1);
  const gradient = context.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, radius);
  const paint = (position: number, strength: number) => {
    const shade = Math.round((isErasing ? 1 - strength : strength) * 255);
    gradient.addColorStop(position, `rgb(${shade} ${shade} ${shade})`);
  };
  paint(0, 1);
  for (let stop = 0; stop <= STAMP_STOPS; stop += 1) {
    const share = stop / STAMP_STOPS;
    paint(solid + (1 - solid) * share, 1 - share * share * (3 - 2 * share));
  }
  context.fillStyle = gradient;
  context.fillRect(0, 0, size, size);
  return canvas;
};

export interface BrushRaster {
  /** Another one once the edge is softened, so look again after every update. */
  readonly canvas: HTMLCanvasElement;
  /** Draws the strokes and says whether anything changed. Only new parts are drawn when it can. */
  /** While the edge is moving, it's worked out at half the size. Needs one more update once it stops. */
  update: (strokes: BrushStroke[], edge?: number, isMoving?: boolean) => boolean;
}

/** The average of every pixel and the ones this close to it, along every row. */
const averageRows = (from: Float32Array, to: Float32Array, { width, height }: Dimensions, reach: number): void => {
  const count = reach * 2 + 1;
  for (let y = 0; y < height; y += 1) {
    const first = y * width;
    const last = first + width - 1;
    let sum = 0;
    for (let index = first - reach; index <= first + reach; index += 1) {
      sum += from[Math.min(last, Math.max(first, index))];
    }
    for (let index = first; index <= last; index += 1) {
      to[index] = sum / count;
      const next = index + reach + 1;
      const previous = index - reach;
      sum += from[next > last ? last : next] - from[previous < first ? first : previous];
    }
  }
};

/** The same along every column. Goes row by row, because jumping from row to row for every pixel is slow. */
const averageColumns = (from: Float32Array, to: Float32Array, { width, height }: Dimensions, reach: number): void => {
  const count = reach * 2 + 1;
  const sums = new Float64Array(width);
  const getRow = (y: number): number => Math.min(height - 1, Math.max(0, y)) * width;
  for (let y = -reach; y <= reach; y += 1) {
    const row = getRow(y);
    for (let x = 0; x < width; x += 1) {
      sums[x] += from[row + x];
    }
  }
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    const next = getRow(y + reach + 1);
    const previous = getRow(y - reach);
    for (let x = 0; x < width; x += 1) {
      to[row + x] = sums[x] / count;
      sums[x] += from[next + x] - from[previous + x];
    }
  }
};

/** How much of every pixel is selected, from 0 to 255. */
interface Shares {
  shares: Uint8Array;
  size: Dimensions;
}

const readShares = (context: CanvasRenderingContext2D): Uint8Array => {
  const { width, height } = context.canvas;
  const { data } = context.getImageData(0, 0, width, height);
  const shares = new Uint8Array(width * height);
  for (let index = 0; index < shares.length; index += 1) {
    shares[index] = data[index * 4];
  }
  return shares;
};

/** A copy with half the width and height, for when there is no time to work out every pixel. */
const halve = (shares: Uint8Array, { width, height }: Dimensions): Shares => {
  const size = { width: Math.ceil(width / 2), height: Math.ceil(height / 2) };
  const small = new Uint8Array(size.width * size.height);
  for (let y = 0; y < size.height; y += 1) {
    const above = y * 2 * width;
    const below = Math.min(height - 1, y * 2 + 1) * width;
    for (let x = 0; x < size.width; x += 1) {
      const left = x * 2;
      const right = Math.min(width - 1, left + 1);
      small[y * size.width + x] = (shares[above + left] + shares[above + right] + shares[below + left] + shares[below + right] + 2) >> 2;
    }
  }
  return { shares: small, size };
};

/** Safari can't blur what it draws on a canvas, so this is worked out by hand. */
const soften = ({ shares, size }: Shares, soft: CanvasRenderingContext2D, reaches: number[]): void => {
  const values = new Float32Array(shares);
  const spare = new Float32Array(values.length);
  reaches.forEach((reach) => {
    averageRows(values, spare, size, reach);
    averageColumns(spare, values, size, reach);
  });
  const picture = soft.createImageData(size.width, size.height);
  const { data } = picture;
  for (let index = 0; index < values.length; index += 1) {
    const value = Math.round(values[index]);
    const place = index * 4;
    data[place] = value;
    data[place + 1] = value;
    data[place + 2] = value;
    data[place + 3] = 255;
  }
  soft.putImageData(picture, 0, 0);
};

const getReach = ({ width, height }: Dimensions, edge: number): number =>
  Math.max(1, Math.round((Math.max(width, height) * SOFTEST_EDGE * edge) / 100 / 2));

/** Half as far at half the size, and a little less, because making it larger again softens it too. */
const getSmallReaches = (reach: number): number[] => {
  const total = Math.round((SOFTEN_ROUNDS * (reach - 0.5)) / 2);
  return times(SOFTEN_ROUNDS, (round) => Math.floor((total + round) / SOFTEN_ROUNDS));
};

export const createBrushRaster = (photo: Dimensions): BrushRaster => {
  const size = getRasterSize(photo);
  const { canvas, context } = createCanvas(size);
  const longEdge = Math.max(size.width, size.height);
  let drawn: BrushStroke[] = [];
  let drawnEdge = 0;
  let isSmall = false;
  let soft: CanvasRenderingContext2D | null = null;
  /** Kept until something new is drawn, because reading it again for every move of the slider is slow. */
  let sharp: Shares | null = null;
  /** The same at half the size, only while the edge is moving. */
  let small: (Shares & { context: CanvasRenderingContext2D }) | null = null;
  let stamp: { key: string; image: HTMLCanvasElement } | null = null;

  const fillObject = (rings: Point[][], isErasing: boolean): void => {
    const shape = new Path2D();
    rings.forEach((ring) => {
      ring.forEach(({ x, y }, index) => {
        if (index === 0) {
          shape.moveTo(x * size.width, y * size.height);
        } else {
          shape.lineTo(x * size.width, y * size.height);
        }
      });
      shape.closePath();
    });
    context.globalCompositeOperation = isErasing ? 'darken' : 'lighten';
    context.lineWidth = OBJECT_EDGE;
    context.lineJoin = 'round';
    context.strokeStyle = isErasing ? '#999' : '#666';
    context.stroke(shape);
    context.fillStyle = isErasing ? '#000' : '#fff';
    context.fill(shape, 'evenodd');
  };

  const drawStroke = (stroke: BrushStroke, from: number): void => {
    if (stroke.rings) {
      fillObject(stroke.rings, stroke.isErasing);
      return;
    }
    const radius = Math.max(1, stroke.size * longEdge);
    const key = `${radius} ${stroke.softness} ${stroke.isErasing}`;
    if (stamp?.key !== key) {
      stamp = { key, image: createStamp(radius, stroke) };
    }
    const { image } = stamp;
    // Keeps the stronger of old and new, so crossing a stroke doesn't build up a darker patch.
    context.globalCompositeOperation = stroke.isErasing ? 'darken' : 'lighten';
    const press = (x: number, y: number) => context.drawImage(image, x - image.width / 2, y - image.height / 2);
    const { points } = stroke;

    for (let index = from; index < points.length; index += 1) {
      const x = points[index].x * size.width;
      const y = points[index].y * size.height;
      const previous = points[index - 1];
      if (previous) {
        const startX = previous.x * size.width;
        const startY = previous.y * size.height;
        const steps = Math.floor(Math.hypot(x - startX, y - startY) / Math.max(1, radius * STAMP_SPACING));
        for (let step = 1; step < steps; step += 1) {
          press(startX + ((x - startX) * step) / steps, startY + ((y - startY) * step) / steps);
        }
      }
      press(x, y);
    }
  };

  const continues = (before: BrushStroke, after: BrushStroke): boolean =>
    before === after ||
    (before.size === after.size &&
      before.softness === after.softness &&
      before.isErasing === after.isErasing &&
      before.rings === after.rings &&
      before.points.length <= after.points.length &&
      before.points.every((point, index) => point === after.points[index]));

  const softenSmall = (from: Shares, to: CanvasRenderingContext2D, reach: number): void => {
    if (!small) {
      const halved = halve(from.shares, from.size);
      small = { ...halved, context: createCanvas(halved.size).context };
    }
    soften(small, small.context, getSmallReaches(reach));
    to.drawImage(small.context.canvas, 0, 0, small.size.width * 2, small.size.height * 2);
  };

  const finish = (edge: number, isMoving: boolean): true => {
    const reach = getReach(size, edge);
    isSmall = isMoving && edge > 0 && reach >= MIN_SMALL_REACH;
    if (edge > 0) {
      soft ??= createCanvas(size).context;
      sharp ??= { shares: readShares(context), size };
      if (isSmall) {
        softenSmall(sharp, soft, reach);
      } else {
        soften(sharp, soft, times(SOFTEN_ROUNDS, () => reach));
        small = null;
      }
    }
    drawnEdge = edge;
    return true;
  };

  return {
    get canvas() {
      return soft && drawnEdge > 0 ? soft.canvas : canvas;
    },
    update: (strokes, edge = 0, isMoving = false) => {
      if (strokes === drawn) {
        return (edge !== drawnEdge || (isSmall && !isMoving)) && finish(edge, isMoving);
      }
      const last = drawn.length - 1;
      const canContinue =
        drawn.length <= strokes.length &&
        drawn.every((stroke, index) => (index === last ? continues(stroke, strokes[index]) : stroke === strokes[index]));
      if (!canContinue) {
        context.globalCompositeOperation = 'source-over';
        context.fillStyle = '#000';
        context.fillRect(0, 0, size.width, size.height);
        drawn = [];
      }
      strokes.slice(Math.max(0, drawn.length - 1)).forEach((stroke, index) => {
        const isContinued = index === 0 && drawn.length > 0;
        // An object is drawn once, or its edge would get harder every time.
        if (!isContinued || !stroke.rings) {
          drawStroke(stroke, isContinued ? drawn[drawn.length - 1].points.length : 0);
        }
      });
      drawn = strokes;
      sharp = null;
      small = null;
      return finish(edge, isMoving);
    },
  };
};
