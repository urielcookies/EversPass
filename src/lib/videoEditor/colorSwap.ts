import { clamp } from 'lodash-es';
import type { LutTable } from './cube';
import type { ColorSwap, Rgb } from './types';

/** Lightness, green to red, and blue to yellow, where equal steps look equally far apart. */
type Lab = [light: number, red: number, yellow: number];

const STEPS = 33;
/** Tables that were made last, so the preview, small pictures and the export share them. */
const KEPT = 12;
/** Below this, a color is as good as gray. */
const PALE = 0.03;
/** How different gray is from any color. */
const GRAY_AWAY = 0.17;
/** How far from the chosen color the slider reaches, from its left end to its right end. */
const [NEAREST, FARTHEST] = [0.02, 0.24];

export const USUAL_SWAP = { reach: 0.3, softness: 0.4 } as const;

const toLinear = (value: number): number => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
const toScreen = (value: number): number => (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055);
const smoothstep = (from: number, to: number, value: number): number => {
  const part = clamp((value - from) / (to - from), 0, 1);
  return part * part * (3 - 2 * part);
};

const toLab = (rgb: Rgb): Lab => {
  const [red, green, blue] = rgb.map(toLinear);
  const long = Math.cbrt(0.4122214708 * red + 0.5363325363 * green + 0.0514459929 * blue);
  const middle = Math.cbrt(0.2119034982 * red + 0.6806995451 * green + 0.1073969566 * blue);
  const short = Math.cbrt(0.0883024619 * red + 0.2817188376 * green + 0.6299787005 * blue);
  return [
    0.2104542553 * long + 0.793617785 * middle - 0.0040720468 * short,
    1.9779984951 * long - 2.428592205 * middle + 0.4505937099 * short,
    0.0259040371 * long + 0.7827717662 * middle - 0.808675766 * short,
  ];
};

const toLight = ([light, red, yellow]: Lab): Rgb => {
  const long = (light + 0.3963377774 * red + 0.2158037573 * yellow) ** 3;
  const middle = (light - 0.1055613458 * red - 0.0638541728 * yellow) ** 3;
  const short = (light - 0.0894841775 * red - 1.291485548 * yellow) ** 3;
  return [4.0767416621 * long - 3.3077115913 * middle + 0.2309699292 * short, -1.2684380046 * long + 2.6097574011 * middle - 0.3413193965 * short, -0.0041960863 * long - 0.7034186147 * middle + 1.707614701 * short];
};

/** Too vivid for the screen, so it loses color until it fits, and keeps its brightness. */
const toRgb = (lab: Lab): Rgb => {
  const gray = clamp(lab[0], 0, 1) ** 3;
  const light = toLight([clamp(lab[0], 0, 1), lab[1], lab[2]]);
  const room = Math.min(1, ...light.map((value) => (value > 1 ? (1 - gray) / (value - gray) : value < 0 ? gray / (gray - value) : 1)));
  return light.map((value) => clamp(toScreen(clamp(gray + (value - gray) * room, 0, 1)), 0, 1)) as unknown as Rgb;
};

const getChroma = ([, red, yellow]: Lab): number => Math.hypot(red, yellow);

/** From 0 for gray to 1. */
const hasColorIn = (color: Lab): number => smoothstep(PALE / 2, PALE * 1.5, getChroma(color));

/** How different two colors are. Another color counts most, and light and shadow on the same wall count little. */
const getDistance = (color: Lab, from: Lab): number => {
  // In the shade, the same wall is darker and also less colorful
  const shade = clamp(color[0] / Math.max(from[0], 0.05), 0.5, 1.4);
  const [red, yellow] = [from[1] * shade, from[2] * shade];
  const chroma = getChroma(color) - Math.hypot(red, yellow);
  const hue = Math.max((color[1] - red) ** 2 + (color[2] - yellow) ** 2 - chroma ** 2, 0);
  // Gray things next to a wall with a soft color are not a part of it
  const missing = hasColorIn(from) * (-chroma / Math.max(Math.hypot(red, yellow), 0.001)) * GRAY_AWAY;
  const paler = chroma < 0 ? Math.max(-chroma * 0.8, missing) : chroma * 0.35;
  // Without a color, only its brightness tells a gray thing from the rest of the picture
  const lighter = (color[0] - from[0]) * (0.2 + 0.6 * (1 - hasColorIn(from)));
  return Math.sqrt(hue + paler ** 2 + lighter ** 2);
};

