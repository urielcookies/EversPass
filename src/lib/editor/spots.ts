import { clamp, range } from 'lodash-es';
import type { Dimensions, Point } from './crop';
import { isRawImage, type EditorImage } from './rawDecoder';
import type { Spot } from './types';

const TILE_SIZE = 512;
/** Inside this share of the radius a spot is fully replaced; from there it fades into the photo. */
const SOLID_SHARE = 0.75;
/** How far around a spot colors are compared, as a share of its radius. */
const BAND_SHARE = 0.4;
const MAX_GRID = 1024;
const MAX_RAW = 65535;

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

type Pixels = Uint8ClampedArray | Uint16Array;

/** A small piece of the photo with a spot removed. */
export interface Patch extends Box {
  healed: Pixels;
  original: Pixels;
}

/** Reads pieces of a photo in the same form the renderer keeps it: RGB for RAW, RGBA for the rest. */
const createReader = (image: EditorImage) => {
  if (isRawImage(image)) {
    return {
      channels: 3,
      read: ({ x, y, width, height }: Box): Pixels => {
        const pixels = new Uint16Array(width * height * 3);
        for (let row = 0; row < height; row += 1) {
          const start = ((y + row) * image.width + x) * 3;
          pixels.set(image.data.subarray(start, start + width * 3), row * width * 3);
        }
        return pixels;
      },
    };
  }

  let context: CanvasRenderingContext2D | null = null;
  return {
    channels: 4,
    read: ({ x, y, width, height }: Box): Pixels => {
      if (!context) {
        const canvas = document.createElement('canvas');
        canvas.width = TILE_SIZE;
        canvas.height = TILE_SIZE;
        context = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
      }
      if (!context) {
        throw new Error('This browser could not retouch the photo.');
      }
      // Transparency is shown on white, as in the renderer.
      context.fillStyle = '#fff';
      context.fillRect(0, 0, width, height);
      context.drawImage(image, x, y, width, height, 0, 0, width, height);
      return context.getImageData(0, 0, width, height).data;
    },
  };
};

const intersect = (a: Box, b: Box): Box | null => {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const width = Math.min(a.x + a.width, b.x + b.width) - x;
  const height = Math.min(a.y + a.height, b.y + b.height) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
};

/** The box around some points and everything within reach of them, cut off at the edges of the photo. */
const getBox = (points: Point[], reach: number, { width, height }: Dimensions): Box => {
  const xs = points.map(({ x }) => x);
  const ys = points.map(({ y }) => y);
  const left = clamp(Math.floor(Math.min(...xs) - reach), 0, width);
  const top = clamp(Math.floor(Math.min(...ys) - reach), 0, height);
  return {
    x: left,
    y: top,
    width: clamp(Math.ceil(Math.max(...xs) + reach), left, width) - left,
    height: clamp(Math.ceil(Math.max(...ys) + reach), top, height) - top,
  };
};

const toPixels = (points: Point[], { width, height }: Dimensions): Point[] =>
  points.map(({ x, y }) => ({ x: x * width, y: y * height }));

const distanceToSegment = (x: number, y: number, from: Point, to: Point): number => {
  const acrossX = to.x - from.x;
  const acrossY = to.y - from.y;
  const length = acrossX * acrossX + acrossY * acrossY;
  const along = length > 0 ? clamp(((x - from.x) * acrossX + (y - from.y) * acrossY) / length, 0, 1) : 0;
  return Math.hypot(x - from.x - along * acrossX, y - from.y - along * acrossY);
};

const getSegments = (points: Point[]): [Point, Point][] =>
  points.length === 1 ? [[points[0], points[0]]] : points.slice(1).map((point, index) => [points[index], point]);

const distanceToPath = (x: number, y: number, segments: [Point, Point][]): number =>
  Math.min(...segments.map(([from, to]) => distanceToSegment(x, y, from, to)));

