import { clamp } from 'lodash-es';
import type { Dimensions, Point } from './crop';

/** Part of a photo, with three color values from 0 to 255 for each pixel. */
export interface ObjectSearch extends Dimensions {
  values: Float32Array;
  /** The line drawn around the object, in pixels of this part. */
  path: Point[];
}

type ColorModel = (pixel: number) => number;

const COARSE_EDGE = 150;
const ROUNDS = 5;
const COLOR_GROUPS = 5;
const MAX_COLOR_SAMPLES = 2500;
const MIN_COLOR_SAMPLES = 40;
/** How much neighbors of the same color want to stay together. */
const SMOOTHNESS = 50;
const EMPTY = 1e-6;
/** Stops once this small a share of the pixels still changes sides. */
const SETTLED_SHARE = 0.002;
/** Loose pieces smaller than this share of the largest one are left out. */
const MIN_PIECE_SHARE = 0.08;
const MAX_HOLE_SHARE = 0.004;
const MIN_OBJECT_SHARE = 0.03;
const OUTLINE_TOLERANCE = 0.45;
/** How much of the line's length can go past its start and still be extra. */
const MAX_EXTRA_SHARE = 0.2;
/** The line has to go this many times farther away before coming back to its start closes it. */
const MIN_TRIP = 4;

const getLength = (from: Point, to: Point): number => Math.hypot(to.x - from.x, to.y - from.y);

/** Where two pieces of the line cross, or null. */
const findCrossing = (a: Point, b: Point, c: Point, d: Point): Point | null => {
  const size = (b.x - a.x) * (d.y - c.y) - (b.y - a.y) * (d.x - c.x);
  if (size === 0) {
    return null;
  }
  const along = ((c.x - a.x) * (d.y - c.y) - (c.y - a.y) * (d.x - c.x)) / size;
  const across = ((c.x - a.x) * (b.y - a.y) - (c.y - a.y) * (b.x - a.x)) / size;
  return along >= 0 && along <= 1 && across >= 0 && across <= 1
    ? { x: a.x + (b.x - a.x) * along, y: a.y + (b.y - a.y) * along }
    : null;
};

/**
 * Closes a line that came back to within `reach` of its start, or that crossed its own beginning,
 * leaving out what was drawn past that. Ends on its first point when it closed. Any other line
 * comes back as it is.
 */
export const closeLine = (line: Point[], photo: Dimensions, reach: number): Point[] => {
  const points = line.map(({ x, y }) => ({ x: x * photo.width, y: y * photo.height }));
  const lengths = [0];
  for (let index = 1; index < points.length; index += 1) {
    lengths.push(lengths[index - 1] + getLength(points[index - 1], points[index]));
  }
  const total = lengths[lengths.length - 1];
  const extra = total * MAX_EXTRA_SHARE;

  let farthest = 0;
  let nearest = Infinity;
  let end = -1;
  points.forEach((point, index) => {
    const distance = getLength(points[0], point);
    farthest = Math.max(farthest, distance);
    if (total - lengths[index] <= extra && distance <= Math.min(reach, farthest / MIN_TRIP) && distance < nearest) {
      nearest = distance;
      end = index;
    }
  });
  if (end > 0) {
    return [...line.slice(0, end), line[0]];
  }

  for (let first = 0; first + 1 < points.length && lengths[first] <= extra; first += 1) {
    for (let last = points.length - 2; last > first + 1 && total - lengths[last + 1] <= extra; last -= 1) {
      const crossing = findCrossing(points[first], points[first + 1], points[last], points[last + 1]);
      if (crossing) {
        const corner = { x: crossing.x / photo.width, y: crossing.y / photo.height };
        return [corner, ...line.slice(first + 1, last + 1), corner];
      }
    }
  }
  return line;
};

