import { clamp, clone, compact, sortBy } from 'lodash-es';
import { cleanGrade } from './grade';
import { findPairs, matchCameras, type LearnedMatch, type Still } from './cameraMatch';
import { getItemColor } from './looks';
import { getZoom } from './scene';
import { loadLuts } from './luts';
import { createPainter, type Painter } from './painter';
import { getStripCell, loadStrip } from './strips';
import { GRADES, withoutKeys } from './keyPoints';
import { changeClip, getSpan } from './timeline';
import { toSeconds, type Clip, type Grade, type Media, type Shape, type Timeline } from './types';

/** Small pictures say enough about light and color. They have the video's shape, so only what people see counts. */
const SIZES: Record<Shape, readonly [number, number]> = { landscape: [96, 54], portrait: [54, 96], square: [72, 72] };
/** How many moments of a clip to look at. */
const MOMENTS = 5;
const ROUNDS = 5;

/** The usual brightness of clips that were filmed at night, and in good light. */
const NIGHT = 0.08;
const DAY = 0.28;
/** Where nights should be: easy to see, and still a night. */
const CLEAR_NIGHT = 0.17;
/** From here on, bright parts like windows and skies lose their detail. Large ones need to stay further away from it. */
const NEARLY_WHITE = 0.9;
const MOST_UPPER = 0.84;

interface Colors {
  /** How bright the darkest, the usual and the brightest parts are, from 0 to 1. */
  low: number;
  middle: number;
  high: number;
  /** How bright windows and skies are, which take a good part of a picture. */
  upper: number;
  /** How much more red than blue there is, and more green than both. Zero is neutral. */
  warmth: number;
  green: number;
  /** The same for parts that are nearly gray, which should be neutral. */
  grayWarmth: number;
  grayGreen: number;
  /** How much of the picture is nearly gray. */
  grays: number;
  depth: number;
}

let meter: { canvas: HTMLCanvasElement; painter: Painter } | null = null;

const getMeter = () => {
  if (!meter) {
    const canvas = document.createElement('canvas');
    meter = { canvas, painter: createPainter(canvas, true) };
  }
  return meter;
};

/** Gives the graphics chip back. */
export const closeMeter = (): void => {
  meter?.painter.dispose();
  meter = null;
};

const toLight = (value: number): number => (value / 255) ** 2.2 + 1e-4;

const describe = (pixels: Uint8Array): Colors => {
  const bright: number[] = [];
  const [all, gray] = [
    { red: 0, green: 0, blue: 0, count: 0 },
    { red: 0, green: 0, blue: 0, count: 0 },
  ];
  let depth = 0;
  for (let index = 0; index < pixels.length; index += 4) {
    const [red, green, blue] = [pixels[index], pixels[index + 1], pixels[index + 2]];
    const brightness = (0.2126 * red + 0.7152 * green + 0.0722 * blue) / 255;
    const spread = (Math.max(red, green, blue) - Math.min(red, green, blue)) / 255;
    bright.push(brightness);
    depth += spread;
    // Black and white say nothing about color
    if (brightness > 0.08 && brightness < 0.92) {
      [all, ...(spread < 0.16 ? [gray] : [])].forEach((sum) => {
        sum.red += toLight(red);
        sum.green += toLight(green);
        sum.blue += toLight(blue);
        sum.count += 1;
      });
    }
  }
  const sorted = sortBy(bright);
  const at = (part: number) => sorted[Math.floor(part * (sorted.length - 1))];
  const lean = ({ red, green, blue, count }: typeof all) => (count === 0 ? [0, 0] : [Math.log2(red / blue), Math.log2(green / Math.sqrt(red * blue))]);
  const [warmth, green] = lean(all);
  const [grayWarmth, grayGreen] = lean(gray);
  return { low: at(0.05), middle: at(0.5), high: at(0.97), upper: at(0.85), warmth, green, grayWarmth, grayGreen, grays: gray.count / bright.length, depth: depth / bright.length };
};

/** How a clip looks with some color work, before its look. */
const measure = async (timeline: Timeline, clip: Clip, media: Media, grade: Grade): Promise<Colors | null> => {
  if (!media.strip) {
    return null;
  }
  const { canvas, painter } = getMeter();
  const [width, height] = SIZES[timeline.shape];
  if (canvas.width !== width || canvas.height !== height) {
    Object.assign(canvas, { width, height });
  }
  const size = width * height * 4;
  const gl = canvas.getContext('webgl2');
  const strip = await loadStrip(media.strip);
  const whole = painter.load(strip, strip.width, strip.height);
  const color = getItemColor({ ...timeline, look: undefined, steps: undefined }, { ...clip, look: undefined, grade, steps: clip.steps?.filter(({ kind }) => kind !== 'look') }, media.log ?? undefined);
  const pixels = new Uint8Array(size * MOMENTS);
  for (let moment = 0; moment < MOMENTS; moment += 1) {
    const seconds = toSeconds(clip.offset + getSpan(clip) * ((moment + 0.5) / MOMENTS));
    const cell = getStripCell(strip, media.stripCount ?? 1, seconds, toSeconds(media.duration));
    const part = [cell.x / strip.width, cell.y / strip.height, cell.width / strip.width, cell.height / strip.height] as const;
    const zoom = getZoom(clip, clip.start + clip.duration * ((moment + 0.5) / MOMENTS));
    // Black bars would say that the clip is dark, so the picture always fills this one
    painter.compose([{ ...whole, part, fit: 'fill', view: clip.fit === 'fill' ? clip.view : undefined, zoom, color }], 1, 0);
    gl?.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels.subarray(moment * size));
  }
  painter.forget(whole);
  return describe(pixels);
};

