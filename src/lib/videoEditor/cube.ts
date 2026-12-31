/** Colors turned into other colors, from a table. */
export interface Lut {
  id: string;
  name: string;
  /** How many steps each of the three sides has. */
  size: number;
  /** Red, green and blue of every step. Red moves first, then green, then blue. */
  values: Float32Array;
  /** What the first and the last step stand for. */
  from: readonly [number, number, number];
  to: readonly [number, number, number];
  /** The projects that have it. Without them, it is for all projects. */
  projectIds?: string[];
}

export type LutTable = Omit<Lut, 'id' | 'name' | 'projectIds'> & {
  /** Made anew while someone moves a slider, so the graphics chip only keeps the last few. */
  isPassing?: boolean;
};

/** Larger ones don't fit on every graphics chip. */
const LARGEST = 129;
const LARGEST_LINE = 65_536;
/** One sided tables become this many steps on each side. */
const STEPS = 33;

const toThree = (words: string[]): [number, number, number] | null => {
  const numbers = words.slice(1, 4).map(Number);
  return numbers.length === 3 && numbers.every(Number.isFinite) ? [numbers[0], numbers[1], numbers[2]] : null;
};

/** One curve for each color, written as a full table so everything after works the same. */
const fromLine = (line: Float32Array): Float32Array => {
  const count = line.length / 3;
  const read = (step: number, channel: number) => {
    const place = (step / (STEPS - 1)) * (count - 1);
    const below = Math.min(count - 2, Math.floor(place));
    const first = line[below * 3 + channel];
    return first + (line[(below + 1) * 3 + channel] - first) * (place - below);
  };
  const values = new Float32Array(STEPS ** 3 * 3);
  for (let index = 0; index < STEPS ** 3; index += 1) {
    values[index * 3] = read(index % STEPS, 0);
    values[index * 3 + 1] = read(Math.floor(index / STEPS) % STEPS, 1);
    values[index * 3 + 2] = read(Math.floor(index / STEPS ** 2), 2);
  }
  return values;
};

/** Reads a .cube file, or gives null when it isn't one. */
export const readCube = (text: string): LutTable | null => {
  let size = 0;
  let isLine = false;
  let from: [number, number, number] = [0, 0, 0];
  let to: [number, number, number] = [1, 1, 1];
  const numbers: number[] = [];
  for (const raw of text.split(/\r\n|\r|\n/)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) {
      continue;
    }
    const words = line.split(/\s+/);
    if (/^[-+.\d]/.test(line)) {
      const three = toThree(['', ...words]);
      if (!three) {
        return null;
      }
      numbers.push(...three);
    } else if (words[0] === 'LUT_3D_SIZE' || words[0] === 'LUT_1D_SIZE') {
      // A few files have both, and those need another reader
      if (size > 0) {
        return null;
      }
      size = Number(words[1]);
      isLine = words[0] === 'LUT_1D_SIZE';
    } else if (words[0] === 'DOMAIN_MIN') {
      from = toThree(words) ?? from;
    } else if (words[0] === 'DOMAIN_MAX') {
      to = toThree(words) ?? to;
    } else if (/^LUT_[13]D_INPUT_RANGE$/.test(words[0])) {
      const [low, high] = [Number(words[1]), Number(words[2])];
      from = [low, low, low];
      to = [high, high, high];
    }
  }
  const isUsable = Number.isInteger(size) && size >= 2 && size <= (isLine ? LARGEST_LINE : LARGEST) && to.every((value, index) => value > from[index]);
  if (!isUsable || numbers.length !== (isLine ? size : size ** 3) * 3) {
    return null;
  }
  const values = Float32Array.from(numbers);
  return isLine ? { size: STEPS, values: fromLine(values), from, to } : { size, values, from, to };
};
