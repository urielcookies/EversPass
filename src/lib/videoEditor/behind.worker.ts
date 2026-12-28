import type { BehindAnswer, BehindRequest, Point } from './behind';

/** The parts of the engine that are used here. It's the same one that writes captions. */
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
  Tensor: new (type: string, data: Float32Array | Int32Array | Uint8Array, size: number[]) => Tensor;
  AutoModel: { from_pretrained: (name: string, options: object) => Promise<Model> };
}

/** What it remembers of one picture, to find the same thing in the next one. */
interface Memory {
  tokens: Float32Array;
  places: Float32Array;
  pointer: Float32Array;
}
interface Features {
  feats0: Tensor;
  feats1: Tensor;
  feats2: Float32Array;
}

/** Every picture goes in this wide and high, whatever its shape is. */
const SIDE = 1024;
const PIXELS = SIDE * SIDE;
/** What it knows about a picture is a grid of 64 by 64 places, with this many numbers for each. */
const PLACES = 4096;
const DEPTH = 256;
const MEMORY_DEPTH = 64;
const MEMORY_TOKENS = 512;
/** The tapped picture and the last two. More of them are slower, and find almost the same. */
const MEMORIES = 3;
const POINTERS = 16;
/** The colors it learned from, as their usual value and how far they spread. */
const USUAL = [0.485, 0.456, 0.406];
const SPREAD = [0.229, 0.224, 0.225];
/** Edges are found on a picture this many times smaller, and then drawn along the real one. */
const SMALLER = 4;
const REACH = 3;
/** Smaller differences in brightness than this aren't an edge. */
const FLAT = 0.0002;
/** All downloads together, in bytes. */
const TOTAL = 65_234_304;
const PARTS = ['vision_encoder', 'mask_decoder', 'memory_attention', 'memory_encoder'] as const;

let engine: Engine | null = null;
let models: Record<(typeof PARTS)[number], Model> | null = null;
/** Numbers that belong to the model, but aren't in its files. */
let extra: { noMem: number[]; time: number[][] } | null = null;

const answer = (id: number, message: BehindAnswer, transfer: Transferable[] = []): void => self.postMessage({ id, ...message }, { transfer });

const load = async (id: number, engineFiles: string, files: string): Promise<void> => {
  if (models) {
    return;
  }
  engine = (await import(/* @vite-ignore */ `${engineFiles}engine.js`)) as Engine;
  const { env, AutoModel } = engine;
  // Downloads are kept on this device, but only when they come from an address of its own
  env.allowRemoteModels = true;
  env.allowLocalModels = false;
  env.remoteHost = files;
  env.remotePathTemplate = 'models/{model}/';
  env.backends.onnx.wasm.wasmPaths = engineFiles;
  env.backends.onnx.logLevel = 'error';
  const progress = new Map<string, number>();
  const onProgress = ({ status, file, loaded }: { status: string; file?: string; loaded?: number }) => {
    if (status === 'progress' && file && loaded !== undefined) {
      progress.set(file, loaded);
      answer(id, { is: 'loading', done: Math.min(1, [...progress.values()].reduce((sum, value) => sum + value, 0) / TOTAL) });
    }
  };
  const address = `${files}extra.json`;
  const kept = await caches.open('transformers-cache').catch(() => null);
  const saved = await kept?.match(address);
  const response = saved ?? (await fetch(address));
  if (!response.ok) {
    throw new Error('The files for this are missing.');
  }
  if (!saved) {
    await kept?.put(address, response.clone()).catch(() => undefined);
  }
  extra = await response.json();
  const loaded: Partial<Record<(typeof PARTS)[number], Model>> = {};
  // The graphics chip can only get one of them ready at a time
  for (const name of PARTS) {
    loaded[name] = await AutoModel.from_pretrained('follow', {
      config: { model_type: 'custom' },
      model_file_name: name,
      dtype: 'fp32',
      device: 'webgpu',
      progress_callback: onProgress,
      // These two only go from one part to the next, so they can stay on the graphics chip
      ...(name === 'vision_encoder' && { session_options: { preferredOutputLocation: { feats0: 'gpu-buffer', feats1: 'gpu-buffer', feats2: 'cpu', pos2: 'cpu' } } }),
    });
  }
  models = loaded as Record<(typeof PARTS)[number], Model>;
};

