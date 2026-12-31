import type { HeardWord, ListenAnswer, ListenRequest } from './listen';

/** The parts of the engine that are used here. It comes from our storage, so the app itself stays small. */
interface Tensor {
  data: Float32Array;
}
interface Engine {
  env: {
    allowRemoteModels: boolean;
    allowLocalModels: boolean;
    remoteHost: string;
    remotePathTemplate: string;
    backends: { onnx: { wasm: { wasmPaths: string } } };
  };
  Tensor: new (type: string, data: Float32Array | BigInt64Array, size: number[]) => Tensor;
  AutoModel: { from_pretrained: (name: string, options: object) => Promise<(input: Record<string, Tensor>) => Promise<{ output: Tensor; stateN: Tensor }>> };
  pipeline: (task: string, name: string, options: object) => Promise<Transcriber>;
}
type Transcriber = (sound: Float32Array, options: object) => Promise<{ chunks?: { text: string; timestamp: [number, number | null] }[] }>;

interface Part {
  from: number;
  to: number;
}

const RATE = 16_000;
/** The voice detector hears this many samples at once. */
const STEP = 512;
const VOICE = 0.5;
const STILL_VOICE = 0.35;
/** In seconds. Shorter silences are part of talking, and shorter voices are only noises. */
const SILENCE = 0.4;
const SHORTEST_VOICE = 0.25;
const AROUND = 0.2;
/** The model hears 30 seconds at once. */
const LONGEST = 28;
/** Words come out this late, always by about the same. */
const LATE = 0.2;
/** How far from there a word's real start is looked for, and how much closer ones are preferred. */
const REACH = 0.14;
const PULL = 2.2;
/** The model invents words where nobody talks, which are farther than this from any voice. */
const NEAR_VOICE = 0.3;
/** Words in a second. Someone who sings has more, and with only music it still makes up a few. */
const FEWEST_SUNG = 0.35;
const HOP = RATE / 100;

let engine: Engine | null = null;
let transcribe: Transcriber | null = null;
let detect: Awaited<ReturnType<Engine['AutoModel']['from_pretrained']>> | null = null;

const answer = (message: ListenAnswer): void => self.postMessage(message);

/** Only worth it with half precision, which is also what the smaller files need. */
const hasGraphics = async (): Promise<boolean> => {
  try {
    const { gpu } = navigator as Navigator & { gpu?: { requestAdapter: () => Promise<{ features: Set<string> } | null> } };
    return (await gpu?.requestAdapter())?.features.has('shader-f16') === true;
  } catch {
    return false;
  }
};

const load = async (files: string, avoidsGraphics: boolean, isOnlyVoice = false): Promise<void> => {
  if (detect && (transcribe || isOnlyVoice)) {
    return;
  }
  engine = (await import(/* @vite-ignore */ `${files}engine.js`)) as Engine;
  const { env, AutoModel, pipeline } = engine;
  // Downloads are kept on this device, but only when they come from an address of its own
  env.allowRemoteModels = true;
  env.allowLocalModels = false;
  env.remoteHost = files;
  env.remotePathTemplate = 'models/{model}/';
  env.backends.onnx.wasm.wasmPaths = files;
  detect ??= await AutoModel.from_pretrained('voice', { config: { model_type: 'custom' }, dtype: 'fp32', device: 'wasm' });
  if (isOnlyVoice) {
    return;
  }
  const usesGraphics = !avoidsGraphics && (await hasGraphics());
  const progress = new Map<string, [number, number]>();
  const onProgress = ({ status, file, loaded, total }: { status: string; file?: string; loaded?: number; total?: number }) => {
    if (status === 'progress' && file && loaded !== undefined && total) {
      progress.set(file, [loaded, total]);
      const sum = [...progress.values()].reduce(([a, b], [c, d]) => [a + c, b + d], [0, 0]);
      answer({ is: 'loading', loaded: sum[0], total: sum[1] });
    }
  };
  transcribe = await pipeline('automatic-speech-recognition', 'speech', {
    device: usesGraphics ? 'webgpu' : 'wasm',
    dtype: usesGraphics ? { encoder_model: 'fp16', decoder_model_merged: 'q4f16' } : { encoder_model: 'int8', decoder_model_merged: 'int8' },
    progress_callback: onProgress,
  });
};

/** How likely it is that someone talks, for every step of the sound. */
const findVoice = async (sound: Float32Array): Promise<Float32Array> => {
  const steps = Math.floor(sound.length / STEP);
  const voice = new Float32Array(steps);
  if (!engine || !detect) {
    return voice;
  }
  const rate = new engine.Tensor('int64', new BigInt64Array([BigInt(RATE)]), []);
  let state = new engine.Tensor('float32', new Float32Array(2 * 128), [2, 1, 128]);
  // It wants to hear the end of the last step again
  const CONTEXT = 64;
  const input = new Float32Array(STEP + CONTEXT);
  for (let step = 0; step < steps; step += 1) {
    input.copyWithin(0, STEP);
    input.set(sound.subarray(step * STEP, (step + 1) * STEP), CONTEXT);
    const { output, stateN } = await detect({ input: new engine.Tensor('float32', input.slice(), [1, input.length]), sr: rate, state });
    state = stateN;
    voice[step] = output.data[0];
  }
  return voice;
};

