import type { Dimensions } from './crop';

/** Averages the square around each pixel, in the same time however large the square is. */
export const blur = (values: Float32Array, { width, height }: Dimensions, radius: number): Float32Array => {
  if (radius < 1) {
    return values;
  }
  const middle = new Float32Array(values.length);
  const result = new Float32Array(values.length);
  const pass = (from: Float32Array, to: Float32Array, length: number, lines: number, step: number, lineStep: number) => {
    for (let line = 0; line < lines; line += 1) {
      const start = line * lineStep;
      let total = 0;
      let count = 0;
      for (let index = 0; index < Math.min(radius, length); index += 1) {
        total += from[start + index * step];
        count += 1;
      }
      for (let index = 0; index < length; index += 1) {
        if (index + radius < length) {
          total += from[start + (index + radius) * step];
          count += 1;
        }
        if (index - radius - 1 >= 0) {
          total -= from[start + (index - radius - 1) * step];
          count -= 1;
        }
        to[start + index * step] = total / count;
      }
    }
  };
  pass(values, middle, width, height, 1, width);
  pass(middle, result, height, width, width, 1);
  return result;
};

const multiply = (a: Float32Array, b: Float32Array): Float32Array => a.map((value, index) => value * b[index]);

/** Finds, for each place, the straight line that best turns the guide's brightness into the values around it. */
export const followGuide = (
  guide: Float32Array,
  values: Float32Array,
  size: Dimensions,
  radius: number,
  edgeStrength: number,
): { slope: Float32Array; base: Float32Array } => {
  const guideMean = blur(guide, size, radius);
  const valueMean = blur(values, size, radius);
  const together = blur(multiply(guide, values), size, radius);
  const squares = blur(multiply(guide, guide), size, radius);
  const slope = guideMean.map(
    (mean, index) => (together[index] - mean * valueMean[index]) / (squares[index] - mean * mean + edgeStrength),
  );
  const base = valueMean.map((mean, index) => mean - slope[index] * guideMean[index]);
  return { slope: blur(slope, size, radius), base: blur(base, size, radius) };
};