const floats = (data: Float32Array, size: number[]): Tensor => new engine!.Tensor('float32', data, size);

/** From one list for each depth to one list for each place, and back. */
const toPlaces = (data: Float32Array): Float32Array => {
  const turned = new Float32Array(data.length);
  for (let depth = 0; depth < DEPTH; depth += 1) {
    for (let place = 0; place < PLACES; place += 1) {
      turned[place * DEPTH + depth] = data[depth * PLACES + place];
    }
  }
  return turned;
};
const toDepths = (data: Float32Array): Float32Array => {
  const turned = new Float32Array(data.length);
  for (let depth = 0; depth < DEPTH; depth += 1) {
    for (let place = 0; place < PLACES; place += 1) {
      turned[depth * PLACES + place] = data[place * DEPTH + depth];
    }
  }
  return turned;
};
const join = (parts: Float32Array[]): Float32Array => {
  const joined = new Float32Array(parts.reduce((sum, { length }) => sum + length, 0));
  let at = 0;
  parts.forEach((part) => {
    joined.set(part, at);
    at += part.length;
  });
  return joined;
};

const square = new OffscreenCanvas(SIDE, SIDE).getContext('2d', { willReadFrequently: true })!;
let fine = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true })!;
/** The darkest and the brightest it gets, to make log footage as clear as everything else. */
let reach = { low: 0, high: 1 };

const findReach = (pixels: Uint8ClampedArray): typeof reach => {
  const counts = new Uint32Array(256);
  for (let at = 0; at < pixels.length; at += 4) {
    counts[Math.round(0.3 * pixels[at] + 0.59 * pixels[at + 1] + 0.11 * pixels[at + 2])] += 1;
  }
  const find = (part: number) => {
    let left = (pixels.length / 4) * part;
    return counts.findIndex((count) => (left -= count) <= 0) / 255;
  };
  const [low, high] = [find(0.01), find(0.99)];
  return high - low > 0.05 ? { low, high } : { low: 0, high: 1 };
};

const readInput = (picture: ImageBitmap): Float32Array => {
  square.drawImage(picture, 0, 0, SIDE, SIDE);
  const { data } = square.getImageData(0, 0, SIDE, SIDE);
  const input = new Float32Array(3 * PIXELS);
  for (let channel = 0; channel < 3; channel += 1) {
    // Every value a color can have, so nothing is worked out a million times
    const table = Float32Array.from({ length: 256 }, (_, value) => (Math.min(1, Math.max(0, (value / 255 - reach.low) / (reach.high - reach.low))) - USUAL[channel]) / SPREAD[channel]);
    for (let at = 0; at < PIXELS; at += 1) {
      input[channel * PIXELS + at] = table[data[at * 4 + channel]];
    }
  }
  return input;
};

/** How bright every pixel is, for the edges. */
const readLight = (picture: ImageBitmap): Float32Array => {
  const { width, height } = picture;
  if (fine.canvas.width !== width || fine.canvas.height !== height) {
    fine = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })!;
  }
  fine.drawImage(picture, 0, 0);
  const { data } = fine.getImageData(0, 0, width, height);
  const light = new Float32Array(width * height);
  const scale = 1 / (255 * (reach.high - reach.low));
  for (let at = 0; at < light.length; at += 1) {
    light[at] = Math.min(1, Math.max(0, (0.3 * data[at * 4] + 0.59 * data[at * 4 + 1] + 0.11 * data[at * 4 + 2]) * scale - reach.low / (reach.high - reach.low)));
  }
  return light;
};

/** The average around every place. */
const blur = (values: Float32Array, width: number, height: number): Float32Array => {
  const across = new Float32Array(values.length);
  const both = new Float32Array(values.length);
  const run = (from: Float32Array, to: Float32Array, start: number, step: number, length: number) => {
    let sum = 0;
    let count = 0;
    for (let at = -REACH; at < length; at += 1) {
      if (at + REACH < length) {
        sum += from[start + (at + REACH) * step];
        count += 1;
      }
      if (at - REACH - 1 >= 0) {
        sum -= from[start + (at - REACH - 1) * step];
        count -= 1;
      }
      if (at >= 0) {
        to[start + at * step] = sum / count;
      }
    }
  };
  for (let y = 0; y < height; y += 1) {
    run(values, across, y * width, 1, width);
  }
  for (let x = 0; x < width; x += 1) {
    run(across, both, x, width, height);
  }
  return both;
};

