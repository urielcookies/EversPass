import type { InputAudioTrack } from 'mediabunny';
import { CAPTION_FILES } from './captionFiles';
import { readSound, startListener, type ListenProgress } from './listen';
import { PEAKS_PER_SECOND } from './types';

/** How sure it is that someone talks, from 0 to 255, in the same steps as how loud a file is. */
export interface FileVoice {
  /** The part of the file that was listened to, in seconds. */
  from: number;
  to: number;
  sureness: Uint8Array;
}

export interface VoicePart {
  mediaId: string;
  track: InputAudioTrack;
  /** In seconds into the file. */
  from: number;
  to: number;
}

interface FindVoicesOptions {
  parts: VoicePart[];
  signal: AbortSignal;
  onProgress: (progress: ListenProgress) => void;
}

/** The sound of a long clip doesn't fit in a phone's memory at once. In seconds. */
const PIECE = 120;
/** The detector needs a moment to get used to a sound. */
const LEAD = 1;

/** Wind and engines are loudest below this many times a second, where voices have almost nothing. */
const RUMBLE = 180;
const RATE = 16_000;

/** Takes the rumble out, which can hide a voice from the detector. Twice, because strong wind is far louder than any voice. */
const removeRumble = (sound: Float32Array): void => {
  const turn = (2 * Math.PI * RUMBLE) / RATE;
  const [cos, alpha] = [Math.cos(turn), Math.sin(turn) / Math.SQRT2];
  const scale = 1 + alpha;
  const [b0, b1, a1, a2] = [(1 + cos) / 2 / scale, -(1 + cos) / scale, (-2 * cos) / scale, (1 - alpha) / scale];
  for (let round = 0; round < 2; round += 1) {
    let [x1, x2, y1, y2] = [0, 0, 0, 0];
    for (let index = 0; index < sound.length; index += 1) {
      const x = sound[index];
      const y = b0 * x + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2;
      [x2, x1, y2, y1] = [x1, x, y1, y];
      sound[index] = y;
    }
  }
};

/** Finds where people talk, whatever else can be heard. All on this device. */
export const findVoices = async ({ parts, signal, onProgress }: FindVoicesOptions): Promise<Record<string, FileVoice>> => {
  const { ask, stop } = startListener(signal, ({ is, done }) => is === 'loading' && onProgress({ is, done }));
  const total = parts.reduce((sum, { from, to }) => sum + to - from, 0);
  let passed = 0;
  try {
    onProgress({ is: 'loading', done: 0 });
    await ask({ is: 'load', files: CAPTION_FILES, avoidsGraphics: true, isOnlyVoice: true });
    onProgress({ is: 'listening', done: 0 });
    const found: Record<string, FileVoice> = {};
    for (const { mediaId, track, from, to } of parts) {
      const sureness = new Uint8Array(Math.ceil(to * PEAKS_PER_SECOND));
      for (let start = from; start < to; start += PIECE) {
        const end = Math.min(to, start + PIECE);
        const begin = Math.max(0, start - LEAD);
        const sound = await readSound({ track, from: begin, to: end }, signal, RATE);
        removeRumble(sound);
        const answer = await ask({ is: 'voice', sound }, [sound.buffer]);
        if (answer.is === 'voice') {
          const { voice, perSecond } = answer;
          for (let step = Math.floor(start * PEAKS_PER_SECOND); step < Math.min(sureness.length, end * PEAKS_PER_SECOND); step += 1) {
            sureness[step] = Math.round((voice[Math.floor((step / PEAKS_PER_SECOND - begin) * perSecond)] ?? 0) * 255);
          }
        }
        passed += end - start;
        onProgress({ is: 'listening', done: passed / total });
      }
      found[mediaId] = { from, to, sureness };
    }
    return found;
  } finally {
    stop();
  }
};
