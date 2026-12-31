import { clamp, clone, sortBy } from 'lodash-es';
import { cleanGrade } from './grade';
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

interface Colors {
  /** How bright the darkest, the usual and the brightest parts are, from 0 to 1. */
  low: number;
  middle: number;
  high: number;
  /** How much more red than blue there is, and more green than both. Zero is neutral. */
  warmth: number;
  green: number;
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
  const all = { red: 0, green: 0, blue: 0, count: 0 };
  let depth = 0;
  for (let index = 0; index < pixels.length; index += 4) {
    const [red, green, blue] = [pixels[index], pixels[index + 1], pixels[index + 2]];
    const brightness = (0.2126 * red + 0.7152 * green + 0.0722 * blue) / 255;
    const spread = (Math.max(red, green, blue) - Math.min(red, green, blue)) / 255;
    bright.push(brightness);
    depth += spread;
    // Black and white say nothing about color
    if (brightness > 0.08 && brightness < 0.92) {
      all.red += toLight(red);
      all.green += toLight(green);
      all.blue += toLight(blue);
      all.count += 1;
    }
  }
  const sorted = sortBy(bright);
  const at = (part: number) => sorted[Math.floor(part * (sorted.length - 1))];
  const { red, green, blue, count } = all;
  const [warmth, lean] = count === 0 ? [0, 0] : [Math.log2(red / blue), Math.log2(green / Math.sqrt(red * blue))];
  return { low: at(0.05), middle: at(0.5), high: at(0.97), warmth, green: lean, depth: depth / bright.length };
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

/** What the clip that looks right decides. The rest of someone's color work stays. */
const FIXED = { exposure: undefined, contrast: undefined, highlights: undefined, shadows: undefined, warmth: undefined, tint: undefined } satisfies Grade;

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

type Changes = ReadonlyMap<string, Grade>;

export const applyGrades = (timeline: Timeline, grades: Changes): Timeline =>
  [...grades].reduce((current, [id, grade]) => changeClip(current, id, (clip) => ({ grade: cleanGrade(grade), keys: withoutKeys(clip, GRADES) })), timeline);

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
