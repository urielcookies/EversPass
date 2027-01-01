import type { Backdrop } from './backdrop';
import type { Dimensions } from './crop';
import { blur } from './surroundings';

/** The light of a photo after it was scattered, like a mist filter in front of the lens does. */
export interface GlowMap extends Dimensions {
  /** Red, green and blue in linear light, and nothing. */
  data: Float32Array;
}

/** How far light travels, as shares of the longest side, and how much of it goes that far. */
const SPREADS = [
  { reach: 0.004, share: 0.5 },
  { reach: 0.014, share: 0.35 },
  { reach: 0.04, share: 0.15 },
];
/** Lights are brighter than a photo can show, so what is nearly white counts for more. */
const LIGHT_BOOST = 0.8;
const ROUNDS = 3;

const halve = ({ width, height, data }: Backdrop): Backdrop => {
  const size = { width: Math.max(1, Math.floor(width / 2)), height: Math.max(1, Math.floor(height / 2)) };
  const small = new Float32Array(size.width * size.height * 4);
  for (let y = 0; y < size.height; y += 1) {
    for (let x = 0; x < size.width; x += 1) {
      for (let channel = 0; channel < 3; channel += 1) {
        const at = (y * 2 * width + x * 2) * 4 + channel;
        const right = width > 1 ? 4 : 0;
        const below = height > 1 ? width * 4 : 0;
        small[(y * size.width + x) * 4 + channel] = (data[at] + data[at + right] + data[at + below] + data[at + right + below]) / 4;
      }
    }
  }
  return { ...size, data: small };
};

export const createGlowMap = (backdrop: Backdrop): GlowMap => {
  const { width, height, data } = halve(backdrop);
  const size = { width, height };
  const count = width * height;
  const longEdge = Math.max(width, height);
  const result = new Float32Array(count * 4);
  [0, 1, 2].forEach((channel) => {
    const light = new Float32Array(count);
    for (let index = 0; index < count; index += 1) {
      const level = Math.min(1, data[index * 4] * 0.2126 + data[index * 4 + 1] * 0.7152 + data[index * 4 + 2] * 0.0722);
      light[index] = data[index * 4 + channel] * (1 + LIGHT_BOOST * level ** 4);
    }
    SPREADS.forEach(({ reach, share }) => {
      let spread: Float32Array = light;
      for (let round = 0; round < ROUNDS; round += 1) {
        spread = blur(spread, size, Math.max(1, Math.round(reach * longEdge)));
      }
      for (let index = 0; index < count; index += 1) {
        result[index * 4 + channel] += spread[index] * share;
      }
    });
  });
  return { width, height, data: result };
};
