import { clamp } from 'lodash-es';

export const VOICE_RATE = 48_000;
const SIZE = 1024;
const HOP = SIZE / 4;
const BINS = SIZE / 2 + 1;
/** Everything below this many times a second is wind, bumps and traffic. Voices begin higher. */
const LOWEST = 85;
/** Some of the noise stays, because silence between words sounds broken. */
const FLOOR = 0.1;
/** How quickly the picture of the noise changes, and how much a moment looks at the one before. */
const NOISE_MEMORY = 0.93;
const MEMORY = 0.975;
/** How much louder than the noise a voice usually is there. */
const EXPECTED = 10 ** 1.5;
/** Seconds at the start that say how the noise sounds. */
const LISTEN_FIRST = 6;

/** How loud a voice should be, the most it gets louder, and where loud moments are rounded off. */
const WANTED = 0.1;
const MOST_LOUDER = 5;
const CEILING = 0.89;

/** Turns sound into its tones and back. */
class Tones {
  private readonly cos = Float64Array.from({ length: SIZE / 2 }, (_, index) => Math.cos((2 * Math.PI * index) / SIZE));
  private readonly sin = Float64Array.from({ length: SIZE / 2 }, (_, index) => Math.sin((2 * Math.PI * index) / SIZE));
  private readonly order = Uint16Array.from({ length: SIZE }, (_, index) => {
    let result = 0;
    for (let bit = 1, value = index; bit < SIZE; bit <<= 1, value >>= 1) {
      result = (result << 1) | (value & 1);
    }
    return result;
  });

  run(real: Float64Array, imaginary: Float64Array): void {
    for (let index = 0; index < SIZE; index += 1) {
      const other = this.order[index];
      if (other > index) {
        [real[index], real[other]] = [real[other], real[index]];
        [imaginary[index], imaginary[other]] = [imaginary[other], imaginary[index]];
      }
    }
    for (let half = 1; half < SIZE; half <<= 1) {
      const step = SIZE / (half * 2);
      for (let start = 0; start < SIZE; start += half * 2) {
        for (let index = 0; index < half; index += 1) {
          const [cos, sin] = [this.cos[index * step], -this.sin[index * step]];
          const [low, high] = [start + index, start + index + half];
          const r = real[high] * cos - imaginary[high] * sin;
          const i = real[high] * sin + imaginary[high] * cos;
          real[high] = real[low] - r;
          imaginary[high] = imaginary[low] - i;
          real[low] += r;
          imaginary[low] += i;
        }
      }
    }
  }
}

/** The exponential integral, which says how much of a tone is voice in the way ears hear it. */
const integrate = (value: number): number => {
  if (value < 1) {
    return -Math.log(value) - 0.57721566 + value * (0.99999193 - value * (0.24991055 - value * (0.05519968 - value * 0.00976004)));
  }
  return (Math.exp(-value) / value) * ((value * value + 2.334733 * value + 0.250621) / (value * value + 3.330657 * value + 1.681534));
};

const WINDOW = Float64Array.from({ length: SIZE }, (_, index) => Math.sin((Math.PI * (index + 0.5)) / SIZE));

/** Takes steady noise out of a voice, piece by piece, so long clips don't have to fit in memory. */
export class VoiceCleaner {
  private readonly tones = new Tones();
  private readonly noise = new Float64Array(BINS);
  private readonly presence = new Float64Array(BINS);
  private readonly before = new Float64Array(BINS);
  private readonly real = new Float64Array(SIZE);
  private readonly imaginary = new Float64Array(SIZE);
  private readonly overlap = new Float64Array(SIZE);
  private waiting = new Float32Array(SIZE - HOP);
  private hasNoise = false;
  /** Comes out this many samples late, which finish makes up for. */
  private late = SIZE - HOP;

  /** Gives back what is ready. The very first piece should have a few seconds. */
  push(sound: Float32Array): Float32Array {
    const input = new Float32Array(this.waiting.length + sound.length);
    input.set(this.waiting);
    input.set(sound, this.waiting.length);
    if (!this.hasNoise) {
      this.learn(input);
    }
    const steps = Math.max(0, Math.floor((input.length - SIZE) / HOP) + 1);
    const output = new Float32Array(steps * HOP);
    for (let step = 0; step < steps; step += 1) {
      this.read(input, step * HOP);
      this.clean();
      this.write(output, step * HOP);
    }
    this.waiting = input.slice(steps * HOP);
    const skipped = Math.min(this.late, output.length);
    this.late -= skipped;
    return output.subarray(skipped);
  }

  finish(): Float32Array {
    return this.push(new Float32Array(SIZE));
  }

