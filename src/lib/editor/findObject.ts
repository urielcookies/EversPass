import type { Box, Point } from './crop';
import type { ObjectSearch } from './objectCut';
import type { EditorImage } from './rawDecoder';
import type { ModelAnswer, ModelRequest, ModelSearch } from './objectModel.worker';
import { readSearchGrid } from './spots';

/** How large the searched piece is, and how much is looked at around the line, as a share of its size. */
const BY_COLOR = { edge: 720, surroundings: 0.2 };
const BY_MODEL = { edge: 1024, surroundings: 0.35 };
/** A line this close to the edge of the photo reaches it, so the strip in between isn't taken for something else. */
const EDGE_REACH = 0.03;

const cutInWorker = (search: ObjectSearch, signal: AbortSignal): Promise<Point[][]> =>
  new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./objectCut.worker.ts', import.meta.url), { type: 'module' });
    const stop = () => {
      worker.terminate();
      signal.removeEventListener('abort', cancel);
    };
    const cancel = () => {
      stop();
      reject(signal.reason);
    };
    signal.addEventListener('abort', cancel);
    worker.onmessage = ({ data }: MessageEvent<Point[][]>) => {
      stop();
      resolve(data);
    };
    worker.onerror = () => {
      stop();
      reject(new Error('The object could not be found.'));
    };
    worker.postMessage(search, [search.values.buffer]);
  });

let modelWorker: Worker | null = null;
let hasModelFailed = false;
let isModelReady = false;
let requests = 0;

/** It stays open, because getting the model ready takes longer than every search after it. */
const askModel = (search: ModelSearch, signal: AbortSignal, onDownload: () => void): Promise<Point[][]> =>
  new Promise((resolve, reject) => {
    modelWorker ??= new Worker(new URL('./objectModel.worker.ts', import.meta.url), { type: 'module' });
    const worker = modelWorker;
    requests += 1;
    const id = requests;
    const stop = () => {
      worker.removeEventListener('message', receive);
      worker.removeEventListener('error', fail);
      signal.removeEventListener('abort', cancel);
    };
    const fail = () => {
      stop();
      worker.terminate();
      modelWorker = null;
      reject(new Error('The object could not be found.'));
    };
    const cancel = () => {
      stop();
      reject(signal.reason);
    };
    const receive = ({ data }: MessageEvent<ModelAnswer>) => {
      if (data.id !== id) {
        return;
      }
      if (data.is === 'ready') {
        isModelReady = true;
      } else if (data.is === 'done') {
        stop();
        resolve(data.rings);
      } else {
        fail();
      }
    };
    worker.addEventListener('message', receive);
    worker.addEventListener('error', fail);
    signal.addEventListener('abort', cancel);
    if (!isModelReady) {
      onDownload();
    }
    worker.postMessage({ id, search } satisfies ModelRequest, [search.values.buffer]);
  });

/** The model needs the graphics chip. */
const canUseModel = async (): Promise<boolean> => {
  const { gpu } = navigator as { gpu?: { requestAdapter: () => Promise<unknown> } };
  return !hasModelFailed && Boolean(await gpu?.requestAdapter().catch(() => null));
};

const reachEdge = (share: number): number => {
  if (share < EDGE_REACH) {
    return 0;
  }
  return share > 1 - EDGE_REACH ? 1 : share;
};

/** Looks at a part of the photo, given in pixels, and brings the outlines back as shares of the whole photo. */
const searchPiece = async (
  image: EditorImage,
  { left, right, top, bottom }: Box,
  edge: number,
  find: (piece: Omit<ObjectSearch, 'path'>, toPiece: (point: Point) => Point) => Promise<Point[][]>,
): Promise<Point[][]> => {
  const { width, height } = image;
  const x = Math.floor(Math.max(0, left));
  const y = Math.floor(Math.max(0, top));
  const box = {
    x,
    y,
    width: Math.max(1, Math.ceil(Math.min(width, right)) - x),
    height: Math.max(1, Math.ceil(Math.min(height, bottom)) - y),
  };
  const cell = Math.ceil(Math.max(box.width, box.height) / edge);
  const whole = { ...box, width: Math.max(cell, box.width - (box.width % cell)), height: Math.max(cell, box.height - (box.height % cell)) };
  const grid = readSearchGrid(image, whole, cell);
  const rings = await find({ width: grid.width, height: grid.height, values: grid.values }, (point) => ({ x: (point.x - x) / cell, y: (point.y - y) / cell }));

  // The last pixels before the edge of the photo don't fill a whole cell.
  const toShare = (position: number, size: number): number =>
    Number((position >= size - cell ? 1 : Math.max(0, position / size)).toFixed(5));
  return rings.map((ring) =>
    ring.map((point) => ({ x: toShare(x + point.x * cell, width), y: toShare(y + point.y * cell, height) })),
  );
};

const search = async (
  image: EditorImage,
  line: Point[],
  { edge, surroundings }: typeof BY_COLOR,
  find: (search: ObjectSearch) => Promise<Point[][]>,
): Promise<Point[][]> => {
  const { width, height } = image;
  const path = line.map(({ x, y }) => ({ x: reachEdge(x) * width, y: reachEdge(y) * height }));
  const xs = path.map(({ x }) => x);
  const ys = path.map(({ y }) => y);
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const margin = Math.max(right - left, bottom - top) * surroundings;
  return searchPiece(image, { left: left - margin, right: right + margin, top: top - margin, bottom: bottom + margin }, edge, (piece, toPiece) =>
    find({ ...piece, path: path.map(toPiece) }),
  );
};