/** What one tap changes. The rest of someone's color work stays. */
const FIXED = { exposure: undefined, contrast: undefined, highlights: undefined, shadows: undefined, warmth: undefined, tint: undefined } satisfies Grade;

/** Makes a clip as bright as people expect, and takes away a blue, yellow or green cast. */
export const fixLight = async (timeline: Timeline, clip: Clip, media: Media): Promise<Grade | null> => {
  await loadLuts();
  const start = { ...clip.grade, ...FIXED };
  const first = await measure(timeline, clip, media, start);
  if (!first) {
    return null;
  }
  // Nights stay nights, only a little easier to see
  const isDay = clamp((first.middle - NIGHT) / (DAY - NIGHT), 0, 1);
  const [night, day] = [Math.max(first.middle, CLEAR_NIGHT), first.middle + (0.42 - first.middle) * 0.7];
  const wanted = night + (day - night) * isDay;
  const most = 1.1 + 0.3 * isDay;
  const isSure = clamp(first.grays / 0.15, 0, 1);
  const [wantedWarmth, wantedGreen] = [first.grayWarmth * (1 - 0.6 * isSure), first.grayGreen * (1 - 0.7 * isSure)];
  let grade: Grade = start;
  let now = first;
  for (let round = 0; round < ROUNDS; round += 1) {
    const { exposure = 0, warmth = 0, tint = 0, highlights = 0, shadows = 0, contrast = 0 } = grade;
    const range = now.high - now.low;
    const step = 1.4 * Math.log2(wanted / Math.max(0.02, now.middle));
    // Inside a car or a room, only the dark parts may get brighter, or the windows turn white
    const room = Math.min(clamp((1 - now.high) / (1 - NEARLY_WHITE), 0, 1), clamp((MOST_UPPER - now.upper) / 0.2, 0, 1));
    grade = {
      ...grade,
      exposure: clamp(exposure + (step > 0 ? step * room : step), -1.5, most),
      warmth: clamp(warmth - (now.grayWarmth - wantedWarmth) * 0.6 * isSure, -0.4, 0.4),
      tint: clamp(tint + (now.grayGreen - wantedGreen) * 0.8 * isSure, -0.4, 0.4),
      highlights: clamp(highlights - Math.max(0, now.high - 0.93) * 3, -0.6, 0),
      shadows: clamp(shadows + (now.low < 0.05 ? 0.05 : 0) + (step > 0.15 ? 0.15 * (1 - room) : 0), 0, 0.1 + 0.1 * isDay + 0.35 * (1 - room)),
      contrast: clamp(contrast + (0.62 - range) * 0.4, 0, 0.1 + 0.15 * isDay),
    };
    now = (await measure(timeline, clip, media, grade)) ?? now;
  }
  return round(grade);
};

const round = (grade: Grade): Grade =>
  Object.fromEntries(Object.entries(grade).map(([name, value]) => [name, typeof value === 'number' ? Math.round(value * 100) / 100 : clone(value)]));

/** Brings one clip near the light and color of another, without making day out of night. */
const matchTo = async (timeline: Timeline, clip: Clip, media: Media, wanted: Colors): Promise<Grade | null> => {
  const start: Grade = { ...clip.grade, ...FIXED, saturation: undefined };
  const first = await measure(timeline, clip, media, start);
  if (!first) {
    return null;
  }
  // Very different places can't look the same, so they only get a little closer
  const closeness = clamp(1.25 - 0.45 * Math.abs(Math.log2((first.middle + 0.03) / (wanted.middle + 0.03))), 0.2, 1);
  const part = (from: number, to: number, strength: number) => from + (to - from) * strength * closeness;
  const middle = part(first.middle, wanted.middle, 0.8);
  const [warmth, green, depth] = [part(first.warmth, wanted.warmth, 0.6), part(first.green, wanted.green, 0.7), part(first.depth, wanted.depth, 0.5)];
  const range = part(first.high - first.low, wanted.high - wanted.low, 0.6);
  let grade = start;
  let now = first;
  for (let step = 0; step < ROUNDS; step += 1) {
    grade = {
      ...grade,
      exposure: clamp((grade.exposure ?? 0) + 1.4 * Math.log2(middle / Math.max(0.02, now.middle)), -1.2 * closeness, 1.2 * closeness),
      contrast: clamp((grade.contrast ?? 0) + (range - (now.high - now.low)) * 0.5, -0.3 * closeness, 0.3 * closeness),
      warmth: clamp((grade.warmth ?? 0) + (warmth - now.warmth) * 0.5, -0.35 * closeness, 0.35 * closeness),
      tint: clamp((grade.tint ?? 0) - (green - now.green) * 0.7, -0.3 * closeness, 0.3 * closeness),
      saturation: clamp((grade.saturation ?? 0) + (depth / Math.max(0.02, now.depth) - 1) * 0.5, -0.25 * closeness, 0.25 * closeness),
    };
    now = (await measure(timeline, clip, media, grade)) ?? now;
  }
  return round(grade);
};