/** Marks the pixels inside the line. */
export const fillPath = (path: Point[], { width, height }: Dimensions): Uint8Array => {
  const filled = new Uint8Array(width * height);
  for (let row = 0; row < height; row += 1) {
    const y = row + 0.5;
    const crossings: { x: number; turn: number }[] = [];
    path.forEach((from, index) => {
      const to = path[(index + 1) % path.length];
      if (from.y <= y !== to.y <= y) {
        crossings.push({
          x: from.x + ((y - from.y) / (to.y - from.y)) * (to.x - from.x),
          turn: from.y < to.y ? 1 : -1,
        });
      }
    });
    crossings.sort((a, b) => a.x - b.x);
    let turns = 0;
    for (let index = 0; index + 1 < crossings.length; index += 1) {
      turns += crossings[index].turn;
      // Where the line overlaps itself is still inside.
      if (turns !== 0) {
        const start = clamp(Math.round(crossings[index].x), 0, width);
        const end = clamp(Math.round(crossings[index + 1].x), 0, width);
        filled.fill(1, row * width + start, row * width + end);
      }
    }
  }
  return filled;
};

const getDistance = (values: Float32Array, a: number, b: number): number => {
  const red = values[a * 3] - values[b * 3];
  const green = values[a * 3 + 1] - values[b * 3 + 1];
  const blue = values[a * 3 + 2] - values[b * 3 + 2];
  return red * red + green * green + blue * blue;
};

/** Learns the colors of some pixels, and says how unlikely any other pixel is to be one of them. */
const learnColors = (values: Float32Array, pixels: number[]): ColorModel => {
  const step = Math.max(1, pixels.length / MAX_COLOR_SAMPLES);
  const samples = Array.from({ length: Math.floor(pixels.length / step) }, (_, index) => pixels[Math.floor(index * step)]);
  const brightness = (pixel: number) => values[pixel * 3] + values[pixel * 3 + 1] + values[pixel * 3 + 2];
  const sorted = [...samples].sort((a, b) => brightness(a) - brightness(b));
  const centers = Array.from({ length: COLOR_GROUPS }, (_, group) => {
    const pixel = sorted[Math.floor(((group + 0.5) * sorted.length) / COLOR_GROUPS)];
    return [values[pixel * 3], values[pixel * 3 + 1], values[pixel * 3 + 2]];
  });
  const groups = new Uint8Array(samples.length);

  for (let round = 0; round < 8; round += 1) {
    const totals = centers.map(() => [0, 0, 0, 0]);
    samples.forEach((pixel, index) => {
      let nearest = Infinity;
      centers.forEach((center, group) => {
        const distance =
          (values[pixel * 3] - center[0]) ** 2 +
          (values[pixel * 3 + 1] - center[1]) ** 2 +
          (values[pixel * 3 + 2] - center[2]) ** 2;
        if (distance < nearest) {
          nearest = distance;
          groups[index] = group;
        }
      });
      const total = totals[groups[index]];
      total[0] += values[pixel * 3];
      total[1] += values[pixel * 3 + 1];
      total[2] += values[pixel * 3 + 2];
      total[3] += 1;
    });
    totals.forEach(([red, green, blue, count], group) => {
      if (count > 0) {
        centers[group] = [red / count, green / count, blue / count];
      }
    });
  }

  const spreads = centers.flatMap((center, group) => {
    let count = 0;
    const sums = [0, 0, 0, 0, 0, 0];
    samples.forEach((pixel, index) => {
      if (groups[index] === group) {
        const red = values[pixel * 3] - center[0];
        const green = values[pixel * 3 + 1] - center[1];
        const blue = values[pixel * 3 + 2] - center[2];
        [red * red, red * green, red * blue, green * green, green * blue, blue * blue].forEach((value, at) => {
          sums[at] += value;
        });
        count += 1;
      }
    });
    if (count < 5) {
      return [];
    }
    const [rr, rg, rb, gg, gb, bb] = sums.map((sum, at) => sum / count + (at === 0 || at === 3 || at === 5 ? 20 : 0));
    const size = rr * (gg * bb - gb * gb) - rg * (rg * bb - gb * rb) + rb * (rg * gb - gg * rb);
    const inverse = [
      gg * bb - gb * gb,
      rb * gb - rg * bb,
      rg * gb - rb * gg,
      rr * bb - rb * rb,
      rg * rb - rr * gb,
      rr * gg - rg * rg,
    ].map((value) => value / size);
    return [{ center, inverse, weight: count / samples.length / Math.sqrt(size) }];
  });

  return (pixel) => {
    let sum = 0;
    for (const { center, inverse, weight } of spreads) {
      const red = values[pixel * 3] - center[0];
      const green = values[pixel * 3 + 1] - center[1];
      const blue = values[pixel * 3 + 2] - center[2];
      const distance =
        inverse[0] * red * red +
        inverse[3] * green * green +
        inverse[5] * blue * blue +
        2 * (inverse[1] * red * green + inverse[2] * red * blue + inverse[4] * green * blue);
      sum += weight * Math.exp(-0.5 * distance);
    }
    return -Math.log(sum + 1e-30);
  };
};

