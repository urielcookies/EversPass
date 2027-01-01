import type { Point } from './crop';
import type { ObjectSearch } from './objectCut';
import type { EditorImage } from './rawDecoder';
import type { ModelAnswer, ModelRequest } from './objectModel.worker';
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
const askModel = (search: ObjectSearch, signal: AbortSignal, onDownload: () => void): Promise<Point[][]> =>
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
  const x = Math.floor(Math.max(0, left - margin));
  const y = Math.floor(Math.max(0, top - margin));
  const box = {
    x,
    y,
    width: Math.max(1, Math.ceil(Math.min(width, right + margin)) - x),
    height: Math.max(1, Math.ceil(Math.min(height, bottom + margin)) - y),
  };
  const cell = Math.ceil(Math.max(box.width, box.height) / edge);
  const whole = { ...box, width: Math.max(cell, box.width - (box.width % cell)), height: Math.max(cell, box.height - (box.height % cell)) };
  const grid = readSearchGrid(image, whole, cell);
  const rings = await find({
    width: grid.width,
    height: grid.height,
    values: grid.values,
    path: path.map((point) => ({ x: (point.x - x) / cell, y: (point.y - y) / cell })),
  });

  // The last pixels before the edge of the photo don't fill a whole cell.
  const toShare = (position: number, size: number): number =>
    Number((position >= size - cell ? 1 : Math.max(0, position / size)).toFixed(5));
  return rings.map((ring) =>
    ring.map((point) => ({ x: toShare(x + point.x * cell, width), y: toShare(y + point.y * cell, height) })),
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