/** The distance from every pixel of a tile to the painted path, or null when all are out of reach. */
const measureTile = (tile: Box, segments: [Point, Point][], reach: number): Float32Array | null => {
  let distances: Float32Array | null = null;
  segments.forEach(([from, to]) => {
    const box = intersect(tile, {
      x: Math.floor(Math.min(from.x, to.x) - reach),
      y: Math.floor(Math.min(from.y, to.y) - reach),
      width: Math.ceil(Math.abs(from.x - to.x) + reach * 2) + 2,
      height: Math.ceil(Math.abs(from.y - to.y) + reach * 2) + 2,
    });
    if (!box) {
      return;
    }
    distances ??= new Float32Array(tile.width * tile.height).fill(Infinity);
    for (let y = box.y; y < box.y + box.height; y += 1) {
      for (let x = box.x; x < box.x + box.width; x += 1) {
        const index = (y - tile.y) * tile.width + x - tile.x;
        distances[index] = Math.min(distances[index], distanceToSegment(x + 0.5, y + 0.5, from, to));
      }
    }
  });
  return distances;
};

/** Four values per cell: the color difference, and how sure it is from 0 to 1. */
interface Grid extends Dimensions {
  cells: Float32Array;
}

/** Mixes the four cells around a position into the first three values of the result. */
const sampleGrid = ({ cells, width, height }: Grid, x: number, y: number, result: Float32Array): void => {
  const left = clamp(Math.floor(x), 0, width - 1);
  const top = clamp(Math.floor(y), 0, height - 1);
  const topLeft = (top * width + left) * 4;
  const right = left + 1 < width ? 4 : 0;
  const below = top + 1 < height ? width * 4 : 0;
  const alongX = clamp(x - left, 0, 1);
  const alongY = clamp(y - top, 0, 1);
  for (let channel = 0; channel < 3; channel += 1) {
    const at = topLeft + channel;
    const upper = cells[at] * (1 - alongX) + cells[at + right] * alongX;
    const lower = cells[at + below] * (1 - alongX) + cells[at + below + right] * alongX;
    result[channel] = upper * (1 - alongY) + lower * alongY;
  }
};

/** Spreads the known cells smoothly over the unknown ones, by way of ever smaller copies of the grid. */
const fillGrid = (grid: Grid): void => {
  const { cells, width, height } = grid;
  if (width <= 1 && height <= 1) {
    return;
  }
  const half: Grid = { width: Math.ceil(width / 2), height: Math.ceil(height / 2), cells: new Float32Array(0) };
  half.cells = new Float32Array(half.width * half.height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const from = (y * width + x) * 4;
      const to = ((y >> 1) * half.width + (x >> 1)) * 4;
      const weight = cells[from + 3];
      for (let channel = 0; channel < 3; channel += 1) {
        half.cells[to + channel] += cells[from + channel] * weight;
      }
      half.cells[to + 3] += weight;
    }
  }
  for (let index = 0; index < half.cells.length; index += 4) {
    const weight = half.cells[index + 3];
    if (weight > 0) {
      for (let channel = 0; channel < 3; channel += 1) {
        half.cells[index + channel] /= weight;
      }
      half.cells[index + 3] = Math.min(1, weight);
    }
  }
  fillGrid(half);
  const spread = new Float32Array(3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      const weight = cells[index + 3];
      if (weight < 1) {
        sampleGrid(half, (x + 0.5) / 2 - 0.5, (y + 0.5) / 2 - 0.5, spread);
        for (let channel = 0; channel < 3; channel += 1) {
          cells[index + channel] = cells[index + channel] * weight + spread[channel] * (1 - weight);
        }
        cells[index + 3] = 1;
      }
    }
  }
};

export interface Healer {
  /** Pieces to draw over the photo, in order. Stays the same list while the spots do. */
  update: (spots: Spot[]) => Patch[];
}

/**
 * Removes spots by copying texture from a clean part of the photo. The colors around the spot and around
 * the clean part are compared, and the difference is spread over the copy, so its edges blend in.
 */
