import type { Point } from './crop';
import type { ObjectSearch } from './objectCut';
import type { EditorImage } from './rawDecoder';
import { readSearchGrid } from './spots';

const SEARCH_EDGE = 720;
/** How much is looked at around the line, as a share of its size, to learn what isn't the object. */
const SURROUNDINGS = 0.2;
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

const reachEdge = (share: number): number => {
  if (share < EDGE_REACH) {
    return 0;
  }
  return share > 1 - EDGE_REACH ? 1 : share;
};

/** Finds the outlines of the object inside a line drawn on the photo. Everything stays on the device. */
export const findObject = async (image: EditorImage, line: Point[], signal: AbortSignal): Promise<Point[][]> => {
  const { width, height } = image;
  const path = line.map(({ x, y }) => ({ x: reachEdge(x) * width, y: reachEdge(y) * height }));
  const xs = path.map(({ x }) => x);
  const ys = path.map(({ y }) => y);
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const margin = Math.max(right - left, bottom - top) * SURROUNDINGS;
  const x = Math.floor(Math.max(0, left - margin));
  const y = Math.floor(Math.max(0, top - margin));
  const box = {
    x,
    y,
    width: Math.max(1, Math.ceil(Math.min(width, right + margin)) - x),
    height: Math.max(1, Math.ceil(Math.min(height, bottom + margin)) - y),
  };
  const cell = Math.ceil(Math.max(box.width, box.height) / SEARCH_EDGE);
  const whole = { ...box, width: Math.max(cell, box.width - (box.width % cell)), height: Math.max(cell, box.height - (box.height % cell)) };
  const grid = readSearchGrid(image, whole, cell);
  const rings = await cutInWorker(
    {
      width: grid.width,
      height: grid.height,
      values: grid.values,
      path: path.map((point) => ({ x: (point.x - x) / cell, y: (point.y - y) / cell })),
    },
    signal,
  );

  // The last pixels before the edge of the photo don't fill a whole cell.
  const toShare = (position: number, size: number): number =>
    Number((position >= size - cell ? 1 : Math.max(0, position / size)).toFixed(5));
  return rings.map((ring) =>
    ring.map((point) => ({ x: toShare(x + point.x * cell, width), y: toShare(y + point.y * cell, height) })),
  );
};
