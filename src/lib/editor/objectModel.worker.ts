import { CAPTION_FILES, FOLLOW_FILES } from '../videoEditor/captionFiles';
import type { Point } from './crop';
import { chooseAnswer, getQuestions, outlineAnswer, SIDE, type Question } from './objectChoice';
import type { ObjectSearch } from './objectCut';

/** The parts of the engine that are used here. It's the same one the video editor uses. */
interface Tensor {
  data: Float32Array;
  dispose: () => void;
}
type Model = (input: Record<string, Tensor>) => Promise<Record<string, Tensor>>;
interface Engine {
  env: {
    allowRemoteModels: boolean;
    allowLocalModels: boolean;
    remoteHost: string;
    remotePathTemplate: string;
    backends: { onnx: { wasm: { wasmPaths: string }; logLevel: string } };
  };
  Tensor: new (type: string, data: Float32Array | Int32Array, size: number[]) => Tensor;
  AutoModel: { from_pretrained: (name: string, options: object) => Promise<Model> };
}
/** With a question, in pixels like the line, only that is asked and the line isn't used. */
export type ModelSearch = ObjectSearch & { question?: Question };
export interface ModelRequest {
  id: number;
  search: ModelSearch;
}
export type ModelAnswer = { id: number; is: 'ready' } | { id: number; is: 'done'; rings: Point[][] } | { id: number; is: 'failed' };
interface Loaded {
  engine: Engine;
  look: Model;
  find: Model;
  /** Numbers that belong to the model, but aren't in its files. */
  start: number[];
}

/** What it knows about a picture is a grid of 64 by 64 places, with this many numbers for each. */
const PLACES = 4096;
const DEPTH = 256;
/** The colors it learned from, as their usual value and how far they spread. */
const USUAL = [0.485, 0.456, 0.406];
const SPREAD = [0.229, 0.224, 0.225];

const readStart = async (): Promise<number[]> => {
  const address = `${FOLLOW_FILES}extra.json`;
  const kept = await caches.open('transformers-cache').catch(() => null);
  const saved = await kept?.match(address);
  const response = saved ?? (await fetch(address));
  if (!response.ok) {
    throw new Error('The files for this are missing.');
  }
  if (!saved) {
    await kept?.put(address, response.clone()).catch(() => undefined);
  }
  const { noMem } = (await response.json()) as { noMem: number[] };
  return noMem;
};

const load = async (): Promise<Loaded> => {
  const engine = (await import(/* @vite-ignore */ `${CAPTION_FILES}engine.js`)) as Engine;
  const { env, AutoModel } = engine;
  // Downloads are kept on this device, but only when they come from an address of its own
  env.allowRemoteModels = true;
  env.allowLocalModels = false;
  env.remoteHost = FOLLOW_FILES;
  env.remotePathTemplate = 'models/{model}/';
  env.backends.onnx.wasm.wasmPaths = CAPTION_FILES;
  env.backends.onnx.logLevel = 'error';
  const start = await readStart();
  const get = (name: string): Promise<Model> =>
    AutoModel.from_pretrained('follow', { config: { model_type: 'custom' }, model_file_name: name, dtype: 'fp32', device: 'webgpu' });
  // The graphics chip can only get one of them ready at a time
  const look = await get('vision_encoder');
  return { engine, look, find: await get('mask_decoder'), start };
};

const readInput = ({ width, height, values }: ObjectSearch): Float32Array => {
  const pixels = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let pixel = 0; pixel < width * height; pixel += 1) {
    pixels.set(values.subarray(pixel * 3, pixel * 3 + 3), pixel * 4);
  }
  const own = new OffscreenCanvas(width, height);
  own.getContext('2d')!.putImageData(new ImageData(pixels, width, height), 0, 0);
  const square = new OffscreenCanvas(SIDE, SIDE).getContext('2d', { willReadFrequently: true })!;
  square.imageSmoothingQuality = 'high';
  square.drawImage(own, 0, 0, SIDE, SIDE);
  const { data } = square.getImageData(0, 0, SIDE, SIDE);
  const input = new Float32Array(3 * SIDE * SIDE);
  for (let channel = 0; channel < 3; channel += 1) {
    for (let pixel = 0; pixel < SIDE * SIDE; pixel += 1) {
      input[channel * SIDE * SIDE + pixel] = (data[pixel * 4 + channel] / 255 - USUAL[channel]) / SPREAD[channel];
    }
  }
  return input;
};

const answer = (message: ModelAnswer): void => self.postMessage(message);

let loading: Promise<Loaded> | null = null;

const findOutlines = async (id: number, search: ModelSearch): Promise<Point[][]> => {
  loading ??= load();
  const { engine, look, find, start } = await loading;
  answer({ id, is: 'ready' });
  const picture = new engine.Tensor('float32', readInput(search), [1, 3, SIDE, SIDE]);
  const { feats0, feats1, feats2, ...rest } = await look({ pixel_values: picture });
  const known = Float32Array.from(feats2.data, (value, index) => value + start[Math.floor(index / PLACES)]);
  const places = new engine.Tensor('float32', known, [1, DEPTH, 64, 64]);
  const toSquare = ({ x, y }: Point): Point => ({ x: (x / search.width) * SIDE, y: (y / search.height) * SIDE });
  const path = search.path.map(toSquare);
  const questions = search.question ? [{ ...search.question, points: search.question.points.map(toSquare) }] : getQuestions(path);
  const answers: Float32Array[] = [];
  for (const { points, labels } of questions) {
    const result = await find({
      feats0,
      feats1,
      feats2: places,
      input_points: new engine.Tensor('float32', Float32Array.from(points.flatMap(({ x, y }) => [x, y])), [1, 1, points.length, 2]),
      input_labels: new engine.Tensor('int32', Int32Array.from(labels), [1, 1, points.length]),
    });
    answers.push(Float32Array.from(result.high_res_masks.data));
    Object.values(result).forEach((tensor) => tensor.dispose());
  }
  [picture, feats0, feats1, feats2, places, ...Object.values(rest)].forEach((tensor) => tensor.dispose());
  const best = search.question ? answers[0] : chooseAnswer(answers, path);
  return best ? outlineAnswer(best, search, search.question ? null : search.path) : [];
};

let last: Promise<void> = Promise.resolve();

// Off the main thread, so the photo can still be moved while it looks.
self.onmessage = ({ data: { id, search } }: MessageEvent<ModelRequest>) => {
  // One after the other, because the engine can't work on two at once
  last = last.then(async () => {
    try {
      answer({ id, is: 'done', rings: await findOutlines(id, search) });
    } catch {
      answer({ id, is: 'failed' });
    }
  });
};