export const createHealer = (image: EditorImage): Healer => {
  const { channels, read } = createReader(image);
  const isRaw = channels === 3;
  const longEdge = Math.max(image.width, image.height);
  // RAW is linear, where the same step is far more visible in the dark than in the light.
  const encode = isRaw ? (value: number) => Math.sqrt(value / MAX_RAW) : (value: number) => value;
  const decode = isRaw ? (value: number) => Math.max(0, value) ** 2 * MAX_RAW : (value: number) => value;

  let healedSpots: Spot[] = [];
  let groups: Patch[][] = [];
  let patches: Patch[] = [];

  /** The photo with the spots before this one already removed. */
  const readHealed = (box: Box, earlier: Patch[]): { original: Pixels; current: Pixels } => {
    const original = read(box);
    const overlapping = earlier.filter((patch) => intersect(patch, box));
    if (overlapping.length === 0) {
      return { original, current: original };
    }
    const current = original.slice();
    overlapping.forEach((patch) => {
      const shared = intersect(patch, box);
      if (!shared) {
        return;
      }
      for (let y = shared.y; y < shared.y + shared.height; y += 1) {
        const from = ((y - patch.y) * patch.width + shared.x - patch.x) * channels;
        const to = ((y - box.y) * box.width + shared.x - box.x) * channels;
        current.set(patch.healed.subarray(from, from + shared.width * channels), to);
      }
    });
    return { original, current };
  };

  /** Reads outside the photo too, repeating its edges. */
  const readSource = (box: Box, earlier: Patch[]): Pixels => {
    const inside: Box = {
      x: clamp(box.x, 0, image.width - 1),
      y: clamp(box.y, 0, image.height - 1),
      width: 1,
      height: 1,
    };
    inside.width = clamp(box.x + box.width, inside.x + 1, image.width) - inside.x;
    inside.height = clamp(box.y + box.height, inside.y + 1, image.height) - inside.y;
    const { current } = readHealed(inside, earlier);
    if (inside.width === box.width && inside.height === box.height) {
      return current;
    }
    const pixels = isRaw
      ? new Uint16Array(box.width * box.height * channels)
      : new Uint8ClampedArray(box.width * box.height * channels);
    for (let y = 0; y < box.height; y += 1) {
      const row = clamp(box.y + y - inside.y, 0, inside.height - 1);
      for (let x = 0; x < box.width; x += 1) {
        const from = (row * inside.width + clamp(box.x + x - inside.x, 0, inside.width - 1)) * channels;
        const to = (y * box.width + x) * channels;
        for (let channel = 0; channel < channels; channel += 1) {
          pixels[to + channel] = current[from + channel];
        }
      }
    }
    return pixels;
  };

  const heal = (spot: Spot, earlier: Patch[]): Patch[] => {
    const radius = Math.max(1, spot.size * longEdge);
    const band = Math.max(2, radius * BAND_SHARE);
    const points = toPixels(spot.points, image);
    const segments = getSegments(points);
    const offsetX = Math.round(spot.offset.x * image.width);
    const offsetY = Math.round(spot.offset.y * image.height);
    const box = getBox(points, radius + band + 1, image);

    const cell = Math.max(1, Math.floor(radius / 12), Math.ceil(Math.max(box.width, box.height) / MAX_GRID));
    const grid: Grid = {
      width: Math.max(1, Math.ceil(box.width / cell)),
      height: Math.max(1, Math.ceil(box.height / cell)),
      cells: new Float32Array(0),
    };
    grid.cells = new Float32Array(grid.width * grid.height * 4);

    const tiles: { tile: Box; distances: Float32Array; original: Pixels; current: Pixels; source: Pixels }[] = [];
    for (let y = box.y; y < box.y + box.height; y += TILE_SIZE) {
      for (let x = box.x; x < box.x + box.width; x += TILE_SIZE) {
        const tile: Box = {
          x,
          y,
          width: Math.min(TILE_SIZE, box.x + box.width - x),
          height: Math.min(TILE_SIZE, box.y + box.height - y),
        };
        const distances = measureTile(tile, segments, radius + band);
        if (distances) {
          const source = readSource({ ...tile, x: x + offsetX, y: y + offsetY }, earlier);
          tiles.push({ tile, distances, source, ...readHealed(tile, earlier) });
        }
      }
    }

    tiles.forEach(({ tile, distances, current, source }) => {
      distances.forEach((distance, index) => {
        const x = tile.x + (index % tile.width);
        const y = tile.y + Math.floor(index / tile.width);
        const isSourceInside =
          x + offsetX >= 0 && y + offsetY >= 0 && x + offsetX < image.width && y + offsetY < image.height;
        if (distance < radius || distance > radius + band || !isSourceInside) {
          return;
        }
        const target = (Math.floor((y - box.y) / cell) * grid.width + Math.floor((x - box.x) / cell)) * 4;
        for (let channel = 0; channel < 3; channel += 1) {
          const at = index * channels + channel;
          grid.cells[target + channel] += encode(current[at]) - encode(source[at]);
        }
        grid.cells[target + 3] += 1;
      });
    });
    for (let index = 0; index < grid.cells.length; index += 4) {
      const count = grid.cells[index + 3];
      if (count > 0) {
        for (let channel = 0; channel < 3; channel += 1) {
          grid.cells[index + channel] /= count;
        }
        grid.cells[index + 3] = 1;
      }
    }
    fillGrid(grid);

    const difference = new Float32Array(3);
    return tiles
      .filter(({ distances }) => distances.some((distance) => distance < radius))
      .map(({ tile, distances, original, current, source }) => {
        const healed = current.slice();
        distances.forEach((distance, index) => {
          if (distance >= radius) {
            return;
          }
          const fade = clamp((distance / radius - SOLID_SHARE) / (1 - SOLID_SHARE), 0, 1);
          const share = 1 - fade * fade * (3 - 2 * fade);
          const x = (tile.x + (index % tile.width) + 0.5 - box.x) / cell - 0.5;
          const y = (tile.y + Math.floor(index / tile.width) + 0.5 - box.y) / cell - 0.5;
          sampleGrid(grid, x, y, difference);
          for (let channel = 0; channel < 3; channel += 1) {
            const at = index * channels + channel;
            const copied = encode(source[at]) + difference[channel];
            const mixed = encode(current[at]) * (1 - share) + copied * share;
            healed[at] = Math.round(clamp(decode(mixed), 0, isRaw ? MAX_RAW : 255));
          }
        });
        return { ...tile, healed, original };
      });
  };

  return {
    update: (spots) => {
      if (spots === healedSpots) {
        return patches;
      }
      // A spot can copy from one removed before it, so only those before the first change are kept.
      const firstChange = spots.findIndex((spot, index) => spot !== healedSpots[index]);
      const kept = firstChange < 0 ? spots.length : firstChange;
      if (kept === spots.length && kept === healedSpots.length) {
        healedSpots = spots;
        return patches;
      }
      groups = groups.slice(0, kept);
      spots.slice(kept).forEach((spot) => groups.push(heal(spot, groups.flat())));
      healedSpots = spots;
      patches = groups.flat();
      return patches;
    },
  };
};