/** Makes something smaller, where every new place is the average of what was there. */
const shrink = (values: ArrayLike<number>, from: [number, number], to: [number, number]): Float32Array => {
  const small = new Float32Array(to[0] * to[1]);
  for (let y = 0; y < to[1]; y += 1) {
    const top = Math.floor((y * from[1]) / to[1]);
    const bottom = Math.max(top + 1, Math.floor(((y + 1) * from[1]) / to[1]));
    for (let x = 0; x < to[0]; x += 1) {
      const left = Math.floor((x * from[0]) / to[0]);
      const right = Math.max(left + 1, Math.floor(((x + 1) * from[0]) / to[0]));
      let sum = 0;
      for (let row = top; row < bottom; row += 1) {
        for (let column = left; column < right; column += 1) {
          sum += values[row * from[0] + column];
        }
      }
      small[y * to[0] + x] = sum / ((bottom - top) * (right - left));
    }
  }
  return small;
};

/** Zeros and full ones come in long rows, so only how many there are is written down. Soft edges stay as they are. */
const pack = (mask: Uint8Array): Uint8Array => {
  const packed: number[] = [];
  let at = 0;
  while (at < mask.length) {
    const value = mask[at];
    if (value !== 0 && value !== 255) {
      packed.push(value);
      at += 1;
      continue;
    }
    const start = at;
    while (at < mask.length && mask[at] === value) {
      at += 1;
    }
    packed.push(value);
    let count = at - start;
    while (count > 127) {
      packed.push((count & 127) | 128);
      count >>= 7;
    }
    packed.push(count);
  }
  return Uint8Array.from(packed);
};

/** The model's edges are rough. This moves them to where the real picture has an edge, so hair looks right. */
const refine = (rough: Uint8Array, light: Float32Array, width: number, height: number): Uint8Array => {
  const [w, h] = [Math.ceil(width / SMALLER), Math.ceil(height / SMALLER)];
  const guide = shrink(light, [width, height], [w, h]);
  // Solid first, or what is behind shines through dark clothes
  const solid = shrink(rough, [SIDE, SIDE], [w, h]).map((value) => Math.min(1, Math.max(0, (value / 255 - 0.2) / 0.4)));
  const [guides, partsBlurred] = [blur(guide, w, h), blur(solid, w, h)];
  const squares = blur(guide.map((value) => value * value), w, h);
  const products = blur(guide.map((value, at) => value * solid[at]), w, h);
  const slope = guide.map((_, at) => (products[at] - guides[at] * partsBlurred[at]) / (squares[at] - guides[at] ** 2 + FLAT));
  const base = slope.map((value, at) => partsBlurred[at] - value * guides[at]);
  const [slopes, starts] = [blur(slope, w, h), blur(base, w, h)];
  const mask = new Uint8Array(width * height);
  // Where every column is between the places of the small one
  const lefts = new Uint16Array(width);
  const parts = new Float32Array(width);
  for (let x = 0; x < width; x += 1) {
    const along = Math.min(w - 1, Math.max(0, ((x + 0.5) * w) / width - 0.5));
    lefts[x] = Math.min(w - 2, Math.floor(along));
    parts[x] = along - lefts[x];
  }
  const [slopeRow, startRow] = [new Float32Array(w), new Float32Array(w)];
  for (let y = 0; y < height; y += 1) {
    const down = Math.min(h - 1, Math.max(0, ((y + 0.5) * h) / height - 0.5));
    const top = Math.min(h - 2, Math.floor(down));
    const part = down - top;
    for (let x = 0; x < w; x += 1) {
      const at = top * w + x;
      slopeRow[x] = slopes[at] + (slopes[at + w] - slopes[at]) * part;
      startRow[x] = starts[at] + (starts[at + w] - starts[at]) * part;
    }
    for (let x = 0; x < width; x += 1) {
      const left = lefts[x];
      const steep = slopeRow[left] + (slopeRow[left + 1] - slopeRow[left]) * parts[x];
      const start = startRow[left] + (startRow[left + 1] - startRow[left]) * parts[x];
      const value = (steep * light[y * width + x] + start - 0.1) * 318.75;
      mask[y * width + x] = value < 6.5 ? 0 : value > 248.5 ? 255 : value;
    }
  }
  return mask;
};