/**
 * Finds the outlines of the object inside a line drawn on the photo. Everything stays on the device.
 * A model finds it by its shape. Where that can't run, it's found by its colors.
 */
export const findObject = async (image: EditorImage, line: Point[], signal: AbortSignal, onDownload: () => void): Promise<Point[][]> => {
  if (await canUseModel()) {
    try {
      const rings = await search(image, line, BY_MODEL, (piece) => askModel(piece, signal, onDownload));
      if (rings.length > 0) {
        return rings;
      }
    } catch {
      signal.throwIfAborted();
      // Without a connection it works as soon as there is one again
      hasModelFailed = navigator.onLine;
    }
  }
  return search(image, line, BY_COLOR, (piece) => cutInWorker(piece, signal));
};

/** An object smaller than this share of the photo is looked at again from close up, for better edges. */
const SMALL_OBJECT = 0.55;
/** Around the object in that second look, as a share of its size. */
const CLOSE_SURROUNDINGS = 0.5;
/** How alike both looks have to be. Without its surroundings the model can take a part for the whole thing. */
const MIN_LIKENESS = 0.7;

const getRingBox = (rings: Point[][], { width, height }: EditorImage): Box => {
  const points = rings.flat();
  return {
    left: Math.min(...points.map(({ x }) => x)) * width,
    right: Math.max(...points.map(({ x }) => x)) * width,
    top: Math.min(...points.map(({ y }) => y)) * height,
    bottom: Math.max(...points.map(({ y }) => y)) * height,
  };
};

const compareBoxes = (a: Box, b: Box): number => {
  const getSize = ({ left, right, top, bottom }: Box): number => Math.max(0, right - left) * Math.max(0, bottom - top);
  const shared = getSize({ left: Math.max(a.left, b.left), right: Math.min(a.right, b.right), top: Math.max(a.top, b.top), bottom: Math.min(a.bottom, b.bottom) });
  return shared / Math.max(1, getSize(a) + getSize(b) - shared);
};

/** Whether a place lies in the area. Outlines inside of others are holes. */
export const isInRings = (rings: Point[][], { x, y }: Point): boolean =>
  rings
    .flatMap((ring) => ring.map((from, index) => [from, ring[(index + 1) % ring.length]] as const))
    .filter(([from, to]) => from.y > y !== to.y > y && x < from.x + ((y - from.y) / (to.y - from.y)) * (to.x - from.x)).length % 2 === 1;

/** Only the model can find something from places on it. */
export class NoModelError extends Error {}

/** Finds the outlines of what lies under some places and leaves out what lies under others. Places go from 0 to 1. */
export const findObjectAt = async (image: EditorImage, on: Point[], off: Point[], signal: AbortSignal): Promise<Point[][]> => {
  if (!(await canUseModel())) {
    throw new NoModelError();
  }
  const { width, height } = image;
  const toPixels = ({ x, y }: Point): Point => ({ x: x * width, y: y * height });
  const look = (box: Box): Promise<Point[][]> =>
    searchPiece(image, box, BY_MODEL.edge, (piece, toPiece) => {
      const isInPiece = ({ x, y }: Point): boolean => x >= 0 && y >= 0 && x <= piece.width && y <= piece.height;
      const places = [
        ...on.map((place) => ({ ...toPiece(toPixels(place)), label: 1 })),
        ...off.map((place) => ({ ...toPiece(toPixels(place)), label: 0 })),
      ].filter(isInPiece);
      return askModel({ ...piece, path: [], question: { points: places, labels: places.map(({ label }) => label) } }, signal, () => undefined);
    });

  const first = await look({ left: 0, right: width, top: 0, bottom: height }).catch(() => {
    signal.throwIfAborted();
    throw new NoModelError();
  });
  if (first.length === 0) {
    return first;
  }
  const found = getRingBox(first, image);
  const reach = Math.max(found.right - found.left, found.bottom - found.top);
  if (reach > Math.max(width, height) * SMALL_OBJECT) {
    return first;
  }
  const pixels = on.map(toPixels);
  const margin = reach * CLOSE_SURROUNDINGS;
  const close = await look({
    left: Math.min(found.left, ...pixels.map(({ x }) => x)) - margin,
    right: Math.max(found.right, ...pixels.map(({ x }) => x)) + margin,
    top: Math.min(found.top, ...pixels.map(({ y }) => y)) - margin,
    bottom: Math.max(found.bottom, ...pixels.map(({ y }) => y)) + margin,
  }).catch(() => []);
  signal.throwIfAborted();
  const countRight = (rings: Point[][]): number => on.filter((place) => isInRings(rings, place)).length + off.filter((place) => !isInRings(rings, place)).length;
  const isAlike = close.length > 0 && compareBoxes(getRingBox(close, image), found) > MIN_LIKENESS;
  return isAlike && countRight(close) >= countRight(first) ? close : first;
};
