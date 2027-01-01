import { chunk, clamp, maxBy, mean, orderBy, range, sum } from 'lodash-es';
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
/** How sure it has to be which part of a beat is the beat. Everything else would cut beside it. */
const CLEAR_PLACE = 0.85;

/** Kick and bass, low drums, snare and voices, cymbals. Where each group ends, in Hz. */
const GROUP_ENDS = [150, 700, 4000];
const GROUPS = GROUP_ENDS.length + 1;
/** Places inside a beat that are tried, and the ones where drums usually play. */
const PLACES = 12;
const STEPS = 4;
/** An even row that hits this much of what the best beats hit means the tempo never changes. */
const STEADY = 0.75;
/** How many beats to try before the page gets a moment. */
const ROWS_AT_ONCE = 10_000;
/** How far the exact tempo can be from the first guess. */
const TEMPO_REACH = 0.01;
/**
 * How much louder or quieter each group usually gets on each sixteenth of a bar, starting at its first beat.
 * Three common ways to play drums, 16 rows each. Learned from 1,600 mixes of drum, bass and chord loops,
 * where the beats were known.
 */
const BAR_PATTERNS = chunk([
  [0.89, 0.26, 0.25, 0.9],
  [-0.57, -0.24, 0.06, 0.05],
  [-0.66, -0.01, 0.16, -0.02],
  [0.54, 0, 0.61, -0.25],
  [0.43, -0.56, 0.83, -0.05],
  [0.38, -0.01, 0.28, -0.13],
  [0.03, 0.12, 0.07, 0.55],
  [0.22, -0.21, 0.46, 0.07],
  [0.31, -0.08, -0.21, -0.24],
  [-0.1, 0.4, 0.55, 0.2],
  [0.33, 0.46, 0.62, 0.82],
  [0.53, -0.04, 0.15, 0.53],
  [-0.19, 0.59, 1.04, 0.13],
  [-0.18, 0.06, -0.58, 0.27],
  [-0.17, -0.1, -0.23, 0.47],
  [0, -0.19, 0.04, 0.36],
  [-0.09, 0.05, -0.18, -0.59],
  [-0.01, -0.19, -0.26, -0.2],
  [-0.35, -0.36, -0.58, -0.82],
  [0.07, -0.13, -0.55, -0.48],
  [-0.23, 0.16, 0.22, 0.06],
  [-0.06, 0.2, 0.09, 0.17],
  [-0.35, -0.21, -0.26, -0.23],
  [-0.43, -0.21, -0.52, -0.52],
  [-0.34, 0.02, -0.34, -0.63],
  [-0.29, -0.22, -0.24, -0.19],
  [-0.52, -0.36, -0.59, -0.75],
  [-0.49, -0.14, -0.48, -0.44],
  [-0.45, -0.31, -0.35, -0.36],
  [-0.06, -0.02, -0.25, -0.26],
  [-0.2, -0.19, -0.45, -0.7],
  [0.14, 0.03, -0.27, -0.32],
  [1.55, -0.08, 0.22, -0.19],
  [-0.58, 0.17, -0.43, -0.1],
  [-0.52, 0.34, 0.23, 0.41],
  [-0.32, -0.19, 0.56, 0.35],
  [-0.35, 0.63, 1.04, 0.81],
  [-0.55, 0.48, -0.31, -0.26],
  [0.19, -0.09, -0.13, 0.43],
  [0.06, 0.4, -0.18, 0.1],
  [0.01, -0.51, 0.3, 0.75],
  [-0.09, 0.04, 0.02, 0.44],
  [0.07, 0.1, 0.09, 0.32],
  [0, 0.06, 0.25, 0.36],
  [0.07, 0.45, 0.99, 0.21],
  [0.31, 0.64, -0.75, 0.31],
  [0.17, 0.36, 0, 0.28],
  [-0.09, 0.31, -0.1, 0.16],
], BEATS_PER_BAR * STEPS);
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

/** How strongly new sounds begin at each moment, over all frequencies and in each group of them. */
interface Attacks {
  all: number[];
  groups: number[][];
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
  private readonly groupOf: number[];
  private before: Float32Array | null = null;
  private count = 0;
  private total = 0;
  private added = 0;