/** The picture someone tapped on. */
let tapped: { features: Features; light: Float32Array; width: number; height: number; rough: Uint8Array | null; memory: Memory | null } | null = null;
let places: Float32Array | null = null;
let recent: Memory[] = [];
let lastRough: Uint8Array | null = null;

const look = async (picture: ImageBitmap): Promise<Features> => {
  const { feats0, feats1, feats2, pos2 } = await models!.vision_encoder({ pixel_values: floats(readInput(picture), [1, 3, SIDE, SIDE]) });
  places ??= toPlaces(pos2.data);
  return { feats0, feats1, feats2: Float32Array.from(feats2.data) };
};

/** How sure it is, from 0 to 255. */
const toRough = (strengths: Float32Array): Uint8Array => {
  const rough = new Uint8Array(strengths.length);
  for (let at = 0; at < rough.length; at += 1) {
    const strength = strengths[at];
    rough[at] = strength > 7 ? 255 : strength < -7 ? 0 : 255 / (1 + Math.exp(-strength)) + 0.5;
  }
  return rough;
};
const mixRough = (one: Uint8Array, other: Uint8Array, part: number): Uint8Array => {
  const rough = new Uint8Array(one.length);
  for (let at = 0; at < rough.length; at += 1) {
    rough[at] = one[at] === other[at] ? one[at] : one[at] + (other[at] - one[at]) * part;
  }
  return rough;
};

const drop = ({ feats0, feats1 }: Features): void => {
  feats0.dispose();
  feats1.dispose();
};

/** Finds the thing in a picture, and what to remember of it. Without taps it goes by what it remembers. */
const find = async ({ feats0, feats1, feats2 }: Features, known: Float32Array, taps: Point[] | null): Promise<{ rough: Uint8Array; memory: Memory }> => {
  const points = taps ? taps.flatMap(({ x, y }) => [x * SIDE, y * SIDE]) : [0, 0];
  const count = points.length / 2;
  const { high_res_masks, object_pointer, object_score_logits } = await models!.mask_decoder({
    feats0,
    feats1,
    feats2: floats(known, [1, DEPTH, 64, 64]),
    input_points: floats(Float32Array.from(points), [1, 1, count, 2]),
    input_labels: new engine!.Tensor('int32', new Int32Array(count).fill(taps ? 1 : -1), [1, 1, count]),
  });
  const strengths = Float32Array.from(high_res_masks.data);
  if (!taps && object_score_logits.data[0] < 0) {
    // It left the picture, or something is in front of it
    strengths.fill(-1024);
  }
  const { memory_tokens, memory_pos_enc } = await models!.memory_encoder({
    vision_features: floats(feats2, [1, DEPTH, 64, 64]),
    pred_masks_high_res: floats(strengths, [1, 1, SIDE, SIDE]),
    is_mask_from_pts: new engine!.Tensor('bool', new Uint8Array([taps ? 1 : 0]), [1]),
  });
  return {
    rough: toRough(strengths),
    memory: { tokens: Float32Array.from(memory_tokens.data), places: Float32Array.from(memory_pos_enc.data), pointer: Float32Array.from(object_pointer.data) },
  };
};

const see = async (picture: ImageBitmap, isFlat: boolean): Promise<void> => {
  if (tapped) {
    drop(tapped.features);
    tapped = null;
  }
  reach = { low: 0, high: 1 };
  if (isFlat) {
    square.drawImage(picture, 0, 0, SIDE, SIDE);
    reach = findReach(square.getImageData(0, 0, SIDE, SIDE).data);
  }
  const { width, height } = picture;
  tapped = { features: await look(picture), light: readLight(picture), width, height, rough: null, memory: null };
  picture.close();
};

