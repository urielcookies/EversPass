import { clamp, maxBy, mean, orderBy, range, sum } from 'lodash-es';
import { AudioBufferSink, type InputAudioTrack } from 'mediabunny';
import type { Beats } from './types';

/** Lower than most sound is recorded, because beats don't need more. */
const TARGET_RATE = 22_050;
const WINDOW = 512;
/** Listens this many times a second. */
const LOOKS_PER_SECOND = 100;
const BANDS = 32;
const LOWEST = 30;
const HIGHEST = 10_000;
/** Below this is mostly the kick drum and the bass, which usually start a bar. */
const DEEP = 150;
/** A kick drum clicks first and gets deep right after. In looks. */
const DEEP_REACH = 8;
/** Songs this long are more likely something else, like a podcast. In seconds. */
const LONGEST_SONG = 20 * 60;
const SHORTEST_SONG = 5;

const SLOWEST = 55;
const FASTEST = 200;
/** People feel most songs near this tempo, so half and double of it lose. */
const USUAL = 120;
const TEMPO_SPREAD = 0.9;
/** How much beats like to stay evenly apart. */
const TIGHTNESS = 100;
const BEATS_PER_BAR = 4;

/** An attack is heard a little before the window around it is full. In seconds. */
const EARLY = 0.003;
/** How clear beats have to be: how much louder they start than everything else, and how evenly they repeat. */
const CLEAR_ATTACK = 1.1;
const CLEAR_REPEAT = 0.15;
/** The tempo comes from the middle of a song, which is quicker than all of it. In seconds. */
const MIDDLE = 90;

const window = Float32Array.from({ length: WINDOW }, (_, index) => 0.5 - 0.5 * Math.cos((2 * Math.PI * index) / WINDOW));

/** Splits sound into its frequencies, in place. */
export const splitSound = (real: Float32Array, imaginary: Float32Array): void => {
  const { length } = real;
  for (let index = 1, other = 0; index < length; index += 1) {
    let bit = length >> 1;
    for (; other & bit; bit >>= 1) {
      other ^= bit;
    }
    other ^= bit;
    if (index < other) {
      [real[index], real[other]] = [real[other], real[index]];
      [imaginary[index], imaginary[other]] = [imaginary[other], imaginary[index]];
    }
  }
  for (let size = 2; size <= length; size *= 2) {
    const half = size / 2;
    for (let step = 0; step < half; step += 1) {
      const angle = (-2 * Math.PI * step) / size;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      for (let first = step; first < length; first += size) {
        const second = first + half;
        const r = real[second] * cos - imaginary[second] * sin;
        const i = real[second] * sin + imaginary[second] * cos;
        real[second] = real[first] - r;
        imaginary[second] = imaginary[first] - i;
        real[first] += r;
        imaginary[first] += i;
      }
    }
  }
};

/** How strongly new sounds begin at each moment, over all frequencies and only in the deep ones. */
interface Attacks {
  all: number[];
  deep: number[];
  perSecond: number;
}

/** Takes sound piece by piece, so a whole song never has to be in memory. */
class Listener {
  readonly attacks: Attacks;
  private readonly every: number;
  private readonly hop: number;
  private readonly edges: number[];
  private readonly held = new Float32Array(WINDOW);
  private readonly real = new Float32Array(WINDOW);
  private readonly imaginary = new Float32Array(WINDOW);
  private readonly deepest: number;
  private before: Float32Array | null = null;
  private beforeDeep = 0;
  private count = 0;
  private total = 0;
  private added = 0;

  constructor(rate: number) {
    this.every = Math.max(1, Math.round(rate / TARGET_RATE));
    const slower = rate / this.every;
    this.hop = Math.round(slower / LOOKS_PER_SECOND);
    this.attacks = { all: [], deep: [], perSecond: slower / this.hop };
    this.deepest = Math.ceil((DEEP * WINDOW) / slower);
    const highest = Math.min(HIGHEST, slower / 2);
    this.edges = range(BANDS + 1).map((band) => Math.max(band + 1, Math.round((LOWEST * (highest / LOWEST) ** (band / BANDS) * WINDOW) / slower)));
  }

  hear(channels: Float32Array[]): void {
    const { length } = channels[0];
    for (let index = 0; index < length; index += 1) {
      for (const samples of channels) {
        this.total += samples[index];
      }
      this.added += 1;
      if (this.added === this.every) {
        this.held[this.count] = this.total / (this.every * channels.length);
        this.count += 1;
        this.total = 0;
        this.added = 0;
        if (this.count === WINDOW) {
          this.look();
          this.held.copyWithin(0, this.hop);
          this.count -= this.hop;
        }
      }
    }
  }

