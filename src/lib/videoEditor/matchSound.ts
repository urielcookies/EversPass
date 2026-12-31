import { clamp } from 'lodash-es';
import { splitSound } from './beats';

/** What every sound is turned into before it's compared. */
export const MATCH_RATE = 16_000;
/** How much is listened to for one look, and how far apart two looks are. In samples. */
export const LOOK = 512;
export const STEP = 160;
const LOOKS_PER_SECOND = MATCH_RATE / STEP;
const BANDS = 12;
const LOWEST = 120;
const HIGHEST = 7000;
/** How far back a change is measured. In looks. */
const BACK = 2;
/** A single very loud bang shouldn't decide everything. */
const STRONGEST = 4;
/** Two recordings have to share at least this much. In seconds. */
const SHORTEST = 3;
/** The best place has to stand out this much from all others, and be this much better than the second best. */
const CLEAR = 9;
const BETTER = 1.6;
/** Closer than this, it's still the same place. In looks. */
const NEAR = 25;

const window = Float32Array.from({ length: LOOK }, (_, index) => 0.5 - 0.5 * Math.cos((2 * Math.PI * index) / LOOK));
const EDGES = Array.from({ length: BANDS + 1 }, (_, band) => Math.round((LOWEST * (HIGHEST / LOWEST) ** (band / BANDS) * LOOK) / MATCH_RATE));

/** How loud a sound is in each band at every look, one look after the other. */
export type Loudness = Float32Array;

export const measureLoudness = (sound: Float32Array): Loudness => {
  const looks = Math.max(0, Math.floor((sound.length - LOOK) / STEP) + 1);
  const result = new Float32Array(looks * BANDS);
  const real = new Float32Array(LOOK);
  const imaginary = new Float32Array(LOOK);
  for (let look = 0; look < looks; look += 1) {
    for (let index = 0; index < LOOK; index += 1) {
      real[index] = sound[look * STEP + index] * window[index];
    }
    imaginary.fill(0);
    splitSound(real, imaginary);
    for (let band = 0; band < BANDS; band += 1) {
      let energy = 0;
      const to = Math.max(EDGES[band + 1], EDGES[band] + 1);
      for (let bin = EDGES[band]; bin < to; bin += 1) {
        energy += real[bin] ** 2 + imaginary[bin] ** 2;
      }
      result[look * BANDS + band] = Math.log(energy / (to - EDGES[band]) + 1e-7);
    }
  }
  return result;
};

/** How much louder one band gets at each look, so it doesn't matter how loud a recording is. */
const getChanges = (loudness: Loudness, band: number, length: number): Float32Array => {
  const looks = loudness.length / BANDS;
  const changes = new Float32Array(length);
  let total = 0;
  for (let look = BACK; look < looks; look += 1) {
    const change = Math.max(0, loudness[look * BANDS + band] - loudness[(look - BACK) * BANDS + band]);
    changes[look] = change;
    total += change;
  }
  const middle = total / Math.max(1, looks);
  let spread = 0;
  for (let look = 0; look < looks; look += 1) {
    changes[look] -= middle;
    spread += changes[look] ** 2;
  }
  const size = Math.sqrt(spread / Math.max(1, looks)) || 1;
  for (let look = 0; look < looks; look += 1) {
    changes[look] = clamp(changes[look] / size, -STRONGEST, STRONGEST);
  }
  return changes;
};

export interface SoundMatch {
  /** Where the second sound begins in the first one, in seconds. Less than zero when it began earlier. */
  at: number;
  isSure: boolean;
  /** How much the place stands out, and how much better it is than the second best. */
  clear: number;
  better: number;
}

/** Lets the page do something else for a moment, so it never freezes. */
const rest = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/** Finds where two recordings of the same moment fit. */
export const matchSounds = async (first: Loudness, second: Loudness): Promise<SoundMatch | null> => {
  const [firstLooks, secondLooks] = [first.length / BANDS, second.length / BANDS];
  const shortest = SHORTEST * LOOKS_PER_SECOND;
  if (Math.min(firstLooks, secondLooks) < shortest) {
    return null;
  }
  const size = 2 ** Math.ceil(Math.log2(firstLooks + secondLooks));
  const sumReal = new Float32Array(size);
  const sumImaginary = new Float32Array(size);
  for (let band = 0; band < BANDS; band += 1) {
    await rest();
    // Both at once: the first one is the real part, and the second one the other
    const real = getChanges(first, band, size);
    const imaginary = getChanges(second, band, size);
    splitSound(real, imaginary);
    for (let index = 0; index < size; index += 1) {
      const mirror = (size - index) % size;
      const aReal = (real[index] + real[mirror]) / 2;
      const aImaginary = (imaginary[index] - imaginary[mirror]) / 2;
      const bReal = (imaginary[index] + imaginary[mirror]) / 2;
      const bImaginary = (real[mirror] - real[index]) / 2;
      sumReal[index] += aReal * bReal + aImaginary * bImaginary;
      // The other way around, because splitting it again then goes back to times
      sumImaginary[index] -= aImaginary * bReal - aReal * bImaginary;
    }
  }
  splitSound(sumReal, sumImaginary);

  const [from, to] = [Math.ceil(shortest - secondLooks), Math.floor(firstLooks - shortest)];
  const scores = new Float32Array(to - from + 1);
  let spread = 0;
  let best = 0;
  for (let index = 0; index < scores.length; index += 1) {
    const place = index + from;
    const shared = Math.min(firstLooks, place + secondLooks) - Math.max(0, place);
    scores[index] = sumReal[(place + size) % size] / Math.sqrt(shared);
    spread += scores[index] ** 2;
    best = scores[index] > scores[best] ? index : best;
  }
  const usual = Math.sqrt(spread / scores.length) || 1;
  const next = scores.reduce((highest, score, index) => (Math.abs(index - best) > NEAR ? Math.max(highest, score) : highest), 0);
  const [left, middle, right] = [scores[best - 1] ?? 0, scores[best], scores[best + 1] ?? 0];
  const bend = left - 2 * middle + right;
  const exact = bend < 0 ? clamp((0.5 * (left - right)) / bend, -0.5, 0.5) : 0;
  const clear = middle / usual;
  const better = middle / Math.max(next, 1e-6);
  return { at: (best + from + exact) / LOOKS_PER_SECOND, isSure: clear >= CLEAR && better >= BETTER, clear, better };
};
