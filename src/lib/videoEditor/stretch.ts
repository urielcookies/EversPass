import { AudioBufferSink, type InputAudioTrack } from 'mediabunny';
import { getSpan, getSpeed } from './timeline';
import { toSeconds, type Clip } from './types';

/** Slower or faster than this, voices can't be understood, so those clips stay silent. */
export const SLOWEST_SOUND = 0.4;
export const FASTEST_SOUND = 2.5;
export const canSoundAt = (speed: number): boolean => speed >= SLOWEST_SOUND && speed <= FASTEST_SOUND;

/** Sound is cut into pieces this long, and put back together closer or further apart. In seconds. */
const PIECE = 0.044;
/** How far a piece can move, so its waves continue the ones before it. */
const REACH = 0.011;
/** Finding that place in fewer samples is much faster. */
const SKIP = 4;

const mixDown = (channels: readonly Float32Array[]): Float32Array => {
  if (channels.length === 1) {
    return channels[0];
  }
  const mixed = new Float32Array(channels[0].length);
  channels.forEach((channel) => channel.forEach((value, index) => (mixed[index] += value / channels.length)));
  return mixed;
};

/** Makes sound faster or slower and keeps how high it is, so voices stay voices. */
export const stretch = (channels: readonly Float32Array[], sampleRate: number, speed: number): Float32Array[] => {
  const half = Math.round((PIECE * sampleRate) / 2);
  const reach = Math.round(REACH * sampleRate);
  const length = channels[0].length;
  const total = Math.floor(length / speed);
  const mixed = mixDown(channels);
  const results = channels.map(() => new Float32Array(total + half * 2));
  const fade = Float32Array.from({ length: half }, (_, index) => 0.5 - 0.5 * Math.cos((Math.PI * (index + 0.5)) / half));

  /** How well two places sound alike, for the length of an overlap. */
  const compare = (first: number, second: number, skip: number): number => {
    let [alike, power] = [0, 1e-9];
    for (let index = 0; index < half; index += skip) {
      const value = mixed[second + index] ?? 0;
      alike += (mixed[first + index] ?? 0) * value;
      power += value * value;
    }
    return alike / Math.sqrt(power);
  };

  let last = 0;
  for (let step = 0; step * half < total; step += 1) {
    const wanted = Math.round(step * half * speed);
    let best = wanted;
    if (step > 0) {
      const goesOn = last + half;
      let most = -Infinity;
      const look = (from: number, to: number, skip: number) => {
        for (let place = Math.max(0, from); place <= to; place += skip) {
          const alike = compare(goesOn, place, skip);
          if (alike > most) {
            most = alike;
            best = place;
          }
        }
      };
      look(wanted - reach, wanted + reach, SKIP);
      most = -Infinity;
      look(best - SKIP, best + SKIP, 1);
    }
    const at = step * half;
    channels.forEach((channel, number) => {
      const result = results[number];
      for (let index = 0; index < half; index += 1) {
        result[at + index] += (channel[best + index] ?? 0) * (step === 0 ? 1 : fade[index]);
        result[at + half + index] += (channel[best + half + index] ?? 0) * (1 - fade[index]);
      }
    });
    last = best;
  }
  return results.map((result) => result.subarray(0, total));
};

/** Long clips are made in parts of this many seconds on the timeline, always at the same places. */
const PART = 6;
/** How long two parts play together, so nobody hears where they meet. */
const BLEND = 0.03;

export interface SoundPart {
  buffer: AudioBuffer;
  /** Seconds after the clip begins. */
  start: number;
}

/** The sound of a clip at its own speed, and in its own direction, from one time to another, in seconds after the clip begins. */
export const readStretched = async function* (context: BaseAudioContext, audio: InputAudioTrack, clip: Clip, from: number, to: number): AsyncGenerator<SoundPart, void, unknown> {
  const speed = getSpeed(clip);
  const [offset, length, span] = [clip.offset, clip.duration, getSpan(clip)].map(toSeconds);
  for (let number = Math.max(0, Math.floor((from - BLEND) / PART)); number * PART < Math.min(to, length); number += 1) {
    const start = number * PART;
    const end = Math.min(length, start + PART + BLEND);
    // The other way around, a part is as far from the end as it would be from the start
    const [first, last] = clip.isReversed ? [span - end * speed, span - start * speed].map((time) => offset + Math.max(0, time)) : [offset + start * speed, offset + end * speed];
    let channels: Float32Array<ArrayBuffer>[] = [];
    let rate = 0;
    for await (const { buffer, timestamp } of new AudioBufferSink(audio).buffers(first, last)) {
      if (rate === 0) {
        rate = buffer.sampleRate;
        channels = Array.from({ length: Math.min(2, buffer.numberOfChannels) }, () => new Float32Array(Math.ceil((last - first) * rate)));
      }
      const place = Math.round((timestamp - first) * rate);
      channels.forEach((channel, index) => channel.set(buffer.getChannelData(index).subarray(Math.max(0, -place), Math.max(0, channel.length - place)), Math.max(0, Math.min(place, channel.length))));
    }
    if (rate === 0) {
      continue;
    }
    if (clip.isReversed) {
      channels.forEach((channel) => channel.reverse());
    }
    const stretched = speed === 1 ? channels : stretch(channels, rate, speed);
    const buffer = context.createBuffer(stretched.length, Math.max(1, stretched[0].length), rate);
    const blend = Math.round(BLEND * rate);
    const isLast = end >= length;
    stretched.forEach((samples, index) => {
      const values = Float32Array.from(samples);
      for (let sample = 0; sample < Math.min(blend, values.length); sample += 1) {
        const part = (sample + 0.5) / blend;
        values[sample] *= number > 0 ? part : 1;
        values[values.length - 1 - sample] *= isLast ? 1 : part;
      }
      buffer.copyToChannel(values, index);
    });
    yield { buffer, start };
  }
};