/** Large enough to see shapes, to lay the pictures of two cameras over each other. */
const STILL_SIDE = 192;
const STILLS = 4;
const MOST_COLORS = 5000;

/** Moments of a clip as it was filmed, still gray when it's log. A match stays, because that's what others see. */
const readStills = async (timeline: Timeline, clip: Clip, media: Media): Promise<Still[]> => {
  if (!media.strip) {
    return [];
  }
  const canvas = document.createElement('canvas');
  Object.assign(canvas, { width: STILL_SIDE, height: Math.round((STILL_SIDE * media.height) / media.width) });
  const painter = createPainter(canvas, true);
  try {
    const gl = canvas.getContext('webgl2');
    const strip = await loadStrip(media.strip);
    const whole = painter.load(strip, strip.width, strip.height);
    const color = getItemColor({ ...timeline, look: undefined, camera: undefined, steps: undefined, cameraSteps: undefined }, { ...clip, look: undefined, grade: undefined, camera: undefined, steps: undefined }, media.log);
    return Array.from({ length: STILLS }, (_, moment) => {
      const seconds = toSeconds(clip.offset + getSpan(clip) * ((moment + 0.5) / STILLS));
      const { x, y, width, height } = getStripCell(strip, media.stripCount ?? 1, seconds, toSeconds(media.duration));
      painter.compose([{ ...whole, part: [x / strip.width, y / strip.height, width / strip.width, height / strip.height], fit: 'fill', color }], 1, 0);
      const pixels = new Uint8Array(canvas.width * canvas.height * 4);
      gl?.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      return { pixels, width: canvas.width, height: canvas.height };
    });
  } finally {
    painter.dispose();
  }
};

const join = (parts: Float32Array[]): Float32Array => {
  const all = new Float32Array(parts.reduce((sum, { length }) => sum + length, 0));
  parts.reduce((place, part) => {
    all.set(part, place);
    return place + part.length;
  }, 0);
  return all;
};

const pickColors = (stills: Still[]): Float32Array =>
  join(
    stills.map(({ pixels }) => {
      const count = Math.floor(MOST_COLORS / stills.length);
      const step = pixels.length / 4 / count;
      return Float32Array.from({ length: count * 3 }, (_, index) => pixels[Math.floor(Math.floor(index / 3) * step) * 4 + (index % 3)] / 255);
    }),
  );

/** Learns from two clips of the same scene how to make one camera look like the other. */
export const learnCameraMatch = async (timeline: Timeline, model: Clip, other: Clip, getMedia: (clip: Clip) => Media | undefined): Promise<LearnedMatch | null> => {
  const [modelMedia, otherMedia] = [getMedia(model), getMedia(other)];
  const wanted = modelMedia ? await readStills(timeline, model, modelMedia) : [];
  const from = otherMedia ? await readStills(timeline, { ...other, match: undefined }, otherMedia) : [];
  if (wanted.length === 0 || from.length === 0) {
    return null;
  }
  const pairs = compact(from.map((still, index) => findPairs(still, wanted[index])));
  return pairs.length > 0 ? matchCameras(join(pairs.map((pair) => pair.from)), join(pairs.map((pair) => pair.to)), true) : matchCameras(pickColors(from), pickColors(wanted));
};

type Changes = ReadonlyMap<string, Grade>;

export const applyGrades = (timeline: Timeline, grades: Changes): Timeline =>
  [...grades].reduce((current, [id, grade]) => changeClip(current, id, (clip) => ({ grade: cleanGrade(grade), keys: withoutKeys(clip, GRADES) })), timeline);

/** One tap for one clip or for many. */
export const fixAll = async (timeline: Timeline, clips: readonly Clip[], getMedia: (clip: Clip) => Media | undefined): Promise<Changes> => {
  const grades = new Map<string, Grade>();
  for (const clip of clips) {
    const media = getMedia(clip);
    const grade = media && (await fixLight(timeline, clip, media));
    if (grade) {
      grades.set(clip.id, grade);
    }
  }
  return grades;
};

/** Makes the other clips look like they belong to the same film as this one. */
export const matchAll = async (timeline: Timeline, model: Clip, clips: readonly Clip[], getMedia: (clip: Clip) => Media | undefined): Promise<Changes> => {
  await loadLuts();
  const grades = new Map<string, Grade>();
  const media = getMedia(model);
  const wanted = media && (await measure(timeline, model, media, model.grade ?? {}));
  if (!wanted) {
    return grades;
  }
  for (const clip of clips) {
    const item = clip.id === model.id ? undefined : getMedia(clip);
    const grade = item && (await matchTo(timeline, clip, item, wanted));
    if (grade) {
      grades.set(clip.id, grade);
    }
  }
  return grades;
};
