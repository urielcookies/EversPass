import { clamp } from 'lodash-es';

/** How a camera moved through a file. The path says where the picture's content went, added up since the start. */
export interface Motion {
  /** In seconds, for every picture. */
  times: Float32Array;
  /** Four numbers for each: right and down as parts of the picture, turn in radians, and growth, where 0 is none. */
  path: Float32Array;
  /** Width divided by height. */
  ratio: number;
}

export interface Move {
  x: number;
  y: number;
  turn: number;
  growth: number;
}

/** Pictures are measured this wide, which is enough to find moves much smaller than a pixel. */
export const STEADY_WIDTH = 240;
const LEVELS = 4;
const ROUNDS = 12;
/** Differences in brightness larger than this, from 0 to 255, are mostly people and cars that move by themselves. */
const FIRST_LIMIT = 60;
const LAST_LIMIT = 8;
/** Larger moves between two pictures are cuts or flashes, and not a hand that shakes. */
const LARGEST_MOVE = 0.2;
const LARGEST_TURN = 0.2;

export interface Level {
  width: number;
  height: number;
  light: Float32Array;
}

const shrink = ({ width, height, light }: Level): Level => {
  const [w, h] = [width >> 1, height >> 1];
  const next = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const at = y * 2 * width + x * 2;
      next[y * w + x] = (light[at] + light[at + 1] + light[at + width] + light[at + width + 1]) / 4;
    }
  }
  return { width: w, height: h, light: next };
};

/** The same picture in several sizes. Pixels are red, green, blue and one more. */
export const makeLevels = (pixels: Uint8ClampedArray, width: number, height: number): Level[] => {
  const light = new Float32Array(width * height);
  for (let index = 0; index < light.length; index += 1) {
    light[index] = 0.25 * pixels[index * 4] + 0.6 * pixels[index * 4 + 1] + 0.15 * pixels[index * 4 + 2];
  }
  const levels: Level[] = [{ width, height, light }];
  while (levels.length < LEVELS) {
    levels.push(shrink(levels[levels.length - 1]));
  }
  return levels;
};

/** Solves four equations with four unknowns, or gives null when they don't say enough. */
const solve = (matrix: Float64Array, right: Float64Array): Float64Array | null => {
  for (let column = 0; column < 4; column += 1) {
    let best = column;
    for (let row = column + 1; row < 4; row += 1) {
      best = Math.abs(matrix[row * 4 + column]) > Math.abs(matrix[best * 4 + column]) ? row : best;
    }
    if (Math.abs(matrix[best * 4 + column]) < 1e-6) {
      return null;
    }
    if (best !== column) {
      for (let index = 0; index < 4; index += 1) {
        [matrix[column * 4 + index], matrix[best * 4 + index]] = [matrix[best * 4 + index], matrix[column * 4 + index]];
      }
      [right[column], right[best]] = [right[best], right[column]];
    }
    for (let row = 0; row < 4; row += 1) {
      const factor = row === column ? 0 : matrix[row * 4 + column] / matrix[column * 4 + column];
      for (let index = column; index < 4 && factor !== 0; index += 1) {
        matrix[row * 4 + index] -= factor * matrix[column * 4 + index];
      }
      right[row] -= factor * right[column];
    }
  }
  return right.map((value, index) => value / matrix[index * 5]);
};

/** Finds how the whole picture moved from one to the next, mostly ignoring what moves by itself. */
export const findMove = (before: Level[], after: Level[]): Move => {
  const move = align(before, after);
  const isWrong = !(Math.abs(move.x) < LARGEST_MOVE && Math.abs(move.y) < LARGEST_MOVE && Math.abs(move.turn) < LARGEST_TURN && Math.abs(move.growth) < LARGEST_TURN);
  return isWrong ? { x: 0, y: 0, turn: 0, growth: 0 } : move;
};