  private look(): void {
    for (let index = 0; index < WINDOW; index += 1) {
      this.real[index] = this.held[index] * window[index];
    }
    this.imaginary.fill(0);
    splitSound(this.real, this.imaginary);
    const levels = Float32Array.from({ length: BANDS }, (_, band) => {
      let energy = 0;
      const to = Math.max(this.edges[band + 1], this.edges[band] + 1);
      for (let bin = this.edges[band]; bin < to; bin += 1) {
        energy += this.real[bin] ** 2 + this.imaginary[bin] ** 2;
      }
      return Math.log1p(100 * Math.sqrt(energy / (to - this.edges[band])));
    });
    const { before } = this;
    const louder = before ? levels.map((level, band) => Math.max(0, level - before[band])) : levels.fill(0);
    this.attacks.all.push(sum(louder) / BANDS);
    const deep = Math.hypot(...this.real.subarray(1, this.deepest + 1), ...this.imaginary.subarray(1, this.deepest + 1));
    this.attacks.deep.push(Math.max(0, deep - this.beforeDeep));
    this.beforeDeep = deep;
    this.before = levels;
  }
}

/** Takes out what changes slowly, and makes loud and quiet songs alike. */
const even = (values: number[], perSecond: number): Float32Array => {
  const reach = Math.round(perSecond * 0.5);
  const result = new Float32Array(values.length);
  let total = sum(values.slice(0, reach));
  for (let index = 0; index < values.length; index += 1) {
    total += (values[index + reach] ?? 0) - (values[index - reach - 1] ?? 0);
    const count = Math.min(values.length - 1, index + reach) - Math.max(0, index - reach) + 1;
    result[index] = Math.max(0, values[index] - total / count);
  }
  const size = Math.sqrt(mean(result.map((value) => value ** 2))) || 1;
  return result.map((value) => Math.min(6, value / size));
};

/** How well the song matches itself, moved by this many looks. */
const compare = (attacks: Float32Array, lag: number): number => {
  let total = 0;
  for (let index = lag; index < attacks.length; index += 1) {
    total += attacks[index] * attacks[index - lag];
  }
  return total / Math.max(1, attacks.length - lag);
};

/** How natural a tempo is, for songs that could be counted in several ways. */
const prefer = (gap: number, perSecond: number): number => {
  const perMinute = (60 * perSecond) / gap;
  return perMinute < SLOWEST || perMinute > FASTEST ? 0 : Math.exp(-0.5 * (Math.log2(perMinute / USUAL) / TEMPO_SPREAD) ** 2);
};

/** Nearly every song repeats after this many beats. */
const REPEATS = [1, 2, 4, 8];

/** How clearly a song repeats, with this many looks between two beats. */
const createRepeats = (attacks: Float32Array): ((gap: number) => number) => {
  const known = new Map<number, number>();
  const at = (lag: number): number => {
    const value = known.get(lag) ?? compare(attacks, lag);
    known.set(lag, value);
    return value;
  };
  const base = mean(attacks) ** 2;
  const whole = Math.max(1e-6, compare(attacks, 0) - base);
  const isAlike = (looks: number): number => {
    const lag = Math.round(looks);
    return Math.max(0, Math.max(...range(-1, 2).map((near) => at(lag + near))) - base) / whole;
  };
  return (gap) => {
    // Beats split in halves much more often than in thirds. The other way around, it counts three for every two
    const halves = clamp(1 + isAlike(gap / 2) - isAlike(gap / 3), 0.4, 1.6);
    return mean(REPEATS.map((times) => isAlike(gap * times))) * halves;
  };
};

/** Moves a gap to where the song repeats best over many beats, which is more exact than one. */
const tune = (gap: number, repeats: (gap: number) => number): number =>
  maxBy(range(-10, 11).map((step) => gap * (1 + step * 0.002)), (near) => repeats(near) - Math.abs(near - gap) * 1e-4) ?? gap;

/** The row of evenly spaced moments that hits the strongest attacks. */
const follow = (attacks: Float32Array, gap: number): number[] => {
  const scores = new Float32Array(attacks.length);
  const from = new Int32Array(attacks.length).fill(-1);
  const [nearest, farthest] = [Math.round(gap / 2), Math.round(gap * 2)];
  const costs = range(farthest + 1).map((back) => (back < nearest ? Infinity : TIGHTNESS * Math.log(back / gap) ** 2));
  for (let index = 0; index < attacks.length; index += 1) {
    let best = 0;
    for (let back = nearest; back <= farthest && back <= index; back += 1) {
      const score = scores[index - back] - costs[back];
      if (score > best) {
        best = score;
        from[index] = index - back;
      }
    }
    scores[index] = attacks[index] + best;
  }
  const lastOnes = range(Math.max(0, attacks.length - farthest), attacks.length);
  const beats: number[] = [];
  for (let index = maxBy(lastOnes, (place) => scores[place]) ?? -1; index >= 0; index = from[index]) {
    beats.push(index);
  }
  return beats.reverse();
};

