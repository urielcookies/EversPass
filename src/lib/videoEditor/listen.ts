import { AudioBufferSink, type InputAudioTrack } from 'mediabunny';
import { CAPTION_FILES } from './captionFiles';
import { isAppleTouch } from './limits';
import type { CaptionWord } from './types';

export type HeardWord = CaptionWord;

export type ListenRequest = { is: 'load'; files: string; avoidsGraphics: boolean } | { is: 'listen'; sound: Float32Array; language: string; isSong: boolean };
export type ListenAnswer =
  | { is: 'loading'; loaded: number; total: number }
  | { is: 'ready' }
  | { is: 'listening'; done: number }
  | { is: 'heard'; words: HeardWord[] }
  | { is: 'failed'; reason: string };

/** The languages offered here, as the speech model calls them. */
export const LANGUAGES = [
  { id: 'english', name: 'English' },
  { id: 'spanish', name: 'Español' },
  { id: 'portuguese', name: 'Português' },
  { id: 'french', name: 'Français' },
  { id: 'german', name: 'Deutsch' },
  { id: 'italian', name: 'Italiano' },
] as const;
export type Language = (typeof LANGUAGES)[number]['id'];

export interface ListenProgress {
  /** Downloading happens only the first time. */
  is: 'loading' | 'listening';
  /** From 0 to 1. */
  done: number;
}

export interface SpokenPart {
  mediaId: string;
  track: InputAudioTrack;
  /** In seconds into the file. */
  from: number;
  to: number;
  /** Someone sings in it, with music. */
  isSong?: boolean;
  /** When it's not the same as for the others. */
  language?: Language;
}

interface ListenOptions {
  parts: SpokenPart[];
  language: Language;
  signal: AbortSignal;
  onProgress: (progress: ListenProgress) => void;
}

const RATE = 16_000;
/** Sound is read in pieces, because a long clip's sound doesn't fit in a phone's memory. */
const PIECE = 30;
/** Words at a cut are heard better with a little of what's around them. */
const AROUND = 0.5;

/** One part of a file's sound as one channel, the way the speech model wants it. */
export const readSound = async ({ track, from, to }: Omit<SpokenPart, 'mediaId'>, signal: AbortSignal, rate = RATE): Promise<Float32Array> => {
  const sound = new Float32Array(Math.ceil((to - from) * rate));
  for (let start = from; start < to; start += PIECE) {
    signal.throwIfAborted();
    const end = Math.min(to, start + PIECE);
    const context = new OfflineAudioContext(1, Math.max(1, Math.round((end - start) * rate)), rate);
    for await (const { buffer, timestamp } of new AudioBufferSink(track).buffers(start, end)) {
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      source.start(Math.max(0, timestamp - start), Math.max(0, start - timestamp));
    }
    const piece = (await context.startRendering()).getChannelData(0);
    const place = Math.round((start - from) * rate);
    sound.set(piece.subarray(0, Math.max(0, sound.length - place)), place);
  }
  return sound;
};

/** Writes down what people say, all on this device. */
export const listenTo = async ({ parts, language, signal, onProgress }: ListenOptions): Promise<Record<string, CaptionWord[]>> => {
  const worker = new Worker(new URL('./captions.worker.ts', import.meta.url), { type: 'module' });
  const total = parts.reduce((sum, { from, to }) => sum + to - from, 0);
  let passed = 0;
  let current = 0;
  const ask = (request: ListenRequest, transfer: Transferable[] = []): Promise<HeardWord[]> =>
    new Promise((resolve, reject) => {
      const stop = () => reject(signal.reason);
      signal.addEventListener('abort', stop, { once: true });
      worker.onerror = ({ message }) => reject(new Error(message || 'The speech worker stopped.'));
      worker.onmessage = ({ data }: MessageEvent<ListenAnswer>) => {
        if (data.is === 'loading') {
          onProgress({ is: 'loading', done: data.loaded / data.total });
        } else if (data.is === 'listening') {
          onProgress({ is: 'listening', done: Math.min(1, (passed + current * data.done) / total) });
        } else {
          signal.removeEventListener('abort', stop);
          if (data.is === 'failed') {
            reject(new Error(data.reason));
          } else {
            resolve(data.is === 'heard' ? data.words : []);
          }
        }
      };
      worker.postMessage(request, transfer);
    });

  try {
    onProgress({ is: 'loading', done: 0 });
    // iPhones and iPads close pages that use a lot of the graphics chip's memory
    await ask({ is: 'load', files: CAPTION_FILES, avoidsGraphics: isAppleTouch });
    onProgress({ is: 'listening', done: 0 });
    const heard: Record<string, CaptionWord[]> = {};
    for (const part of parts) {
      current = part.to - part.from;
      const wide = { ...part, from: Math.max(0, part.from - AROUND), to: part.to + AROUND };
      const sound = await readSound(wide, signal);
      const words = await ask({ is: 'listen', sound, language: part.language ?? language, isSong: part.isSong === true }, [sound.buffer]);
      heard[part.mediaId] = words.map(({ text, from, to }) => ({ text, from: from + wide.from, to: to + wide.from }));
      passed += current;
      onProgress({ is: 'listening', done: passed / total });
    }
    return heard;
  } finally {
    worker.terminate();
  }
};