/** The same, for two pictures that can be farther apart, starting from a guess. */
export const align = (before: Level[], after: Level[], start: Move = { x: 0, y: 0, turn: 0, growth: 0 }): Move => {
  // In pixels of the largest size: right, down, and the turn and growth together
  const size = Math.exp(start.growth);
  let [moveX, moveY, a, b] = [start.x * before[0].width, start.y * before[0].height, size * Math.cos(start.turn) - 1, size * Math.sin(start.turn)];
  for (let level = LEVELS - 1; level >= 0; level -= 1) {
    const { width, height, light: from } = before[level];
    const to = after[level].light;
    const scale = 1 / 2 ** level;
    const step = level === 0 ? 2 : 1;
    const [middleX, middleY] = [(width - 1) / 2, (height - 1) / 2];
    for (let round = 0; round < ROUNDS; round += 1) {
      const limit = Math.max(LAST_LIMIT, FIRST_LIMIT * 0.6 ** (round + (LEVELS - 1 - level) * 2));
      const matrix = new Float64Array(16);
      const right = new Float64Array(4);
      for (let y = 1; y < height - 1; y += step) {
        for (let x = 1; x < width - 1; x += step) {
          const [u, v] = [x - middleX, y - middleY];
          const placeX = x + moveX * scale + a * u - b * v;
          const placeY = y + moveY * scale + b * u + a * v;
          const [left, top] = [Math.floor(placeX), Math.floor(placeY)];
          if (left < 1 || top < 1 || left >= width - 2 || top >= height - 2) {
            continue;
          }
          const [partX, partY] = [placeX - left, placeY - top];
          const at = top * width + left;
          const value = (to[at] * (1 - partX) + to[at + 1] * partX) * (1 - partY) + (to[at + width] * (1 - partX) + to[at + width + 1] * partX) * partY;
          const here = y * width + x;
          const difference = value - from[here];
          const slopeX = (from[here + 1] - from[here - 1]) / 2;
          const slopeY = (from[here + width] - from[here - width]) / 2;
          const weight = 1 / (1 + (difference / limit) ** 2) ** 2;
          const row = [slopeX, slopeY, slopeX * u + slopeY * v, slopeY * u - slopeX * v];
          for (let i = 0; i < 4; i += 1) {
            right[i] -= weight * row[i] * difference;
            for (let j = i; j < 4; j += 1) {
              matrix[i * 4 + j] += weight * row[i] * row[j];
            }
          }
        }
      }
      for (let i = 0; i < 4; i += 1) {
        matrix[i * 5] += 1e-3 * (i < 2 ? 1 : width * width);
        for (let j = 0; j < i; j += 1) {
          matrix[i * 4 + j] = matrix[j * 4 + i];
        }
      }
      const change = solve(matrix, right);
      if (!change) {
        break;
      }
      moveX += change[0] / scale;
      moveY += change[1] / scale;
      a += change[2];
      b += change[3];
      if (Math.abs(change[0]) + Math.abs(change[1]) < 0.004 && Math.abs(change[2]) + Math.abs(change[3]) < 0.004 / width) {
        break;
      }
    }
  }
  const { width, height } = before[0];
  return { x: moveX / width, y: moveY / height, turn: Math.atan2(b, 1 + a), growth: Math.log(Math.hypot(1 + a, b)) };
};

/** Little keeps the movement someone wanted, and a lot makes it look like a tripod or a slow slide. */
const SHORTEST_SMOOTH = 0.15;
const LONGEST_SMOOTH = 1.4;
const LEAST_ZOOM = 0.04;
const MOST_ZOOM = 0.22;
/** How far around a hard moment the correction gets weaker, in seconds. */
const EASE = 0.5;

interface Correction {
  /** Four numbers for every picture, like the path. */
  moves: Float32Array;
  zoom: number;
}

const readPath = (path: Float32Array, count: number, index: number, channel: number): number => {
  // Goes on past both ends the way it went, so the first and last pictures don't slide
  if (index < 0) {
    return 2 * path[channel] - path[Math.min(count - 1, -index) * 4 + channel];
  }
  if (index >= count) {
    return 2 * path[(count - 1) * 4 + channel] - path[Math.max(0, 2 * (count - 1) - index) * 4 + channel];
  }
  return path[index * 4 + channel];
};

/** How much closer a picture has to be so that no edge shows. */
const getNeededZoom = (x: number, y: number, turn: number, growth: number, ratio: number): number => {
  const [cos, sin] = [Math.cos(turn), Math.abs(Math.sin(turn))];
  const wide = (cos + sin / ratio) / Math.max(0.05, 1 - 2 * Math.abs(x));
  const high = (cos + sin * ratio) / Math.max(0.05, 1 - 2 * Math.abs(y));
  return Math.exp(growth) * Math.max(wide, high);
};