const choose = async (taps: Point[]): Promise<Uint8Array> => {
  if (!tapped || !extra) {
    throw new Error('There is no picture yet.');
  }
  const { features, light, width, height } = tapped;
  // The first picture has nothing to remember, and the model wants to be told
  const known = features.feats2.slice();
  extra.noMem.forEach((value, depth) => {
    for (let place = 0; place < PLACES; place += 1) {
      known[depth * PLACES + place] += value;
    }
  });
  const { rough, memory } = await find(features, known, taps);
  Object.assign(tapped, { rough, memory });
  return pack(refine(rough, light, width, height));
};

const goBack = (): void => {
  recent = [];
  lastRough = tapped?.rough ?? null;
};

const followTo = async (picture: ImageBitmap): Promise<Uint8Array> => {
  const first = tapped!.memory!;
  const features = await look(picture);
  // The newest one counts as one picture ago
  const used = [{ memory: first, ago: 0 }, ...recent.slice(0, MEMORIES - 1).map((memory, index) => ({ memory, ago: index + 1 })).reverse()];
  const pointers = [first, ...recent.slice(0, POINTERS - 1)].map(({ pointer }) => pointer);
  const { conditioned_features } = await models!.memory_attention({
    current_vision_features: floats(toPlaces(features.feats2), [PLACES, 1, DEPTH]),
    current_vision_position_embeddings: floats(places!, [PLACES, 1, DEPTH]),
    spatial_memory: floats(join(used.map(({ memory }) => memory.tokens)), [MEMORY_TOKENS * used.length, 1, MEMORY_DEPTH]),
    spatial_memory_position_embeddings: floats(
      join(
        used.map(({ memory, ago }) => {
          const time = extra!.time[(ago + 6) % 7];
          return memory.places.map((value, at) => value + time[at % MEMORY_DEPTH]);
        }),
      ),
      [MEMORY_TOKENS * used.length, 1, MEMORY_DEPTH],
    ),
    pointer_memory: floats(join(pointers), [4 * pointers.length, 1, MEMORY_DEPTH]),
    pointer_memory_position_embeddings: floats(new Float32Array(DEPTH * pointers.length), [4 * pointers.length, 1, MEMORY_DEPTH]),
  });
  const { rough, memory } = await find(features, toDepths(conditioned_features.data), null);
  drop(features);
  recent = [memory, ...recent].slice(0, POINTERS - 1);
  return rough;
};

/** Only the last picture is looked at. For the ones before it, the outline goes from the last one to this one. */
const follow = async (pictures: ImageBitmap[]): Promise<Uint8Array[]> => {
  if (!tapped?.memory || !lastRough) {
    throw new Error('Nothing was tapped yet.');
  }
  const before = lastRough;
  const next = await followTo(pictures[pictures.length - 1]);
  lastRough = next;
  return pictures.map((picture, index) => {
    const part = (index + 1) / pictures.length;
    const rough = part === 1 ? next : mixRough(before, next, part);
    const { width, height } = picture;
    const mask = pack(refine(rough, readLight(picture), width, height));
    picture.close();
    return mask;
  });
};

const handle = async (id: number, request: BehindRequest): Promise<void> => {
  if (request.is === 'load') {
    await load(id, request.engine, request.files);
    answer(id, { is: 'done', masks: [] });
  } else if (request.is === 'see') {
    await see(request.picture, request.isFlat);
    answer(id, { is: 'done', masks: [] });
  } else if (request.is === 'go back') {
    goBack();
    answer(id, { is: 'done', masks: [] });
  } else {
    const masks = request.is === 'choose' ? [await choose(request.taps)] : await follow(request.pictures);
    answer(
      id,
      { is: 'done', masks },
      masks.map(({ buffer }) => buffer),
    );
  }
};

let last: Promise<void> = Promise.resolve();
self.onmessage = ({ data }: MessageEvent<{ id: number } & BehindRequest>) => {
  last = last
    .then(() => handle(data.id, data))
    .catch((error: unknown) => answer(data.id, { is: 'failed', reason: error instanceof Error ? error.message : String(error) }));
};
