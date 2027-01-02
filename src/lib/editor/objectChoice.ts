import { clamp, sumBy, range } from 'lodash-es';
import type { Dimensions, Point } from './crop';
import { fillPath, smooth, tidy, trace } from './objectCut';
import { blur, followGuide } from './guide';

/** One question to the model: places on a square picture, and what each of them means. */
export interface Question {
  points: Point[];
  /** 1 lies on the object, 0 on something else, 2 and 3 are the corners of a box around it. */
  labels: number[];
}

/** How wide and high the picture is that the model looks at. */
export const SIDE = 1024;
/** Answers are compared on a smaller copy, which is plenty for that. */
const SMALL = 256;
const STEP = SIDE / SMALL;
const MAX_PLACES = 7;
/** Places this far from the line, as a share of the farthest one, are surely on the object. */
const DEEP = 0.45;
/** A line drawn by hand cuts into the object a little. Running across it further than this speaks against an answer. */
const MAX_OVERRUN = 0.04;
/** What sticks out of the line further than this, as a share of its size, belongs to something else. */
const MAX_OUTSIDE = 0.08;
/** How far around its edge the object is matched to the photo, as a share of the longest side. */
const EDGE_RADIUS = 0.004;
const EDGE_STRENGTH = 0.0008;

/** How far inside the area every pixel is, roughly. What lies beyond the picture is given. */
const getDepth = (inside: Uint8Array, { width, height }: Dimensions, beyond = 0): Float32Array => {
  const depth = new Float32Array(inside.length);
  const read = (x: number, y: number): number => (x < 0 || y < 0 || x >= width || y >= height ? beyond : depth[y * width + x]);
  const visit = (pixel: number, way: 1 | -1, before: number) => {
    const x = pixel % width;
    const y = Math.floor(pixel / width);
    depth[pixel] = inside[pixel]
      ? Math.min(before, read(x - way, y) + 1, read(x, y - way) + 1, read(x - way, y - way) + Math.SQRT2, read(x + way, y - way) + Math.SQRT2)
      : 0;
  };
  for (let pixel = 0; pixel < depth.length; pixel += 1) {
    visit(pixel, 1, Infinity);
  }
  for (let pixel = depth.length - 1; pixel >= 0; pixel -= 1) {
    visit(pixel, -1, depth[pixel]);
  }
  return depth;
};

/** What to ask about a line, given on the square picture. No single question works for every object. */
export const getQuestions = (path: Point[]): Question[] => {
  const size = { width: SMALL, height: SMALL };
  const depth = getDepth(fillPath(path.map(({ x, y }) => ({ x: x / STEP, y: y / STEP })), size), size);
  const farthest = depth.reduce((most, value) => Math.max(most, value), 0);
  const places: Point[] = [];
  const order = [...depth.keys()].filter((pixel) => depth[pixel] > farthest * DEEP).sort((a, b) => depth[b] - depth[a]);
  for (const pixel of order) {
    const place = { x: ((pixel % SMALL) + 0.5) * STEP, y: (Math.floor(pixel / SMALL) + 0.5) * STEP };
    if (places.every(({ x, y }) => Math.hypot(x - place.x, y - place.y) > farthest * STEP * 0.6)) {
      places.push(place);
    }
    if (places.length === MAX_PLACES) {
      break;
    }
  }
  const xs = path.map(({ x }) => clamp(x, 0, SIDE));
  const ys = path.map(({ y }) => clamp(y, 0, SIDE));
  const box = [{ x: Math.min(...xs), y: Math.min(...ys) }, { x: Math.max(...xs), y: Math.max(...ys) }];
  const ask = (corners: Point[], on: Point[]): Question => ({ points: [...corners, ...on], labels: [...corners.map((_, index) => index + 2), ...on.map(() => 1)] });
  return [ask(box, []), ...places.map((place) => ask([], [place])), ...places.map((place) => ask(box, [place])), ask([], places.slice(0, 3)), ask(box, places)];
};

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Rows and columns with a single pixel in them are crumbs. */
const getBox = (area: Uint8Array): Box => {
  const columns = new Int32Array(SMALL);
  const rows = new Int32Array(SMALL);
  area.forEach((isOn, pixel) => {
    columns[pixel % SMALL] += isOn;
    rows[Math.floor(pixel / SMALL)] += isOn;
  });
  const isUsed = (count: number): boolean => count > 1;
  return { left: columns.findIndex(isUsed), top: rows.findIndex(isUsed), right: columns.findLastIndex(isUsed) + 1, bottom: rows.findLastIndex(isUsed) + 1 };
};

const compareBoxes = (a: Box, b: Box): number => {
  const width = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const height = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  const shared = Math.max(0, width) * Math.max(0, height);
  const getSize = ({ left, top, right, bottom }: Box): number => (right - left) * (bottom - top);
  return shared / Math.max(1, getSize(a) + getSize(b) - shared);
};