  private read(input: Float32Array, at: number): void {
    for (let index = 0; index < SIZE; index += 1) {
      this.real[index] = (input[at + index] ?? 0) * WINDOW[index];
      this.imaginary[index] = 0;
    }
    this.tones.run(this.real, this.imaginary);
  }

  private power(bin: number): number {
    return this.real[bin] ** 2 + this.imaginary[bin] ** 2 + 1e-12;
  }

  /** The quiet moments of the first seconds are the noise. */
  private learn(input: Float32Array): void {
    this.hasNoise = true;
    const steps = Math.min(Math.floor((LISTEN_FIRST * VOICE_RATE) / HOP), Math.floor((input.length - SIZE) / HOP) + 1);
    const heard: Float64Array[] = [];
    for (let step = 4; step < steps; step += 2) {
      this.read(input, step * HOP);
      heard.push(Float64Array.from({ length: BINS }, (_, bin) => this.power(bin)));
    }
    for (let bin = 0; bin < BINS; bin += 1) {
      const values = heard.map((tones) => tones[bin]).sort((a, b) => a - b);
      // The quietest fifth of noise alone is a good deal quieter than noise usually is
      this.noise[bin] = (values[Math.floor(values.length * 0.2)] ?? 1e-6) * 3.2;
      this.presence[bin] = 0.5;
    }
  }

  private clean(): void {
    for (let bin = 0; bin < BINS; bin += 1) {
      const power = this.power(bin);
      const likely = 1 / (1 + (1 + EXPECTED) * Math.exp((-Math.min(200, power / this.noise[bin]) * EXPECTED) / (1 + EXPECTED)));
      this.presence[bin] = 0.97 * this.presence[bin] + 0.03 * likely;
      // Otherwise a noise that got louder would count as a voice forever
      const voice = this.presence[bin] > 0.99 ? Math.min(likely, 0.99) : likely;
      this.noise[bin] = NOISE_MEMORY * this.noise[bin] + (1 - NOISE_MEMORY) * (voice * this.noise[bin] + (1 - voice) * power);

      const after = Math.min(1000, power / this.noise[bin]);
      const expected = Math.max(0.003, MEMORY * (this.before[bin] / this.noise[bin]) + (1 - MEMORY) * Math.max(0, after - 1));
      const part = expected / (1 + expected);
      const gain = Math.min(1, part * Math.exp(0.5 * integrate(Math.max(1e-6, part * after))));
      this.before[bin] = gain * gain * power;
      const low = clamp(((bin * VOICE_RATE) / SIZE - LOWEST * 0.6) / (LOWEST * 0.6), 0, 1);
      const kept = Math.max(FLOOR, gain) * low;
      this.real[bin] *= kept;
      this.imaginary[bin] *= kept;
    }
  }

  private write(output: Float32Array, at: number): void {
    // Going back is the same as going there with the other half turned around
    for (let bin = 0; bin < BINS; bin += 1) {
      this.imaginary[bin] = -this.imaginary[bin];
    }
    for (let bin = BINS; bin < SIZE; bin += 1) {
      this.real[bin] = this.real[SIZE - bin];
      this.imaginary[bin] = -this.imaginary[SIZE - bin];
    }
    this.tones.run(this.real, this.imaginary);
    for (let index = 0; index < SIZE; index += 1) {
      this.overlap[index] += (this.real[index] * WINDOW[index]) / (SIZE * 2);
    }
    output.set(this.overlap.subarray(0, HOP), at);
    this.overlap.copyWithin(0, HOP);
    this.overlap.fill(0, SIZE - HOP);
  }
}

/** Finds how much louder or quieter a voice should be, from its loudest moments. */
export class VoiceLevel {
  private readonly levels: number[] = [];

  hear(sound: Float32Array): void {
    const step = VOICE_RATE / 20;
    for (let start = 0; start + step <= sound.length; start += step) {
      let sum = 0;
      for (let index = start; index < start + step; index += 1) {
        sum += sound[index] ** 2;
      }
      this.levels.push(Math.sqrt(sum / step));
    }
  }

  getGain(): number {
    const sorted = [...this.levels].sort((a, b) => a - b);
    const loud = sorted[Math.floor(sorted.length * 0.85)] ?? 0;
    return loud < 0.0015 ? 1 : clamp(WANTED / loud, 0.5, MOST_LOUDER);
  }
}

/** Rounds off what would be too loud, instead of cutting it off. */
export const limitLoudness = (value: number): number => {
  const size = Math.abs(value);
  const knee = CEILING * 0.75;
  return size <= knee ? value : Math.sign(value) * (knee + (CEILING - knee) * Math.tanh((size - knee) / (CEILING - knee)));
};