const SEARCH_CELLS = 7;
const MAX_SEARCH_GRID = 900;
const SEARCH_DISTANCES = [2.3, 3, 4, 5.5, 7.5, 10];
const SEARCH_DIRECTIONS = 20;
const MAX_PATH_SAMPLES = 24;
const RING_SAMPLES = 12;
const MIN_SHARE_INSIDE = 0.85;

interface SearchGrid extends Dimensions {
  left: number;
  top: number;
  cell: number;
  values: Float32Array;
}

export const readSearchGrid = (image: EditorImage, box: Box, cell: number): SearchGrid => {
  const width = Math.max(1, Math.ceil(box.width / cell));
  const height = Math.max(1, Math.ceil(box.height / cell));
  const values = new Float32Array(width * height * 3);
  if (isRawImage(image)) {
    const step = Math.max(1, Math.floor(cell / 3));
    for (let row = 0; row < height; row += 1) {
      for (let column = 0; column < width; column += 1) {
        const left = Math.min(image.width - 1, Math.floor(box.x + column * cell));
        const top = Math.min(image.height - 1, Math.floor(box.y + row * cell));
        let count = 0;
        const total = [0, 0, 0];
        for (let y = top; y < Math.min(image.height, top + cell); y += step) {
          for (let x = left; x < Math.min(image.width, left + cell); x += step) {
            const from = (y * image.width + x) * 3;
            total.forEach((sum, channel) => {
              total[channel] = sum + image.data[from + channel];
            });
            count += 1;
          }
        }
        total.forEach((sum, channel) => {
          const light = ((sum / Math.max(1, count)) * image.gain) / MAX_RAW;
          values[(row * width + column) * 3 + channel] = Math.min(1, light) ** (1 / 2.2) * 255;
        });
      }
    }
    return { left: box.x, top: box.y, cell, width, height, values };
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  if (!context) {
    throw new Error('This browser could not retouch the photo.');
  }
  context.fillStyle = '#fff';
  context.fillRect(0, 0, width, height);
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, box.x, box.y, width * cell, height * cell, 0, 0, width, height);
  const { data } = context.getImageData(0, 0, width, height);
  for (let index = 0; index < width * height; index += 1) {
    values.set(data.subarray(index * 4, index * 4 + 3), index * 3);
  }
  // iOS keeps canvas memory until the canvas is shrunk.
  canvas.width = 1;
  canvas.height = 1;
  return { left: box.x, top: box.y, cell, width, height, values };
};