/** The exact top of an attack, between two looks. */
const sharpen = (attacks: Float32Array, index: number): number => {
  const place = maxBy(range(Math.max(1, index - 2), Math.min(attacks.length - 1, index + 3)), (near) => attacks[near]) ?? index;
  const [left, middle, right] = [attacks[place - 1], attacks[place], attacks[place + 1]];
  const bend = left - 2 * middle + right;
  return middle > 0.5 && bend < 0 ? place + clamp((0.5 * (left - right)) / bend, -0.5, 0.5) : index;
};

/** For sounds without a beat, or where nobody could find one. */
export const NO_BEATS: Beats = { times: [], firstBar: 0, perMinute: 0, isClear: false };

/** The loudest moment around a look. */
const listenAt = (values: ArrayLike<number>, look: number, reach = 2): number =>
  Math.max(...range(look - 2, look + reach + 1).map((near) => values[near] ?? 0));

/** How many of the likeliest tempos to follow through the whole song. */
const TRIES = 8;

/** Lets the page do something else for a moment, so it never freezes. */
const rest = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/** Looks between two beats. */
const findGap = async (attacks: Float32Array, perSecond: number): Promise<{ gap: number; repeat: number } | undefined> => {
  const repeats = createRepeats(attacks);
  const gaps = range(Math.floor((60 * perSecond) / FASTEST), Math.ceil((60 * perSecond) / SLOWEST) + 1, 0.5);
  const rates: number[] = [];
  for (const [index, gap] of gaps.entries()) {
    rates.push(repeats(gap) * prefer(gap, perSecond));
    if (index % 20 === 0) {
      await rest();
    }
  }
  const tops = range(1, gaps.length).filter((index) => rates[index] >= rates[index - 1] && rates[index] > (rates[index + 1] ?? 0));
  const ways: { gap: number; repeat: number; score: number }[] = [];
  for (const index of orderBy(tops, (top) => rates[top], 'desc').slice(0, TRIES)) {
    const gap = tune(gaps[index], repeats);
    // Counting wrong hits the loud drums only now and then
    const attack = mean(follow(attacks, gap).map((beat) => listenAt(attacks, beat)));
    const repeat = repeats(gap);
    ways.push({ gap, repeat, score: attack * repeat * prefer(gap, perSecond) });
    await rest();
  }
  return maxBy(ways, 'score');
};

const describe = async ({ all, deep, perSecond }: Attacks, first: number): Promise<Beats> => {
  const attacks = even(all, perSecond);
  const reach = Math.round((MIDDLE * perSecond) / 2);
  const middle = Math.floor(attacks.length / 2);
  const found = await findGap(attacks.subarray(Math.max(0, middle - reach), middle + reach), perSecond);
  if (!found) {
    return NO_BEATS;
  }
  const { gap, repeat } = found;
  const beats = follow(attacks, gap);
  const attack = mean(beats.map((beat) => listenAt(attacks, beat)));
  const bar = maxBy(range(BEATS_PER_BAR), (start) => mean(beats.filter((_, index) => index % BEATS_PER_BAR === start).map((beat) => listenAt(deep, beat, DEEP_REACH)))) ?? 0;
  return {
    times: beats.map((beat) => Math.max(0, first + sharpen(attacks, beat) / perSecond)),
    firstBar: bar,
    perMinute: Math.round((60 * perSecond) / gap),
    isClear: beats.length > BEATS_PER_BAR * 2 && attack >= CLEAR_ATTACK && repeat >= CLEAR_REPEAT,
  };
};

/** Finds the beats of a song. Times are in seconds into the file. */
export const findBeats = async (track: InputAudioTrack, seconds: number, wait: () => Promise<void>): Promise<Beats> => {
  if (seconds < SHORTEST_SONG || seconds > LONGEST_SONG) {
    return NO_BEATS;
  }
  let listener: Listener | null = null;
  let first = 0;
  for await (const { buffer, timestamp } of new AudioBufferSink(track).buffers()) {
    await wait();
    if (!listener) {
      listener = new Listener(buffer.sampleRate);
      // The middle of the first window
      first = timestamp + (WINDOW * Math.max(1, Math.round(buffer.sampleRate / TARGET_RATE))) / 2 / buffer.sampleRate + EARLY;
    }
    listener.hear(range(Math.min(2, buffer.numberOfChannels)).map((channel) => buffer.getChannelData(channel)));
  }
  return listener ? describe(listener.attacks, first) : NO_BEATS;
};