/** Paints over one color. Light, shadow and texture stay, like on a wall with new paint. */
export const makeSwap = ({ from, to = from, reach, softness }: ColorSwap): ((rgb: Rgb) => Rgb) => {
  const [old, next] = [toLab(from), toLab(to)];
  const near = NEAREST + (FARTHEST - NEAREST) * reach;
  const far = near * (1 + 1.5 * softness) + 0.004;
  const oldChroma = getChroma(old);
  // Paint takes away the same share of light everywhere
  const paint = clamp(next[0] / Math.max(old[0], 0.05), 0.2, 4);
  const hasColor = hasColorIn(old);
  return (rgb) => {
    const color = toLab(rgb);
    const share = 1 - smoothstep(near, far, getDistance(color, old));
    if (share === 0) {
      return rgb;
    }
    const shade = color[0] / Math.max(old[0], 0.05);
    // How much of the old color is there. A shiny spot is paler, and stays paler
    const along = oldChroma > 0 ? (color[1] * old[1] + color[2] * old[2]) / oldChroma ** 2 : shade;
    const amount = hasColor * clamp(along, 0, 1.6) + (1 - hasColor) * shade;
    const light = color[0] * paint;
    const rest = [1, 2].map((index) => color[index] - old[index] * (hasColor * along + (1 - hasColor) * shade));
    const painted = toRgb([light, next[1] * amount + rest[0], next[2] * amount + rest[1]]);
    return rgb.map((value, index) => value + (painted[index] - value) * share) as unknown as Rgb;
  };
};

const known = new WeakMap<ColorSwap, LutTable>();
const tables = new Map<string, LutTable>();

/** The change as a table, so it is drawn the way LUTs are. */
export const getSwapTable = (swap: ColorSwap): LutTable => {
  const before = known.get(swap);
  if (before) {
    return before;
  }
  const { from, to, reach, softness } = swap;
  const key = JSON.stringify([from, to, reach, softness]);
  let table = tables.get(key);
  if (!table) {
    const change = makeSwap(swap);
    const values = new Float32Array(STEPS ** 3 * 3);
    for (let index = 0; index < STEPS ** 3; index += 1) {
      const rgb: Rgb = [(index % STEPS) / (STEPS - 1), (Math.floor(index / STEPS) % STEPS) / (STEPS - 1), Math.floor(index / STEPS ** 2) / (STEPS - 1)];
      values.set(change(rgb), index * 3);
    }
    table = { size: STEPS, values, from: [0, 0, 0], to: [1, 1, 1], isPassing: true };
    tables.set(key, table);
    if (tables.size > KEPT) {
      tables.delete([...tables.keys()][0]);
    }
  }
  known.set(swap, table);
  return table;
};

/** What will also be taken along, because it has nearly the same color. */
export const getRisk = (from: Rgb): 'gray' | 'skin' | null => {
  const lab = toLab(from);
  const [chroma, hue] = [getChroma(lab), (Math.atan2(lab[2], lab[1]) * 180) / Math.PI];
  return chroma < PALE ? 'gray' : hue > 25 && hue < 85 && chroma < 0.15 && lab[0] > 0.3 ? 'skin' : null;
};

/** For a color inside one thing, where nothing else can change along with it. */
export const getInsideSwap = (from: Rgb): ColorSwap => ({ ...USUAL_SWAP, from, reach: getRisk(from) === 'gray' ? 1 : 0.5 });

export const toHex = (rgb: Rgb): string => `#${rgb.map((value) => Math.round(value * 255).toString(16).padStart(2, '0')).join('')}`;
export const fromHex = (hex: string): Rgb => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255) as unknown as Rgb;