/**
 * Finds clean places that match the surroundings of a spot, best first, as distances from the spot.
 * Works on any size of the photo.
 */
export const findSources = (
  image: EditorImage,
  { points: shares, size }: Pick<Spot, 'points' | 'size'>,
  others: Spot[],
): Point[] => {
  const radius = Math.max(1, size * Math.max(image.width, image.height));
  const points = toPixels(shares, image);
  const segments = getSegments(points);
  const box = getBox(points, radius * (Math.max(...SEARCH_DISTANCES) + 2), image);
  const cell = Math.max(1, radius / SEARCH_CELLS, Math.max(box.width, box.height) / MAX_SEARCH_GRID);
  const grid = readSearchGrid(image, box, cell);
  const otherPaths = others.map((spot) => ({
    segments: getSegments(toPixels(spot.points, image)),
    radius: Math.max(1, spot.size * Math.max(image.width, image.height)),
  }));

  const isInside = ({ x, y }: Point, margin = 0): boolean =>
    x >= margin && y >= margin && x < image.width - margin && y < image.height - margin;
  const read = ({ x, y }: Point): number => {
    const column = clamp(Math.floor((x - grid.left) / grid.cell), 0, grid.width - 1);
    const row = clamp(Math.floor((y - grid.top) / grid.cell), 0, grid.height - 1);
    return (row * grid.width + column) * 3;
  };

  const path = range(Math.min(points.length, MAX_PATH_SAMPLES)).map(
    (index) => points[Math.floor((index * points.length) / Math.min(points.length, MAX_PATH_SAMPLES))],
  );
  path.push(points[points.length - 1]);
  const ring = range(RING_SAMPLES).map((index) => {
    const angle = (index / RING_SAMPLES) * Math.PI * 2;
    return { x: Math.cos(angle), y: Math.sin(angle) };
  });
  const around = (distance: number): Point[] =>
    path.flatMap(({ x, y }) => ring.map((way) => ({ x: x + way.x * distance, y: y + way.y * distance })));
  const band = [...around(radius * 1.15), ...around(radius * 1.35)].filter(
    (point) => isInside(point) && distanceToPath(point.x, point.y, segments) > radius * 1.08,
  );
  const inner = [...path, ...around(radius * 0.45), ...around(radius * 0.85)];

  const measure = (samples: Point[]): { mean: number[]; spread: number } => {
    const at = samples.map(read);
    const mean = [0, 1, 2].map(
      (channel) => at.reduce((sum, index) => sum + grid.values[index + channel], 0) / Math.max(1, at.length),
    );
    const spread =
      at.reduce(
        (sum, index) =>
          sum + mean.reduce((total, value, channel) => total + (grid.values[index + channel] - value) ** 2, 0),
        0,
      ) / Math.max(1, at.length);
    return { mean, spread };
  };
  const surroundings = measure(band);

  const score = (offset: Point, distance: number): number => {
    const shift = ({ x, y }: Point): Point => ({ x: x + offset.x, y: y + offset.y });
    const differences = band
      .map((point) => ({ from: read(point), shifted: shift(point) }))
      .filter(({ shifted }) => isInside(shifted))
      .map(({ from, shifted }) => {
        const to = read(shifted);
        return [0, 1, 2].map((channel) => grid.values[from + channel] - grid.values[to + channel]);
      });
    const count = Math.max(1, differences.length);
    const mean = [0, 1, 2].map((channel) => differences.reduce((sum, item) => sum + item[channel], 0) / count);
    const mismatch =
      differences.reduce(
        (sum, item) => sum + item.reduce((total, value, channel) => total + (value - mean[channel]) ** 2, 0),
        0,
      ) / count;
    const brightness = mean.reduce((sum, value) => sum + value ** 2, 0);
    // More going on inside than around the spot usually means another spot or an object.
    const clutter = Math.max(0, measure(inner.map(shift)).spread - surroundings.spread);
    return mismatch + brightness * 0.15 + clutter * 0.6 + distance * 0.5;
  };

  const candidates = SEARCH_DISTANCES.flatMap((distance) =>
    range(SEARCH_DIRECTIONS).map((index) => {
      const angle = (index / SEARCH_DIRECTIONS) * Math.PI * 2;
      return {
        distance,
        offset: { x: Math.cos(angle) * distance * radius, y: Math.sin(angle) * distance * radius },
      };
    }),
  );
  const getShifted = (offset: Point): Point[] => path.map(({ x, y }) => ({ x: x + offset.x, y: y + offset.y }));
  const isClear = (offset: Point): boolean =>
    getShifted(offset).every(
      ({ x, y }) =>
        distanceToPath(x, y, segments) > radius * 2.05 &&
        otherPaths.every((other) => distanceToPath(x, y, other.segments) > radius + other.radius),
    );
  const getShareInside = (offset: Point, margin: number): number =>
    getShifted(offset).filter((point) => isInside(point, margin)).length / path.length;
  const clear = candidates.filter(({ offset }) => isClear(offset));
  // Each is only used when the one before finds nothing. A line across the whole photo has no
  // copy that fits, so a little of it may fall outside, where the edge of the photo is repeated.
  const allowed =
    [
      () => clear.filter(({ offset }) => getShareInside(offset, radius) === 1),
      () => clear.filter(({ offset }) => getShareInside(offset, 0) === 1),
      () => clear.filter(({ offset }) => getShareInside(offset, 0) >= MIN_SHARE_INSIDE),
      () => candidates.filter(({ offset }) => getShareInside(offset, 0) === 1),
    ]
      .map((find) => find())
      .find((found) => found.length > 0) ?? [];

  return allowed
    .map(({ offset, distance }) => ({ offset, score: score(offset, distance) }))
    .sort((a, b) => a.score - b.score)
    .reduce<Point[]>((picked, { offset }) => {
      // Places next to each other give the same result, so only one of them is kept.
      const isNew = picked.every((other) => Math.hypot(other.x - offset.x, other.y - offset.y) > radius);
      return isNew ? [...picked, offset] : picked;
    }, [])
    .map(({ x, y }) => ({ x: x / image.width, y: y / image.height }));
};

/** Keeps the clean part on the photo when it is dragged. */
export const limitOffset = ({ points }: Spot, offset: Point): Point => {
  const xs = points.map(({ x }) => x);
  const ys = points.map(({ y }) => y);
  return {
    x: clamp(offset.x, -Math.min(...xs), 1 - Math.max(...xs)),
    y: clamp(offset.y, -Math.min(...ys), 1 - Math.max(...ys)),
  };
};
