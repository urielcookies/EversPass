import { clamp, mean, minBy, orderBy, range, sum } from 'lodash-es';
import { AudioBufferSink, type InputAudioTrack } from 'mediabunny';
import { splitSound } from './beats';
import type { Beats } from './types';

/** Enough to tell melodies apart, and light enough for a whole song. */
const RATE = 11_025;
const WINDOW = 2048;
const LOWEST_NOTE = 65;
const HIGHEST_NOTE = 2_100;
const NOTES = 12;
const BANDS = 10;
/** The notes matter most, because a wrong one is what people hear. */
const BAND_WEIGHT = 0.55;
/** A join has to match for this many beats before and after it. */
const BEFORE = 4;
const AFTER = 8;
const BEATS_PER_BAR = 4;
const SHORTEST_CUT = 8;
/** How much two places can differ, compared with one beat and the next in the same song. */
const STRICT = 0.62;
const MOST_CANDIDATES = 400;
const MOST_PLANS = 12;
/** How far from the wanted length is still fine, as a part of it. */
const CLOSE_ENOUGH = 0.06;
/** Moves a join a little, so the sound waves on both sides line up. In seconds. */
const NUDGE = 0.012;

/** The song jumps from one moment to a later one. In seconds into the file. */
export interface SongJoin {
  from: number;
  to: number;
}

export interface SongPlan {
  joins: SongJoin[];
  /** How long the song is afterward, in seconds. */
  length: number;
  /** How different the two sides of its worst join are. Zero is the same. */
  difference: number;
}

const readSound = async (track: InputAudioTrack): Promise<{ samples: Float32Array; rate: number; first: number }> => {
  const parts: Float32Array[] = [];
  let every = 1;
  let rate = RATE;
  let first = 0;
  let left = 0;
  let total = 0;
  for await (const { buffer, timestamp } of new AudioBufferSink(track).buffers()) {
    if (parts.length === 0) {
      every = Math.max(1, Math.round(buffer.sampleRate / RATE));
      rate = buffer.sampleRate / every;
      first = timestamp;
    }
    const channels = range(Math.min(2, buffer.numberOfChannels)).map((channel) => buffer.getChannelData(channel));
    const part = new Float32Array(Math.floor((buffer.length + left) / every));
    let place = 0;
    for (let index = 0; index < buffer.length; index += 1) {
      for (const channel of channels) {
        total += channel[index];
      }
      left += 1;
      if (left === every) {
        part[place] = total / (every * channels.length);
        place += 1;
        left = 0;
        total = 0;
      }
    }
    parts.push(part);
  }
  const samples = new Float32Array(sum(parts.map(({ length }) => length)));
  let at = 0;
  parts.forEach((part) => {
    samples.set(part, at);
    at += part.length;
  });
  return { samples, rate, first };
};

/** Which notes play and how the sound is spread, from one moment on. */
const describeMoment = (samples: Float32Array, start: number, rate: number): number[] => {
  const real = new Float32Array(WINDOW);
  const imaginary = new Float32Array(WINDOW);
  for (let index = 0; index < WINDOW; index += 1) {
    real[index] = (samples[start + index] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * index) / WINDOW));
  }
  splitSound(real, imaginary);
  const notes = new Array<number>(NOTES).fill(0);
  const bands = new Array<number>(BANDS).fill(0);
  for (let bin = 2; bin < WINDOW / 2; bin += 1) {
    const frequency = (bin * rate) / WINDOW;
    const level = Math.hypot(real[bin], imaginary[bin]);
    if (frequency >= LOWEST_NOTE && frequency <= HIGHEST_NOTE) {
      notes[((Math.round(12 * Math.log2(frequency / 440)) % NOTES) + NOTES) % NOTES] += level;
    }
    bands[Math.min(BANDS - 1, Math.floor((BANDS * Math.log2(bin)) / Math.log2(WINDOW / 2)))] += level;
  }
  const size = Math.hypot(...notes) || 1;
  return [...notes.map((note) => note / size), ...bands.map((band) => (Math.log1p(band) / 4) * BAND_WEIGHT)];
};

const compare = (one: number[], other: number[]): number => {
  let total = 0;
  for (let index = 0; index < one.length; index += 1) {
    total += (one[index] - other[index]) ** 2;
  }
  return Math.sqrt(total);
};