const compareAreas = (a: Uint8Array, b: Uint8Array): number => {
  let shared = 0;
  let all = 0;
  for (let pixel = 0; pixel < a.length; pixel += 1) {
    shared += a[pixel] & b[pixel];
    all += a[pixel] | b[pixel];
  }
  return shared / Math.max(1, all);
};

/**
 * Picks the answer that fits the line best. The model is often sure of a part, or of more than was asked for,
 * so an answer counts when it is as large as the line, has clear edges, stays inside without running far across
 * the line, and others say the same.
 */
export const chooseAnswer = (answers: Float32Array[], path: Point[]): Float32Array | null => {
  const inside = fillPath(path.map(({ x, y }) => ({ x: x / STEP, y: y / STEP })), { width: SMALL, height: SMALL });
  const lineBox = getBox(inside);
  const distance = getDepth(inside.map((isInside) => 1 - isInside), { width: SMALL, height: SMALL }, Infinity);
  const reach = Math.max(lineBox.right - lineBox.left, lineBox.bottom - lineBox.top) * MAX_OVERRUN;
  const fence = [...distance.keys()].filter((pixel) => distance[pixel] > reach && distance[pixel] <= reach + 1.5);
  const judged = answers.map((strengths) => {
    const area = new Uint8Array(SMALL * SMALL);
    let size = 0;
    let within = 0;
    let clear = 0;
    let any = 0;
    for (let pixel = 0; pixel < area.length; pixel += 1) {
      const strength = strengths[(Math.floor(pixel / SMALL) * STEP + STEP / 2) * SIDE + (pixel % SMALL) * STEP + STEP / 2];
      area[pixel] = strength > 0 ? 1 : 0;
      size += area[pixel];
      within += area[pixel] & inside[pixel];
      clear += strength > 1 ? 1 : 0;
      any += strength > -1 ? 1 : 0;
    }
    const crossed = sumBy(fence, (pixel) => area[pixel]) / Math.max(1, fence.length);
    const fit = compareBoxes(getBox(area), lineBox) * (clear / Math.max(1, any)) ** 2 * (1 - crossed) ** 2;
    return { strengths, area, fit, stays: within / Math.max(1, size) };
  });
  const total = sumBy(judged, ({ fit, stays }) => fit * stays);
  if (total === 0) {
    return null;
  }
  const scores = judged.map(
    ({ area, fit, stays }) => (fit * stays ** 2 * sumBy(judged, (other) => other.fit * other.stays * compareAreas(area, other.area))) / total,
  );
  return judged[scores.indexOf(Math.max(...scores))].strengths;
};

interface Picture extends Dimensions {
  /** Red, green and blue, from 0 to 255. */
  values: Float32Array;
}

/** What lies on and close around the line that was drawn. */
const findNear = (path: Point[], picture: Dimensions): Float32Array => {
  const inside = Float32Array.from(fillPath(path, picture));
  const xs = path.map(({ x }) => x);
  const ys = path.map(({ y }) => y);
  const margin = Math.round(Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) * MAX_OUTSIDE);
  return blur(inside, picture, margin);
};

/** Turns the model's answer into outlines on the picture, along the edges that are really there. Without a line, all of it counts. */
export const outlineAnswer = (strengths: Float32Array, picture: Picture, path: Point[] | null): Point[][] => {
  const { width, height, values } = picture;
  const longEdge = Math.max(width, height);
  const near = path && findNear(path, picture);

  const cover = new Float32Array(width * height);
  const light = new Float32Array(width * height);
  const columns = range(width).map((x) => clamp(((x + 0.5) / width) * SIDE - 0.5, 0, SIDE - 1.001));
  for (let y = 0; y < height; y += 1) {
    const down = clamp(((y + 0.5) / height) * SIDE - 0.5, 0, SIDE - 1.001);
    const row = Math.floor(down) * SIDE;
    const lower = down % 1;
    for (let x = 0; x < width; x += 1) {
      const at = row + Math.floor(columns[x]);
      const further = columns[x] % 1;
      const above = strengths[at] * (1 - further) + strengths[at + 1] * further;
      const below = strengths[at + SIDE] * (1 - further) + strengths[at + SIDE + 1] * further;
      const pixel = y * width + x;
      cover[pixel] = !near || near[pixel] > 0.01 ? clamp((above * (1 - lower) + below * lower) / 4 + 0.5, 0, 1) : 0;
      light[pixel] = (values[pixel * 3] * 0.3 + values[pixel * 3 + 1] * 0.59 + values[pixel * 3 + 2] * 0.11) / 255;
    }
  }

  const radius = Math.max(1, Math.round(EDGE_RADIUS * longEdge));
  const { slope, base } = followGuide(light, cover, picture, radius, EDGE_STRENGTH);
  const labels = Uint8Array.from(cover, (_, pixel) => (slope[pixel] * light[pixel] + base[pixel] > 0.5 ? 1 : 0));
  return tidy(labels, picture) > 0 ? trace(smooth(labels, picture), picture) : [];
};
