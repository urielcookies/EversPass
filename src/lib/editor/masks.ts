import { clamp } from 'lodash-es';
import { getCropSize, getPhotoBounds, type Dimensions, type Point } from './crop';
import {
  DEFAULT_MASK_ADJUSTMENTS,
  MASK_KEYS,
  type BrushMask,
  type BrushStroke,
  type Crop,
  type Mask,
  type MaskKind,
} from './types';

/** The drawing step has room for this many. */
export const MAX_MASKS = 8;
export const DEFAULT_SOFTNESS = 60;
export const DEFAULT_BRUSH_SIZE = 0.04;
export const DEFAULT_COLOR_RANGE = 40;
export const DEFAULT_BRIGHTNESS = { darkest: 70, brightest: 100, softness: 40 };

const RASTER_EDGE = 1280;
const STAMP_SPACING = 0.12;
const STAMP_STOPS = 12;
/** Softens the edge of an object a little, in pixels, so it doesn't look cut out with scissors. */
const OBJECT_EDGE = 2;
/** How far the softest edge reaches, as a share of the longest side. */
const SOFTEST_EDGE = 0.05;
const SOFTEN_ROUNDS = 3;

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

export const hasSmooth = (mask: Mask): boolean => (mask.smooth ?? 0) > 0;

/** What compares the area with its surroundings. */
export const hasMaskEffects = ({ clarity = 0, texture = 0, dehaze = 0 }: Mask): boolean => clarity !== 0 || texture !== 0 || dehaze !== 0;

export const hasMaskSharpness = (mask: Mask): boolean => (mask.sharpness ?? 0) > 0;

export const hasMaskEffect = (mask: Mask): boolean =>
  hasBlur(mask) ||
  hasSmooth(mask) ||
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
  update: (strokes: BrushStroke[], edge?: number) => boolean;
}

/** The average of every pixel and the ones this close to it, along one line. */
const averageLine = (from: Float32Array, to: Float32Array, start: number, step: number, count: number, reach: number): void => {
  const read = (place: number) => from[start + clamp(place, 0, count - 1) * step];
  let sum = 0;
  for (let place = -reach; place <= reach; place += 1) {
    sum += read(place);
  }
  for (let place = 0; place < count; place += 1) {
    to[start + place * step] = sum / (reach * 2 + 1);
    sum += read(place + reach + 1) - read(place - reach);
  }
};

/** Safari can't blur what it draws on a canvas, so this is worked out by hand. */
const soften = (sharp: CanvasRenderingContext2D, soft: CanvasRenderingContext2D, edge: number): void => {
  const { width, height } = sharp.canvas;
  const reach = Math.max(1, Math.round((Math.max(width, height) * SOFTEST_EDGE * edge) / 100 / 2));
  const picture = sharp.getImageData(0, 0, width, height);
  const values = new Float32Array(width * height);
  const spare = new Float32Array(width * height);
  values.forEach((_, index) => {
    values[index] = picture.data[index * 4];
  });
  for (let round = 0; round < SOFTEN_ROUNDS; round += 1) {
    for (let y = 0; y < height; y += 1) {
      averageLine(values, spare, y * width, 1, width, reach);
    }
    for (let x = 0; x < width; x += 1) {
      averageLine(spare, values, x, width, height, reach);
    }
  }
  values.forEach((value, index) => {
    picture.data.fill(Math.round(value), index * 4, index * 4 + 3);
  });
  soft.putImageData(picture, 0, 0);
};

export const createBrushRaster = (photo: Dimensions): BrushRaster => {
  const size = getRasterSize(photo);
  const { canvas, context } = createCanvas(size);
  const longEdge = Math.max(size.width, size.height);
  let drawn: BrushStroke[] = [];
  let drawnEdge = 0;
  let soft: CanvasRenderingContext2D | null = null;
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

  const finish = (edge: number): true => {
    if (edge > 0) {
      soft ??= createCanvas(size).context;
      soften(context, soft, edge);
    }
    drawnEdge = edge;
    return true;
  };

  return {
    get canvas() {
      return soft && drawnEdge > 0 ? soft.canvas : canvas;
    },
    update: (strokes, edge = 0) => {
      if (strokes === drawn) {
        return edge !== drawnEdge && finish(edge);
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
      return finish(edge);
    },
  };
};