/**
 * Splits the undecided pixels between the object and the rest, along the line that costs the least:
 * where the colors change, and where they fit each side best. This is a minimum cut, found with Dinic's method.
 */
const cut = (
  { values, width, height }: Omit<ObjectSearch, 'path'>,
  labels: Uint8Array,
  undecided: number[],
  objectColors: ColorModel,
  otherColors: ColorModel,
): void => {
  const count = undecided.length;
  const source = count;
  const sink = count + 1;
  const nodeOf = new Int32Array(width * height).fill(-1);
  undecided.forEach((pixel, node) => {
    nodeOf[pixel] = node;
  });

  let total = 0;
  let pairs = 0;
  undecided.forEach((pixel) => {
    if (pixel % width < width - 1) {
      total += getDistance(values, pixel, pixel + 1);
      pairs += 1;
    }
    if (pixel + width < width * height) {
      total += getDistance(values, pixel, pixel + width);
      pairs += 1;
    }
  });
  const contrast = pairs / Math.max(1, 2 * total);

  const head = new Int32Array(count + 2).fill(-1);
  const target = new Int32Array(count * 12);
  const following = new Int32Array(count * 12);
  const room = new Float64Array(count * 12);
  let edges = 0;
  const connect = (from: number, to: number, forward: number, backward: number) => {
    target[edges] = to;
    room[edges] = forward;
    following[edges] = head[from];
    head[from] = edges;
    target[edges + 1] = from;
    room[edges + 1] = backward;
    following[edges + 1] = head[to];
    head[to] = edges + 1;
    edges += 2;
  };

  undecided.forEach((pixel, node) => {
    const x = pixel % width;
    const y = Math.floor(pixel / width);
    let towardObject = otherColors(pixel);
    let towardOther = objectColors(pixel);
    for (let stepY = -1; stepY <= 1; stepY += 1) {
      for (let stepX = -1; stepX <= 1; stepX += 1) {
        const isOutside = x + stepX < 0 || x + stepX >= width || y + stepY < 0 || y + stepY >= height;
        if (isOutside || (stepX === 0 && stepY === 0)) {
          continue;
        }
        const neighbor = pixel + stepY * width + stepX;
        const strength =
          (SMOOTHNESS / Math.hypot(stepX, stepY)) * Math.exp(-contrast * getDistance(values, pixel, neighbor));
        if (nodeOf[neighbor] > node) {
          connect(node, nodeOf[neighbor], strength, strength);
        } else if (nodeOf[neighbor] < 0) {
          if (labels[neighbor]) {
            towardObject += strength;
          } else {
            towardOther += strength;
          }
        }
      }
    }
    const shared = Math.min(towardObject, towardOther);
    if (towardObject > shared) {
      connect(source, node, towardObject - shared, 0);
    } else if (towardOther > shared) {
      connect(node, sink, towardOther - shared, 0);
    }
  });

  const level = new Int32Array(count + 2);
  const next = new Int32Array(count + 2);
  const queue = new Int32Array(count + 2);
  const measure = (): boolean => {
    level.fill(-1);
    level[source] = 0;
    queue[0] = source;
    let end = 1;
    for (let start = 0; start < end; start += 1) {
      const node = queue[start];
      for (let edge = head[node]; edge >= 0; edge = following[edge]) {
        if (room[edge] > EMPTY && level[target[edge]] < 0) {
          level[target[edge]] = level[node] + 1;
          queue[end] = target[edge];
          end += 1;
        }
      }
    }
    return level[sink] >= 0;
  };

  while (measure()) {
    next.set(head);
    const route: number[] = [];
    let node = source;
    for (;;) {
      if (node === sink) {
        const flow = route.reduce((least, edge) => Math.min(least, room[edge]), Infinity);
        route.forEach((edge) => {
          room[edge] -= flow;
          room[edge ^ 1] += flow;
        });
        const full = route.findIndex((edge) => room[edge] <= EMPTY);
        node = target[route[full] ^ 1];
        route.length = full;
        continue;
      }
      let edge = next[node];
      while (edge >= 0 && !(room[edge] > EMPTY && level[target[edge]] === level[node] + 1)) {
        edge = following[edge];
      }
      next[node] = edge;
      if (edge >= 0) {
        route.push(edge);
        node = target[edge];
        continue;
      }
      const back = route.pop();
      if (back === undefined) {
        break;
      }
      level[node] = -1;
      node = target[back ^ 1];
    }
  }

  undecided.forEach((pixel, node) => {
    labels[pixel] = level[node] >= 0 ? 1 : 0;
  });
};

