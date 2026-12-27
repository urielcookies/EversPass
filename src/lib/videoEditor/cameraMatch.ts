import { clamp } from 'lodash-es';
import type { LutTable } from './cube';
import { align, makeLevels, type Move } from './steady';
import type { CameraMatch } from './types';

/** Colors as red, green, blue, one after another, from 0 to 1. */
export type Samples = Float32Array;

const TERMS = 19;
const STEPS = 33;
const TURNS = 60;
/** How strongly the finer terms are held back, so colors nobody filmed don't go wild. */
const HOLD = 0.004;

/** Always the same turns, so the same two clips always give the same result. */
const createRandom = (): (() => number) => {
  let seed = 11;
  return () => {
    seed = (seed * 16_807) % 2_147_483_647;
    return seed / 2_147_483_647;
  };
};

const sortNumbers = (values: Float32Array): Uint32Array => Uint32Array.from(values.keys()).sort((a, b) => values[a] - values[b]);

/** Three directions that stand straight on each other. */
const makeTurn = (random: () => number): number[][] => {
  const pick = () => Array.from({ length: 3 }, () => Math.sqrt(-2 * Math.log(random() + 1e-9)) * Math.cos(2 * Math.PI * random()));
  const straighten = (vector: number[], others: number[][]) => {
    const rest = others.reduce((left, other) => {
      const along = left.reduce((sum, value, index) => sum + value * other[index], 0);
      return left.map((value, index) => value - along * other[index]);
    }, vector);
    const length = Math.hypot(...rest) || 1;
    return rest.map((value) => value / length);
  };
  const first = straighten(pick(), []);
  const second = straighten(pick(), [first]);
  return [first, second, straighten(pick(), [first, second])];
};

/** Moves one set of colors until it is spread like the other, a little in every direction. */
const spreadLike = (from: Samples, to: Samples): Samples => {
  const random = createRandom();
  const moved = from.slice();
  const count = from.length / 3;
  const goals = to.length / 3;
  for (let turn = 0; turn < TURNS; turn += 1) {
    const change = new Float32Array(moved.length);
    makeTurn(random).forEach((direction) => {
      const along = (samples: Samples, index: number) => samples[index * 3] * direction[0] + samples[index * 3 + 1] * direction[1] + samples[index * 3 + 2] * direction[2];
      const mine = Float32Array.from({ length: count }, (_, index) => along(moved, index));
      const theirs = Float32Array.from({ length: goals }, (_, index) => along(to, index)).sort();
      sortNumbers(mine).forEach((index, rank) => {
        const place = (rank / Math.max(1, count - 1)) * (goals - 1);
        const low = Math.min(goals - 2, Math.floor(place));
        const step = theirs[low] + (theirs[low + 1] - theirs[low]) * (place - low) - mine[index];
        direction.forEach((part, channel) => {
          change[index * 3 + channel] += part * step;
        });
      });
    });
    const speed = turn < TURNS / 2 ? 0.7 : 0.35;
    change.forEach((value, index) => {
      moved[index] += value * speed;
    });
  }
  return moved;
};

const getTerms = (r: number, g: number, b: number): number[] => [r, g, b, 1, r * r, g * g, b * b, r * g, g * b, r * b, r ** 3, g ** 3, b ** 3, r * r * g, r * r * b, g * g * r, g * g * b, b * b * r, b * b * g];

const solve = (matrix: Float64Array[], right: Float64Array[]): number[][] => {
  const size = matrix.length;
  for (let column = 0; column < size; column += 1) {
    let best = column;
    for (let row = column + 1; row < size; row += 1) {
      best = Math.abs(matrix[row][column]) > Math.abs(matrix[best][column]) ? row : best;
    }
    [matrix[column], matrix[best]] = [matrix[best], matrix[column]];
    [right[column], right[best]] = [right[best], right[column]];
    for (let row = 0; row < size; row += 1) {
      const factor = row === column ? 0 : matrix[row][column] / matrix[column][column];
      if (factor !== 0) {
        matrix[row].forEach((_, index) => {
          matrix[row][index] -= factor * matrix[column][index];
        });
        right[row].forEach((_, index) => {
          right[row][index] -= factor * right[column][index];
        });
      }
    }
  }
  return right.map((row, index) => Array.from(row, (value) => value / matrix[index][index]));
};

type Change = (red: number, green: number, blue: number) => [number, number, number];

/** How strong each term of the change is, for red, green and blue. */
type Factors = CameraMatch['factors'];

const toChange =
  (factors: Factors): Change =>
  (r, g, b) => {
    const terms = getTerms(r, g, b);
    const add = (channel: number) => terms.reduce((sum, term, index) => sum + term * factors[index][channel], 0);
    return [r + add(0), g + add(1), b + add(2)];
  };