const findCorrection = ({ times, path, ratio }: Motion, strength: number): Correction => {
  const count = times.length;
  const moves = new Float32Array(count * 4);
  const rate = count > 1 ? (count - 1) / (times[count - 1] - times[0]) : 30;
  const sigma = Math.max(1, rate * SHORTEST_SMOOTH * (LONGEST_SMOOTH / SHORTEST_SMOOTH) ** strength);
  const reach = Math.ceil(sigma * 2.6);
  const kernel = Array.from({ length: reach * 2 + 1 }, (_, index) => Math.exp(-((index - reach) ** 2) / (2 * sigma * sigma)));
  const total = kernel.reduce((sum, value) => sum + value, 0);
  for (let index = 0; index < count; index += 1) {
    for (let channel = 0; channel < 4; channel += 1) {
      let sum = 0;
      for (let offset = -reach; offset <= reach; offset += 1) {
        sum += kernel[offset + reach] * readPath(path, count, index + offset, channel);
      }
      moves[index * 4 + channel] = path[index * 4 + channel] - sum / total;
    }
  }

  // Moments that need more room than there is get less correction, and it changes slowly around them
  const most = 1 + LEAST_ZOOM + (MOST_ZOOM - LEAST_ZOOM) * strength;
  const needs = (index: number, part: number) => getNeededZoom(moves[index * 4] * part, moves[index * 4 + 1] * part, moves[index * 4 + 2] * part, moves[index * 4 + 3] * part, ratio);
  const parts = Float32Array.from({ length: count }, (_, index) => {
    let [low, high] = [0, 1];
    if (needs(index, 1) <= most) {
      return 1;
    }
    for (let round = 0; round < 12; round += 1) {
      const middle = (low + high) / 2;
      if (needs(index, middle) <= most) {
        low = middle;
      } else {
        high = middle;
      }
    }
    return low;
  });
  const around = Math.max(1, Math.round(rate * EASE));
  const least = parts.map((_, index) => {
    let value = 1;
    for (let other = Math.max(0, index - around); other <= Math.min(count - 1, index + around); other += 1) {
      value = Math.min(value, parts[other]);
    }
    return value;
  });
  let zoom = 1;
  for (let index = 0; index < count; index += 1) {
    let [sum, weights] = [0, 0];
    for (let other = Math.max(0, index - around); other <= Math.min(count - 1, index + around); other += 1) {
      const weight = 1 + Math.cos((Math.PI * (other - index)) / (around + 1));
      sum += least[other] * weight;
      weights += weight;
    }
    const part = Math.min(parts[index], sum / weights);
    for (let channel = 0; channel < 4; channel += 1) {
      moves[index * 4 + channel] *= part;
    }
    zoom = Math.max(zoom, needs(index, 1));
  }
  return { moves, zoom };
};

const known = new WeakMap<Motion, Map<number, Correction>>();

const getCorrection = (motion: Motion, strength: number): Correction => {
  const ready = known.get(motion) ?? new Map<number, Correction>();
  known.set(motion, ready);
  const correction = ready.get(strength) ?? findCorrection(motion, strength);
  // Dragging the slider makes many
  if (ready.size > 8) {
    ready.clear();
  }
  ready.set(strength, correction);
  return correction;
};

export const getSteadyZoom = (motion: Motion | undefined, strength: number | undefined): number => (motion && strength ? getCorrection(motion, strength).zoom : 1);

/**
 * Where a steady picture reads the shaky one, column by column. It goes from 0 to 1 across the picture.
 * Null leaves it as it is.
 */
export const getSteady = (motion: Motion | undefined, strength: number | undefined, seconds: number): Float32Array | null => {
  if (!motion || !strength || motion.times.length < 2) {
    return null;
  }
  const { times, ratio } = motion;
  const { moves, zoom } = getCorrection(motion, strength);
  let [low, high] = [0, times.length - 1];
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (times[middle] <= seconds) {
      low = middle;
    } else {
      high = middle;
    }
  }
  const part = clamp((seconds - times[low]) / Math.max(1e-6, times[high] - times[low]), 0, 1);
  const [x, y, turn, growth] = [0, 1, 2, 3].map((channel) => moves[low * 4 + channel] + (moves[high * 4 + channel] - moves[low * 4 + channel]) * part);
  const size = Math.exp(growth) / zoom;
  const [cos, sin] = [Math.cos(turn) * size, Math.sin(turn) * size];
  // Turning happens in real distances, where the picture's sides aren't equally long
  const [xx, xy, yx, yy] = [cos, sin * ratio, -sin / ratio, cos];
  return new Float32Array([xx, xy, 0, yx, yy, 0, 0.5 + x - (xx + yx) / 2, 0.5 + y - (xy + yy) / 2, 1]);
};