const listPixels = (labels: Uint8Array, isWanted: (label: number, pixel: number) => boolean): number[] => {
  const pixels: number[] = [];
  labels.forEach((label, pixel) => {
    if (isWanted(label, pixel)) {
      pixels.push(pixel);
    }
  });
  return pixels;
};

const shrink = ({ values, width, height }: ObjectSearch, step: number) => {
  const size = { width: Math.ceil(width / step), height: Math.ceil(height / step) };
  const small = new Float32Array(size.width * size.height * 3);
  for (let row = 0; row < size.height; row += 1) {
    for (let column = 0; column < size.width; column += 1) {
      const right = Math.min(width, (column + 1) * step);
      const bottom = Math.min(height, (row + 1) * step);
      const total = [0, 0, 0];
      let count = 0;
      for (let y = row * step; y < bottom; y += 1) {
        for (let x = column * step; x < right; x += 1) {
          const from = (y * width + x) * 3;
          total[0] += values[from];
          total[1] += values[from + 1];
          total[2] += values[from + 2];
          count += 1;
        }
      }
      small.set(total.map((sum) => sum / count), (row * size.width + column) * 3);
    }
  }
  return { ...size, values: small };
};

/** Drops loose crumbs and closes pinholes. */
export const tidy = (labels: Uint8Array, { width, height }: Dimensions): number => {
  const pieceOf = new Int32Array(labels.length).fill(-1);
  const pieces: { label: number; size: number; isAtEdge: boolean }[] = [];
  const queue = new Int32Array(labels.length);
  labels.forEach((label, first) => {
    if (pieceOf[first] >= 0) {
      return;
    }
    const piece = { label, size: 0, isAtEdge: false };
    const id = pieces.push(piece) - 1;
    pieceOf[first] = id;
    queue[0] = first;
    let end = 1;
    for (let start = 0; start < end; start += 1) {
      const pixel = queue[start];
      const x = pixel % width;
      const y = Math.floor(pixel / width);
      piece.size += 1;
      piece.isAtEdge ||= x === 0 || y === 0 || x === width - 1 || y === height - 1;
      const visit = (neighbor: number) => {
        if (pieceOf[neighbor] < 0 && labels[neighbor] === label) {
          pieceOf[neighbor] = id;
          queue[end] = neighbor;
          end += 1;
        }
      };
      if (x > 0) {
        visit(pixel - 1);
      }
      if (x < width - 1) {
        visit(pixel + 1);
      }
      if (y > 0) {
        visit(pixel - width);
      }
      if (y < height - 1) {
        visit(pixel + width);
      }
    }
  });

  const largest = pieces.reduce((most, { label, size }) => (label ? Math.max(most, size) : most), 0);
  let area = 0;
  labels.forEach((label, pixel) => {
    const { size, isAtEdge } = pieces[pieceOf[pixel]];
    if (label) {
      labels[pixel] = size >= largest * MIN_PIECE_SHARE ? 1 : 0;
    } else if (!isAtEdge && size <= largest * MAX_HOLE_SHARE) {
      labels[pixel] = 1;
    }
    area += labels[pixel];
  });
  return area;
};