/** One smooth change that turns every color into the one it should be. */
const fit = (from: Samples, to: Samples): Factors => {
  const matrix = Array.from({ length: TERMS }, () => new Float64Array(TERMS));
  const right = Array.from({ length: TERMS }, () => new Float64Array(3));
  const count = from.length / 3;
  for (let index = 0; index < count; index += 1) {
    const [r, g, b] = from.subarray(index * 3, index * 3 + 3);
    const terms = getTerms(r, g, b);
    terms.forEach((term, row) => {
      terms.forEach((other, column) => {
        matrix[row][column] += term * other;
      });
      // Only what is different, so holding back means changing less
      [r, g, b].forEach((value, channel) => {
        right[row][channel] += term * (to[index * 3 + channel] - value);
      });
    });
  }
  matrix.forEach((row, index) => {
    row[index] += count * HOLD * (index < 4 ? 0.02 : index < 10 ? 0.3 : 1);
  });
  return solve(matrix, right);
};

/** How differently two sets of colors are spread, where 0 is the same. */
export const getDistance = (from: Samples, to: Samples): number => {
  const random = createRandom();
  let sum = 0;
  const directions = Array.from({ length: 8 }, () => makeTurn(random)).flat();
  directions.forEach((direction) => {
    const project = (samples: Samples) => Float32Array.from({ length: samples.length / 3 }, (_, index) => direction.reduce((total, part, channel) => total + part * samples[index * 3 + channel], 0)).sort();
    const [mine, theirs] = [project(from), project(to)];
    for (let step = 0; step < 100; step += 1) {
      sum += Math.abs(mine[Math.floor(((step + 0.5) / 100) * mine.length)] - theirs[Math.floor(((step + 0.5) / 100) * theirs.length)]);
    }
  });
  return sum / (directions.length * 100);
};

/** One small picture, as red, green, blue and one more for every pixel, from 0 to 255. */
export interface Still {
  pixels: Uint8Array;
  width: number;
  height: number;
}

/** Guesses to start from, since two cameras rarely see equally much. */
const GROWTHS = [0, 0.2, -0.2, 0.42, -0.42];
const PLACES = [0, 0.16, -0.16];
const GUESSES: Move[] = GROWTHS.flatMap((growth) => PLACES.flatMap((x) => PLACES.map((y) => ({ x, y, turn: 0, growth }))));
/** Good enough to stop looking. */
const VERY_SURE = 0.97;
/** How alike the shapes have to be before a place in one picture counts as the same place in the other. */
const SURE = 0.9;
const LEAST_SHARED = 0.35;
/** Colors that are still this far apart are most likely from different scenes. Without shared places, that takes less. */
const TOO_FAR = 0.03;
const TOO_FAR_UNPAIRED = 0.0115;
/** Pixels around a place that are averaged, so being a little off doesn't matter. */
const AROUND = 2;

/** Spreads brightness evenly, so two cameras that show it differently still have the same shapes. */
const flatten = ({ pixels }: Still): Uint8ClampedArray => {
  const light = Float32Array.from({ length: pixels.length / 4 }, (_, index) => 0.25 * pixels[index * 4] + 0.6 * pixels[index * 4 + 1] + 0.15 * pixels[index * 4 + 2]);
  const flat = new Uint8ClampedArray(pixels.length);
  sortNumbers(light).forEach((index, rank) => flat.fill((rank / light.length) * 255, index * 4, index * 4 + 3));
  return flat;
};

/** Reads both pictures at the same places in the scene. */
const pairUp = (from: Still, to: Still, move: Move, read: (pixels: ArrayLike<number>, width: number, x: number, y: number) => number[], pixels: [ArrayLike<number>, ArrayLike<number>]) => {
  const { width, height } = from;
  const [cos, sin] = [Math.cos(move.turn) * Math.exp(move.growth), Math.sin(move.turn) * Math.exp(move.growth)];
  const pairs: { mine: number[]; theirs: number[] }[] = [];
  let count = 0;
  for (let y = AROUND; y < height - AROUND; y += 2) {
    for (let x = AROUND; x < width - AROUND; x += 2) {
      count += 1;
      const [u, v] = [x - (width - 1) / 2, y - (height - 1) / 2];
      const [otherX, otherY] = [Math.round((width - 1) / 2 + cos * u - sin * v + move.x * width), Math.round((height - 1) / 2 + sin * u + cos * v + move.y * height)];
      if (otherX >= AROUND && otherY >= AROUND && otherX < to.width - AROUND && otherY < to.height - AROUND) {
        pairs.push({ mine: read(pixels[0], width, x, y), theirs: read(pixels[1], to.width, otherX, otherY) });
      }
    }
  }
  return { pairs, shared: pairs.length / count };
};

const readAround = (pixels: ArrayLike<number>, width: number, x: number, y: number): number[] => {
  const sum = [0, 0, 0];
  for (let down = -AROUND; down <= AROUND; down += 1) {
    for (let across = -AROUND; across <= AROUND; across += 1) {
      for (let channel = 0; channel < 3; channel += 1) {
        sum[channel] += pixels[((y + down) * width + x + across) * 4 + channel];
      }
    }
  }
  return sum.map((value) => value / ((AROUND * 2 + 1) ** 2 * 255));
};