  constructor(rate: number) {
    this.every = Math.max(1, Math.round(rate / TARGET_RATE));
    const slower = rate / this.every;
    this.hop = Math.round(slower / LOOKS_PER_SECOND);
    this.attacks = { all: [], groups: range(GROUPS).map(() => []), perSecond: slower / this.hop };
    const highest = Math.min(HIGHEST, slower / 2);
    this.groupOf = range(BANDS).map((band) => GROUP_ENDS.filter((end) => LOWEST * (highest / LOWEST) ** ((band + 0.5) / BANDS) >= end).length);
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
    this.attacks.groups.forEach((values, group) => values.push(mean(Array.from(louder).filter((_, band) => this.groupOf[band] === group))));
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
  Math.max(...range(look - reach, look + reach + 1).map((near) => values[near] ?? 0));

/** Lets the page do something else for a moment, so it never freezes. */
const rest = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * One even row of beats for the whole song, when its tempo never changes. Following single attacks
 * jumps between drums that are nearly as loud, and a row can't.
 */
const findRow = async (attacks: Float32Array, followed: number[], gap: number): Promise<number[] | undefined> => {
  const from = followed[0];
  const count = followed.length;
  const fine = 1 / count;
  const listen = (start: number, apart: number): number => {
    let total = 0;
    for (let index = 0; index < count; index += 1) {
      const look = Math.round(start + index * apart);
      total += Math.max(attacks[look - 1] ?? 0, attacks[look] ?? 0, attacks[look + 1] ?? 0);
    }
    return total / count;
  };
  let best = { start: from, apart: gap, level: 0 };
  let heard = 0;
  for (let apart = gap * (1 - TEMPO_REACH); apart <= gap * (1 + TEMPO_REACH); apart += fine) {
    heard += count;
    if (heard > ROWS_AT_ONCE) {
      heard = 0;
      await rest();
    }
    for (let start = from - gap / 2; start < from + gap / 2; start += 1) {
      const level = listen(start, apart);
      if (level > best.level) {
        best = { start, apart, level };
      }
    }
  }
  const usual = mean(followed.map((beat) => listenAt(attacks, beat, 1)));
  return best.level >= usual * STEADY ? range(count).map((index) => best.start + index * best.apart) : undefined;
};

/** A moment between two beats, also after the last one. */
const goTo = (beats: number[], index: number, place: number): number => {
  const last = beats.length - 1;
  const gap = index < last ? beats[index + 1] - beats[index] : beats[last] - beats[last - 1];
  return beats[index] + gap * place;
};

/**
 * Evenly spaced moments can all sit between the beats, for example on every second hi-hat. Drums play
 * nearly the same pattern in every bar, so this turns the bar until it fits, and says how sure that is.
 */
const findBar = (beats: number[], groups: Float32Array[]): { turn: number; sure: number } => {
  const places = BEATS_PER_BAR * PLACES;
  const levels = groups.map((values) => {
    const totals = range(places).map((place) => {
      const heard = range(Math.floor(place / PLACES), beats.length, BEATS_PER_BAR).map((index) => listenAt(values, Math.round(goTo(beats, index, (place % PLACES) / PLACES)), 1));
      return Math.sqrt(mean(heard) || 0);
    });
    const usual = mean(totals) + 1e-3;
    return totals.map((total) => total / usual - 1);
  });
  const scores = BAR_PATTERNS.map((steps) =>
    range(places).map((turn) => sum(steps.flatMap((weights, step) => weights.map((weight, group) => weight * levels[group][(turn + (step * PLACES) / STEPS) % places])))),
  );
  const best = Math.max(...scores.flat());
  const chances = range(places).map((turn) => sum(scores.map((pattern) => Math.exp(pattern[turn] - best))));
  const all = sum(chances);
  const perPlace = range(PLACES).map((place) => sum(range(BEATS_PER_BAR).map((beat) => chances[beat * PLACES + place])) / all);
  const place = maxBy(range(PLACES), (index) => perPlace[index]) ?? 0;
  const beat = maxBy(range(BEATS_PER_BAR), (index) => chances[index * PLACES + place]) ?? 0;
  return { turn: beat * PLACES + place, sure: sum([-1, 0, 1].map((near) => perPlace[(place + near + PLACES) % PLACES])) };
};

/** How many of the likeliest tempos to follow through the whole song. */
const TRIES = 8;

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

const describe = async ({ all, groups, perSecond }: Attacks, first: number): Promise<Beats> => {
  const attacks = even(all, perSecond);
  const reach = Math.round((MIDDLE * perSecond) / 2);
  const middle = Math.floor(attacks.length / 2);
  const found = await findGap(attacks.subarray(Math.max(0, middle - reach), middle + reach), perSecond);
  if (!found) {
    return NO_BEATS;
  }
  const { gap, repeat } = found;
  const followed = follow(attacks, gap);
  if (followed.length <= BEATS_PER_BAR * 2) {
    return NO_BEATS;
  }
  const attack = mean(followed.map((beat) => listenAt(attacks, beat)));
  const row = await findRow(attacks, followed, gap);
  const beats = row ?? followed;
  const { turn, sure } = findBar(beats, groups.map((values) => even(values, perSecond)));
  const place = (turn % PLACES) / PLACES;
  // The closer way, so no beat gets lost at the start
  const isBack = place > 0.5;
  const moved = beats.map((beat, index) => (isBack ? beat - (goTo(beats, index, 1) - goTo(beats, index, place)) : goTo(beats, index, place)));
  const times = moved.map((beat) => first + (row ? beat : sharpen(attacks, Math.round(beat))) / perSecond);
  const early = times.filter((time) => time < 0).length;
  return {
    times: times.slice(early),
    firstBar: (Math.floor(turn / PLACES) + (isBack ? 1 : 0) + BEATS_PER_BAR - (early % BEATS_PER_BAR)) % BEATS_PER_BAR,
    perMinute: Math.round((60 * perSecond) / gap),
    isClear: attack >= CLEAR_ATTACK && repeat >= CLEAR_REPEAT && sure >= CLEAR_PLACE,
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