/** Rounds off the steps between pixels. */
export const smooth = (labels: Uint8Array, { width, height }: Dimensions): Float32Array => {
  let current = Float32Array.from(labels);
  for (let round = 0; round < 2; round += 1) {
    [1, width].forEach((stride) => {
      const next = new Float32Array(current.length);
      for (let pixel = 0; pixel < current.length; pixel += 1) {
        const position = stride === 1 ? pixel % width : Math.floor(pixel / width);
        const last = (stride === 1 ? width : height) - 1;
        const before = position > 0 ? current[pixel - stride] : current[pixel];
        const after = position < last ? current[pixel + stride] : current[pixel];
        next[pixel] = (before + 2 * current[pixel] + after) / 4;
      }
      current = next;
    });
  }
  return current;
};

const simplify = (ring: Point[]): Point[] => {
  const kept = new Uint8Array(ring.length);
  const middle = Math.floor(ring.length / 2);
  kept[0] = 1;
  kept[middle] = 1;
  const parts = [[0, middle], [middle, ring.length]];
  for (let part = parts.pop(); part; part = parts.pop()) {
    const [start, end] = part;
    const from = ring[start];
    const to = ring[end % ring.length];
    const length = Math.max(1e-6, Math.hypot(to.x - from.x, to.y - from.y));
    let farthest = OUTLINE_TOLERANCE;
    let split = -1;
    for (let index = start + 1; index < end; index += 1) {
      const { x, y } = ring[index];
      const distance = Math.abs((to.x - from.x) * (from.y - y) - (from.x - x) * (to.y - from.y)) / length;
      if (distance > farthest) {
        farthest = distance;
        split = index;
      }
    }
    if (split >= 0) {
      kept[split] = 1;
      parts.push([start, split], [split, end]);
    }
  }
  return ring.filter((_, index) => kept[index]);
};

/** The sides of a square each outline enters and leaves by, for every mix of covered corners. */
const CROSSINGS: [from: number, to: number][][] = [
  [], [[3, 0]], [[0, 1]], [[3, 1]], [[1, 2]], [[3, 0], [1, 2]], [[0, 2]], [[3, 2]],
  [[2, 3]], [[2, 0]], [[0, 1], [2, 3]], [[2, 1]], [[1, 3]], [[1, 0]], [[0, 3]], [],
];

/** Follows the edge of the covered area. Holes become outlines of their own. */
export const trace = (cover: Float32Array, { width, height }: Dimensions): Point[][] => {
  const at = (x: number, y: number): number =>
    x < 0 || y < 0 || x >= width || y >= height ? 0 : cover[y * width + x];
  const cross = (x: number, y: number, toX: number, toY: number): Point => {
    const from = at(x, y);
    const share = (0.5 - from) / (at(toX, toY) - from);
    return { x: x + 0.5 + (toX - x) * share, y: y + 0.5 + (toY - y) * share };
  };
  const steps = new Map<number, { to: number; point: Point }>();
  const row = width + 2;
  for (let y = -1; y < height; y += 1) {
    for (let x = -1; x < width; x += 1) {
      const corners =
        (at(x, y) >= 0.5 ? 1 : 0) +
        (at(x + 1, y) >= 0.5 ? 2 : 0) +
        (at(x + 1, y + 1) >= 0.5 ? 4 : 0) +
        (at(x, y + 1) >= 0.5 ? 8 : 0);
      if (corners === 0 || corners === 15) {
        continue;
      }
      const key = ((y + 1) * row + x + 1) * 2;
      const sides = [key, key + 3, key + row * 2, key + 1];
      const points = [
        () => cross(x, y, x + 1, y),
        () => cross(x + 1, y, x + 1, y + 1),
        () => cross(x, y + 1, x + 1, y + 1),
        () => cross(x, y, x, y + 1),
      ];
      CROSSINGS[corners].forEach(([from, to]) => steps.set(sides[from], { to: sides[to], point: points[from]() }));
    }
  }

  const rings: Point[][] = [];
  for (const start of steps.keys()) {
    const ring: Point[] = [];
    let key = start;
    for (let step = steps.get(key); step; step = steps.get(key)) {
      steps.delete(key);
      ring.push(step.point);
      key = step.to;
    }
    if (ring.length >= 8) {
      rings.push(simplify(ring));
    }
  }
  return rings;
};