const getLikeness = (pairs: { mine: number[]; theirs: number[] }[]): number => {
  const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const [mine, theirs] = [pairs.map((pair) => pair.mine[0]), pairs.map((pair) => pair.theirs[0])];
  const [a, b] = [mean(mine), mean(theirs)];
  const [both, one, other] = mine.reduce(([x, y, z], value, index) => [x + (value - a) * (theirs[index] - b), y + (value - a) ** 2, z + (theirs[index] - b) ** 2], [0, 0, 0]);
  return both / Math.sqrt(one * other + 1e-9);
};

/** The same places in both pictures, or null when they can't be laid over each other. */
export const findPairs = (from: Still, to: Still): { from: Samples; to: Samples } | null => {
  const flat: [Uint8ClampedArray, Uint8ClampedArray] = [flatten(from), flatten(to)];
  const [mine, theirs] = [makeLevels(flat[0], from.width, from.height), makeLevels(flat[1], to.width, to.height)];
  let best = { move: GUESSES[0], likeness: 0 };
  for (const guess of GUESSES) {
    const move = align(mine, theirs, guess);
    const { pairs, shared } = pairUp(from, to, move, readAround, flat);
    const likeness = shared >= LEAST_SHARED ? getLikeness(pairs) : 0;
    best = likeness > best.likeness ? { move, likeness } : best;
    if (likeness > VERY_SURE) {
      break;
    }
  }
  if (!(best.likeness > SURE)) {
    return null;
  }
  const { pairs } = pairUp(from, to, best.move, readAround, [from.pixels, to.pixels]);
  return { from: Float32Array.from(pairs.flatMap((pair) => pair.mine)), to: Float32Array.from(pairs.flatMap((pair) => pair.theirs)) };
};

export interface LearnedMatch {
  factors: Factors;
  /** How different the two cameras still are, and whether that's little enough to trust. */
  after: number;
  isSure: boolean;
}

/** How far apart the colors of one picture usually are. Gray log has much less, so a small mistake is worth more there. */
const USUAL_SPREAD = 0.2;

const getSpread = (samples: Samples): number => {
  const mean = samples.reduce((sum, value) => sum + value, 0) / samples.length;
  return Math.sqrt(samples.reduce((sum, value) => sum + (value - mean) ** 2, 0) / samples.length);
};

/**
 * Learns how to make one camera look like another, from the same scene filmed with both.
 * Paired colors are from the same places in the scene. Others are only as many of each kind.
 */
export const matchCameras = (from: Samples, to: Samples, isPaired = false): LearnedMatch => {
  const factors = fit(from, isPaired ? to : spreadLike(from, to));
  const change = toChange(factors);
  const matched = new Float32Array(from.length);
  for (let index = 0; index < from.length; index += 3) {
    matched.set(change(from[index], from[index + 1], from[index + 2]), index);
  }
  const after = getDistance(matched, to);
  const strictness = clamp(getSpread(to) / USUAL_SPREAD, 0.35, 1);
  return { factors, after, isSure: after < (isPaired ? TOO_FAR : TOO_FAR_UNPAIRED) * strictness };
};

const tables = new Map<string, LutTable>();
/** The same factors are asked for with every picture, so writing them out as text happens once. */
const known = new WeakMap<Factors, LutTable>();

/** The change as a table, which the graphics chip can use. */
export const getMatchTable = ({ factors }: CameraMatch): LutTable => {
  const before = known.get(factors);
  if (before) {
    return before;
  }
  const key = JSON.stringify(factors);
  let table = tables.get(key);
  if (!table) {
    const change = toChange(factors);
    const values = new Float32Array(STEPS ** 3 * 3);
    for (let index = 0; index < STEPS ** 3; index += 1) {
      const [red, green, blue] = [index % STEPS, Math.floor(index / STEPS) % STEPS, Math.floor(index / STEPS ** 2)].map((step) => step / (STEPS - 1));
      values.set(change(red, green, blue).map((value) => clamp(value, 0, 1)), index * 3);
    }
    table = { size: STEPS, values, from: [0, 0, 0], to: [1, 1, 1] };
    tables.set(key, table);
  }
  known.set(factors, table);
  return table;
};

const MEMORY_KEY = 'everspass-video-camera-matches';

const readMemory = (): Record<string, CameraMatch> => {
  try {
    return JSON.parse(localStorage.getItem(MEMORY_KEY) ?? '{}') as Record<string, CameraMatch>;
  } catch {
    // Blocked in some private windows
    return {};
  }
};

const toKey = (from: string, to: string): string => `${from} > ${to}`;

/** Keeps a match for the next videos, when both cameras have a name. */
export const rememberMatch = (from: string | null, match: CameraMatch): void => {
  if (!from || !match.to) {
    return;
  }
  try {
    localStorage.setItem(MEMORY_KEY, JSON.stringify({ ...readMemory(), [toKey(from, match.to)]: match }));
  } catch {
    // This video still has it
  }
};

export const recallMatch = (from: string | null, to: string | null): CameraMatch | null => (from && to ? (readMemory()[toKey(from, to)] ?? null) : null);