const findParts = (voice: Float32Array, length: number): Part[] => {
  const parts: Part[] = [];
  let from: number | null = null;
  let lastVoice = 0;
  const end = () => {
    if (from !== null && lastVoice - from >= SHORTEST_VOICE) {
      parts.push({ from: Math.max(0, from - AROUND), to: Math.min(length, lastVoice + AROUND) });
    }
    from = null;
  };
  voice.forEach((value, step) => {
    const time = (step * STEP) / RATE;
    if (value >= (from === null ? VOICE : STILL_VOICE)) {
      from ??= time;
      lastVoice = time + STEP / RATE;
    } else if (from !== null && time - lastVoice > SILENCE) {
      end();
    }
  });
  end();
  return parts;
};

/** Puts parts together while they fit, and cuts a very long one where the voice is weakest. */
const makeWindows = (parts: Part[], voice: Float32Array): Part[] => {
  const windows: Part[] = [];
  const cut = (part: Part): Part[] => {
    if (part.to - part.from <= LONGEST) {
      return [part];
    }
    const [low, high] = [part.from + LONGEST * 0.6, part.from + LONGEST].map((time) => Math.floor((time * RATE) / STEP));
    let best = high;
    for (let step = low; step < high; step += 1) {
      best = (voice[step] ?? 0) < (voice[best] ?? 1) ? step : best;
    }
    const at = (best * STEP) / RATE;
    return [{ from: part.from, to: at }, ...cut({ from: at, to: part.to })];
  };
  parts.flatMap(cut).forEach((part) => {
    const last = windows.at(-1);
    if (last && part.to - last.from <= LONGEST) {
      last.to = part.to;
    } else {
      windows.push({ ...part });
    }
  });
  return windows;
};

const measureLoudness = (sound: Float32Array): Float32Array => {
  const loudness = new Float32Array(Math.floor(sound.length / HOP));
  for (let index = 0; index < loudness.length; index += 1) {
    let sum = 0;
    for (let sample = index * HOP; sample < (index + 1) * HOP; sample += 1) {
      sum += sound[sample] ** 2;
    }
    loudness[index] = Math.log10(sum / HOP + 1e-7);
  }
  return loudness;
};

/** The moment close by where the sound gets louder the most, which is where words begin. */
const findStart = (loudness: Float32Array, time: number): number => {
  const mean = (from: number, to: number) => {
    let sum = 0;
    for (let index = from; index < to; index += 1) {
      sum += loudness[Math.min(loudness.length - 1, Math.max(0, index))] ?? -7;
    }
    return sum / (to - from);
  };
  let best = { time, value: -Infinity };
  for (let index = Math.round((time - REACH) * 100); index <= (time + REACH) * 100; index += 1) {
    const value = mean(index, index + 4) - mean(index - 4, index) - Math.abs(index / 100 - time) * PULL;
    best = value > best.value ? { time: index / 100, value } : best;
  }
  return Math.max(0, best.time);
};

const listen = async (sound: Float32Array, language: string, isSong: boolean): Promise<HeardWord[]> => {
  if (!transcribe) {
    return [];
  }
  const length = sound.length / RATE;
  const voice = await findVoice(sound);
  // It only knows talking, and misses most of what is sung
  const talked = findParts(voice, length);
  const parts = isSong ? [{ from: 0, to: length }] : talked;
  const windows = makeWindows(parts, voice);
  const loudness = measureLoudness(sound);
  const total = windows.reduce((sum, { from, to }) => sum + to - from, 0);
  const words: HeardWord[] = [];
  let heard = 0;
  for (const { from, to } of windows) {
    const { chunks = [] } = await transcribe(sound.slice(Math.floor(from * RATE), Math.ceil(to * RATE)), { language, task: 'transcribe', return_timestamps: 'word' });
    const isMusic = isSong && chunks.filter(({ text }) => /[\p{L}\p{N}]/u.test(text)).length < (to - from) * FEWEST_SUNG;
    chunks.forEach(({ text, timestamp: [begins, ends] }) => {
      const written = text.trim();
      const start = from + begins - LATE;
      const isNear = (isMusic ? talked : parts).some((part) => start >= part.from - NEAR_VOICE && start <= part.to + NEAR_VOICE);
      // Sounds are written like [Music] or (laughs), and songs with a note
      if (!/[\p{L}\p{N}]/u.test(written) || !isNear || /^[[(♪*]|[\])♪*]$/.test(written)) {
        return;
      }
      const before = words.at(-1);
      // Some languages get their words in pieces
      if (before && !/^\s/.test(text) && /^[\p{L}\p{M}'’-]/u.test(written) && before.to >= start - 0.05) {
        before.text += written;
        before.to = from + (ends ?? begins) - LATE;
        return;
      }
      const at = Math.max(before ? before.from + 0.04 : 0, findStart(loudness, start));
      if (before) {
        before.to = Math.min(before.to, at);
      }
      words.push({ text: written, from: at, to: Math.max(at + 0.08, Math.min(length, from + (ends ?? begins + 0.3) - LATE)) });
    });
    heard += to - from;
    answer({ is: 'listening', done: total > 0 ? heard / total : 1 });
  }
  return words;
};

self.addEventListener('message', async ({ data }: MessageEvent<ListenRequest>) => {
  try {
    if (data.is === 'load') {
      await load(data.files, data.avoidsGraphics, data.isOnlyVoice);
      answer({ is: 'ready' });
    } else if (data.is === 'voice') {
      answer({ is: 'voice', voice: await findVoice(data.sound), perSecond: RATE / STEP });
    } else {
      answer({ is: 'heard', words: await listen(data.sound, data.language, data.isSong) });
    }
  } catch (error) {
    answer({ is: 'failed', reason: error instanceof Error ? `${error.name}: ${error.message}` : String(error) });
  }
});