/**
 * Finds the object someone drew a line around, by its colors and edges (the GrabCut method).
 * Gives its outlines in pixels, or none when nothing stands out.
 */
export const cutOutObject = (search: ObjectSearch): Point[][] => {
  const { values, width, height, path } = search;
  const step = Math.max(1, Math.round(Math.max(width, height) / COARSE_EDGE));
  const small = shrink(search, step);
  const smallInside = fillPath(path.map(({ x, y }) => ({ x: x / step, y: y / step })), small);
  const undecided = listPixels(smallInside, (isInside) => isInside === 1);
  const around = listPixels(smallInside, (isInside) => isInside === 0);
  if (undecided.length < MIN_COLOR_SAMPLES || around.length < MIN_COLOR_SAMPLES) {
    return [];
  }

  const labels = smallInside.slice();
  let objectColors: ColorModel | null = null;
  let otherColors: ColorModel | null = null;
  for (let round = 0; round < ROUNDS; round += 1) {
    const object = listPixels(labels, (label) => label === 1);
    if (object.length < Math.max(MIN_COLOR_SAMPLES, undecided.length * MIN_OBJECT_SHARE)) {
      return [];
    }
    objectColors = learnColors(small.values, object);
    otherColors = learnColors(small.values, listPixels(labels, (label) => label === 0));
    const before = labels.slice();
    cut(small, labels, undecided, objectColors, otherColors);
    const changes = labels.reduce((count, label, pixel) => count + (label === before[pixel] ? 0 : 1), 0);
    if (changes <= undecided.length * SETTLED_SHARE) {
      break;
    }
  }

  let result = labels;
  if (step > 1) {
    // Looks again at full detail, but only close to the edge that was found.
    const inside = fillPath(path, search);
    const smallPixelAt = (pixel: number) =>
      Math.floor(Math.floor(pixel / width) / step) * small.width + Math.floor((pixel % width) / step);
    const isNearEdge = labels.map((label, pixel) => {
      const x = pixel % small.width;
      const y = Math.floor(pixel / small.width);
      for (let nextY = Math.max(0, y - 1); nextY <= Math.min(small.height - 1, y + 1); nextY += 1) {
        for (let nextX = Math.max(0, x - 1); nextX <= Math.min(small.width - 1, x + 1); nextX += 1) {
          if (labels[nextY * small.width + nextX] !== label) {
            return 1;
          }
        }
      }
      return 0;
    });
    result = inside.map((isInside, pixel) => (isInside ? labels[smallPixelAt(pixel)] : 0));
    const nearEdge = listPixels(inside, (isInside, pixel) => isInside === 1 && isNearEdge[smallPixelAt(pixel)] === 1);
    const fine = { values, width, height };
    const objectPixels = listPixels(result, (label) => label === 1);
    const otherPixels = listPixels(result, (label) => label === 0);
    if (nearEdge.length > 0 && objectPixels.length >= MIN_COLOR_SAMPLES && otherPixels.length >= MIN_COLOR_SAMPLES) {
      cut(fine, result, nearEdge, learnColors(values, objectPixels), learnColors(values, otherPixels));
    }
  }

  const area = tidy(result, search);
  return area > 0 ? trace(smooth(result, search), search) : [];
};
