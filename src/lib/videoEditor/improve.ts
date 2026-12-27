import { VideoSampleSink } from 'mediabunny';
import { readGently } from './gentleReader';
import { isAppleTouch } from './limits';
import { readSound } from './listen';
import { getTrackSize, type OpenMedia } from './media';
import { readPictures } from './opening';
import { findMove, makeLevels, STEADY_WIDTH, type Motion } from './steady';
import { limitLoudness, VOICE_RATE, VoiceCleaner, VoiceLevel } from './voice';

interface WorkOptions {
  /** In seconds. */
  length: number;
  signal: AbortSignal;
  /** From 0 to 1. */
  onProgress: (done: number) => void;
}

/** Lets the page draw and answer taps in between. */
const breathe = (): Promise<void> => new Promise((resolve) => window.setTimeout(resolve));
const BREATHE_MS = 12;

/** Watches how the camera moved, picture by picture. The small copy is quicker, and shows the same movement. */
export const measureMotion = async (media: OpenMedia, { length, signal, onProgress }: WorkOptions): Promise<Motion | null> => {
  const track = media.copy?.video ?? media.video;
  if (!track) {
    return null;
  }
  const [wide, high] = [await track.getDisplayWidth(), await track.getDisplayHeight()];
  const scale = STEADY_WIDTH / Math.max(wide, high);
  const [width, height] = [Math.round(wide * scale), Math.round(high * scale)];
  const canvas = document.createElement('canvas');
  Object.assign(canvas, { width, height });
  const context = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  if (!context) {
    return null;
  }
  context.imageSmoothingQuality = 'high';
  const times: number[] = [];
  const path: number[] = [];
  let before: ReturnType<typeof makeLevels> | null = null;
  let restedAt = performance.now();
  const size = await getTrackSize(track);
  for await (const sample of readPictures(size, () => (isAppleTouch ? readGently(track, 0) : new VideoSampleSink(track).samples()))) {
    const { timestamp } = sample;
    sample.draw(context, 0, 0, width, height);
    sample.close();
    signal.throwIfAborted();
    const levels = makeLevels(context.getImageData(0, 0, width, height).data, width, height);
    const move = before ? findMove(before, levels) : { x: 0, y: 0, turn: 0, growth: 0 };
    const last = path.length - 4;
    [move.x, move.y, move.turn, move.growth].forEach((value, channel) => path.push((path[last + channel] ?? 0) + value));
    times.push(timestamp);
    before = levels;
    if (performance.now() - restedAt > BREATHE_MS) {
      onProgress(Math.min(1, timestamp / length));
      await breathe();
      restedAt = performance.now();
    }
  }
  return times.length > 1 ? { times: Float32Array.from(times), path: Float32Array.from(path), ratio: wide / high } : null;
};

/** In seconds. The first piece has to say how the noise sounds. */
const PIECE = 8;
const HEADER = 44;

const makeHeader = (samples: number): ArrayBuffer => {
  const header = new DataView(new ArrayBuffer(HEADER));
  const write = (at: number, text: string) => [...text].forEach((letter, index) => header.setUint8(at + index, letter.charCodeAt(0)));
  write(0, 'RIFF');
  header.setUint32(4, HEADER - 8 + samples * 2, true);
  write(8, 'WAVEfmt ');
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, VOICE_RATE, true);
  header.setUint32(28, VOICE_RATE * 2, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  write(36, 'data');
  header.setUint32(40, samples * 2, true);
  return header.buffer;
};

/** The same sound with less noise and a voice that is loud enough, as a file of its own. */
export const cleanVoice = async (media: OpenMedia, { length, signal, onProgress }: WorkOptions): Promise<Blob | null> => {
  const { audio } = media;
  if (!audio) {
    return null;
  }
  const cleaner = new VoiceCleaner();
  const level = new VoiceLevel();
  const pieces: Float32Array[] = [];
  const keep = (piece: Float32Array) => {
    level.hear(piece);
    pieces.push(piece);
  };
  for (let from = 0; from < length; from += PIECE) {
    const to = Math.min(length, from + PIECE);
    const sound = await readSound({ track: audio, from, to }, signal, VOICE_RATE);
    const second = VOICE_RATE;
    // The first piece goes in whole, and later ones a second at a time, so the page keeps answering
    for (let at = 0; at < sound.length; at += from === 0 ? sound.length : second) {
      keep(cleaner.push(sound.subarray(at, from === 0 ? sound.length : at + second)));
      signal.throwIfAborted();
      await breathe();
    }
    onProgress(to / length);
  }
  keep(cleaner.finish());

  const wanted = Math.ceil(length * VOICE_RATE);
  const gain = level.getGain();
  let left = wanted;
  const parts = pieces.map((piece) => {
    const part = Int16Array.from(piece.subarray(0, Math.max(0, left)), (value) => Math.round(limitLoudness(value * gain) * 32_767));
    left -= part.length;
    return part;
  });
  return new Blob([makeHeader(wanted - Math.max(0, left)), ...parts], { type: 'audio/wav' });
};