const rest = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/** Where the waves on both sides fit best. */
const lineUp = (samples: Float32Array, rate: number, from: number, to: number): number => {
  const reach = Math.round(NUDGE * rate);
  const length = Math.round(0.08 * rate);
  const best = minBy(range(-reach, reach + 1), (shift) => {
    let total = 0;
    for (let index = -length; index < length; index += 1) {
      total += ((samples[from + index] ?? 0) - (samples[to + shift + index] ?? 0)) ** 2;
    }
    return total;
  });
  return (best ?? 0) / rate;
};

/**
 * Finds ways to make a song shorter, the best first. Every join goes from one beat to another that sounds
 * nearly the same, in the same place of a bar. The list is empty when the song has no such places.
 */
export const findShorterSongs = async (track: InputAudioTrack, { times, firstBar }: Beats, seconds: number, wanted: number): Promise<SongPlan[]> => {
  const { samples, rate, first } = await readSound(track);
  const beats = times.slice(0, -1);
  const moments: number[][] = [];
  for (const [index, time] of beats.entries()) {
    const start = Math.round((time - first) * rate);
    const middle = Math.round(((time + times[index + 1]) / 2 - first) * rate);
    moments.push([...describeMoment(samples, start, rate), ...describeMoment(samples, middle, rate)]);
    if (index % 40 === 0) {
      await rest();
    }
  }
  const usual = mean(range(1, moments.length).map((index) => compare(moments[index - 1], moments[index]))) || 1;

  /** The beats right at the join count the most. */
  const weights = range(-BEFORE, AFTER).map((step) => (step >= -1 && step <= 2 ? 2 : 1));
  const whole = sum(weights);
  const joins: { from: number; to: number; difference: number; removed: number }[] = [];
  for (let from = BEFORE; from < beats.length - AFTER; from += 1) {
    if ((from - firstBar) % BEATS_PER_BAR !== 0) {
      continue;
    }
    for (let to = from + SHORTEST_CUT; to < beats.length - AFTER; to += BEATS_PER_BAR) {
      const difference = sum(weights.map((weight, index) => weight * compare(moments[from + index - BEFORE], moments[to + index - BEFORE]))) / whole / usual;
      if (difference <= STRICT) {
        joins.push({ from, to, difference, removed: beats[to] - beats[from] });
      }
    }
    if (from % 20 === 0) {
      await rest();
    }
  }

  const toRemove = seconds - wanted;
  const slack = wanted * CLOSE_ENOUGH;
  const isClose = (removed: number) => Math.abs(removed - toRemove) <= slack;
  const judge = (difference: number, removed: number) => difference + (0.15 * Math.abs(removed - toRemove)) / slack;
  const candidates = orderBy(joins, 'difference').slice(0, MOST_CANDIDATES);
  const single = joins.filter(({ removed }) => isClose(removed)).map((join) => ({ joins: [join], difference: join.difference, removed: join.removed }));
  const double = candidates.flatMap((one, index) =>
    candidates
      .slice(index + 1)
      .filter((other) => isClose(one.removed + other.removed) && (one.to + SHORTEST_CUT <= other.from || other.to + SHORTEST_CUT <= one.from))
      // Two joins have to be better than one, since each could be heard
      .map((other) => ({ joins: orderBy([one, other], 'from'), difference: Math.max(one.difference, other.difference) + 0.06, removed: one.removed + other.removed })),
  );

  const plans: SongPlan[] = [];
  const used: number[] = [];
  for (const plan of orderBy([...single, ...double], ({ difference, removed }) => judge(difference, removed))) {
    const [{ from }] = plan.joins;
    // Another spot should really be somewhere else
    if (used.some((other) => Math.abs(other - from) < BEATS_PER_BAR * 2)) {
      continue;
    }
    used.push(from);
    const lined = plan.joins.map(({ from: one, to: other }): SongJoin => {
      const [leaves, comes] = [beats[one], beats[other]];
      const shift = lineUp(samples, rate, Math.round((leaves - first) * rate), Math.round((comes - first) * rate));
      return { from: leaves, to: clamp(comes + shift, 0, seconds) };
    });
    plans.push({ joins: lined, difference: plan.difference, length: seconds - sum(lined.map((join) => join.to - join.from)) });
    if (plans.length === MOST_PLANS) {
      break;
    }
  }
  return plans;
};
