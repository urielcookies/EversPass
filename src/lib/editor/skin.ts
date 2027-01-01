import type { Backdrop } from './backdrop';
import type { Dimensions } from './crop';
import { blur, followGuide } from './surroundings';

/** What to add to each part of a photo to even it out, in the brightness the eye sees. */
export interface SkinMap extends Dimensions {
  /** Red, green and blue, and nothing. */
  data: Float32Array;
}

const GAMMA = 1 / 2.2;
/** Everything finer than this is texture, and stays. A share of the longest side, like the next one. */
const TEXTURE_SIZE = 1 / 1024;
/** Blotches up to about this size are evened out. */
const BLOTCH_SIZE = 0.011;
/** Differences larger than this are edges, like eyes, lips and hair. */
const EDGE_STRENGTH = 0.0035;

/** Leaves out the finest texture on purpose, so the photo keeps its own. */
export const createSkinMap = ({ width, height, data }: Backdrop): SkinMap => {
  const size = { width, height };
  const longEdge = Math.max(width, height);
  const textureRadius = Math.max(1, Math.round(TEXTURE_SIZE * longEdge));
  const blotchRadius = Math.max(2, Math.round(BLOTCH_SIZE * longEdge));
  const count = width * height;
  const fine = [0, 1, 2].map((channel) => {
    const values = new Float32Array(count);
    for (let index = 0; index < count; index += 1) {
      values[index] = Math.max(data[index * 4 + channel], 0) ** GAMMA;
    }
    return blur(values, size, textureRadius);
  });
  const result = new Float32Array(count * 4);
  // Each color follows its own edges, or what lies next to the skin would tint it
  fine.forEach((values, channel) => {
    const { slope, base } = followGuide(values, values, size, blotchRadius, EDGE_STRENGTH);
    for (let index = 0; index < count; index += 1) {
      result[index * 4 + channel] = slope[index] * values[index] + base[index] - values[index];
    }
  });
  return { width, height, data: result };
};
