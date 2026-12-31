import type { InputAudioTrack } from 'mediabunny';
import { readSound } from './listen';
import { LOOK, MATCH_RATE, measureLoudness, STEP, type Loudness } from './matchSound';
import { toSeconds, type Clip } from './types';

/** Files up to this long are listened to from start to end, because what fits can be in a part that was cut away. In seconds. */
const LONGEST = 30 * 60;
/** Short enough that the page never freezes in between. In seconds. */
const PIECE = 10;

export interface HeardFile {
  loudness: Loudness;
  /** Where in the file it begins, in seconds. */
  from: number;
}

interface HearOptions {
  signal: AbortSignal;
  onProgress: (done: number) => void;
}

/** The part of a file that is listened to, in seconds. */
export const getHeardPart = ({ offset, duration }: Pick<Clip, 'offset' | 'duration'>, fileLength: number): { from: number; to: number } => {
  const length = toSeconds(fileLength);
  const from = toSeconds(offset);
  return length <= LONGEST ? { from: 0, to: length } : { from, to: Math.min(length, from + Math.min(LONGEST, toSeconds(duration))) };
};

/** Listens to a file piece by piece, so its sound never has to be in memory all at once. */
export const hearFile = async (track: InputAudioTrack, { from, to }: { from: number; to: number }, { signal, onProgress }: HearOptions): Promise<HeardFile> => {
  const pieces: Loudness[] = [];
  // What the last look of a piece needs from the next one
  const more = (LOOK - STEP) / MATCH_RATE;
  for (let start = from; start < to; start += PIECE) {
    const end = Math.min(to, start + PIECE);
    pieces.push(measureLoudness(await readSound({ track, from: start, to: end + more }, signal, MATCH_RATE)));
    onProgress((end - from) / (to - from));
  }
  const loudness = new Float32Array(pieces.reduce((sum, { length }) => sum + length, 0));
  let place = 0;
  for (const piece of pieces) {
    loudness.set(piece, place);
    place += piece.length;
  }
  return { loudness, from };
};
