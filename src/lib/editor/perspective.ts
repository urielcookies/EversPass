import type { Dimensions, Point } from './crop';
import { movePoints } from './lens';
import type { Crop, Edits } from './types';

export type Perspective = Pick<Crop, 'vertical' | 'horizontal'>;

/** Rows of a 3 by 3 matrix. Positions go from -1 to 1 across the photo, with 0 in the middle. */
export type Warp = [number, number, number, number, number, number, number, number, number];

export const NO_PERSPECTIVE: Perspective = { vertical: 0, horizontal: 0 };

/** How much larger one side gets than the middle, at the end of the slider. */
const MAX_LEAN = 0.4;

export const hasPerspective = ({ vertical, horizontal }: Perspective): boolean => vertical !== 0 || horizontal !== 0;

export const isSamePerspective = (a: Perspective, b: Perspective): boolean =>
  a.vertical === b.vertical && a.horizontal === b.horizontal;

const multiply = (a: Warp, b: Warp): Warp =>
  Array.from({ length: 9 }, (_, index) => {
    const row = Math.floor(index / 3) * 3;
    const column = index % 3;
    return a[row] * b[column] + a[row + 1] * b[column + 3] + a[row + 2] * b[column + 6];
  }) as Warp;

const invert = ([a, b, c, d, e, f, g, h, i]: Warp): Warp => {
  const size = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  return [
    e * i - f * h, c * h - b * i, b * f - c * e,
    f * g - d * i, a * i - c * g, c * d - a * f,
    d * h - e * g, b * g - a * h, a * e - b * d,
  ].map((value) => value / size) as Warp;
};

/**
 * Where each point of the straightened photo comes from. It never reaches outside the photo, so no
 * empty corners appear. Part of the narrow side is lost for that, shared with a little stretching.
 */
export const getWarp = ({ vertical, horizontal }: Perspective): Warp => {
  const up = (-vertical / 100) * MAX_LEAN;
  const side = (-horizontal / 100) * MAX_LEAN;
  const upright: Warp = [1 - Math.abs(up), 0, 0, 0, 1 - Math.abs(up) / 2, up / 2, 0, up, 1];
  const sideways: Warp = [1 - Math.abs(side) / 2, 0, side / 2, 0, 1 - Math.abs(side), 0, side, 0, 1];
  return multiply(upright, sideways);
};

const apply = ([a, b, c, d, e, f, g, h, i]: Warp, { x, y }: Point): Point => {
  const depth = g * x + h * y + i;
  return { x: (a * x + b * y + c) / depth, y: (d * x + e * y + f) / depth };
};

/** Keeps masks and removed spots on the same part of the picture. */
export const moveWithPerspective = (
  edits: Pick<Edits, 'masks' | 'spots'>,
  from: Perspective,
  to: Perspective,
): Pick<Edits, 'masks' | 'spots'> => {
  const warp = multiply(invert(getWarp(to)), getWarp(from));
  return movePoints(edits, ({ x, y }) => {
    const moved = apply(warp, { x: x * 2 - 1, y: y * 2 - 1 });
    return { x: (moved.x + 1) / 2, y: (moved.y + 1) / 2 };
  });
};

/** Shows the change on a photo that hasn't been straightened yet, so the slider follows the finger. */
export const getPerspectiveStyle = (
  perspective: Perspective,
  { width, height }: Dimensions,
): { transform: string; clipPath: string } | undefined => {
  if (!hasPerspective(perspective)) {
    return undefined;
  }
  const warp = getWarp(perspective);
  const [a, b, c, d, e, f, g, h, i] = invert(warp);
  const right = width / 2;
  const down = height / 2;
  const columns = [
    a, (d * down) / right, 0, g / right,
    (b * right) / down, e, 0, h / down,
    0, 0, 1, 0,
    c * right, f * down, 0, i,
  ];
  const corners = [
    { x: -1, y: -1 },
    { x: 1, y: -1 },
    { x: 1, y: 1 },
    { x: -1, y: 1 },
  ].map((corner) => apply(warp, corner));
  return {
    transform: `matrix3d(${columns.join()})`,
    clipPath: `polygon(${corners.map(({ x, y }) => `${(x + 1) * 50}% ${(y + 1) * 50}%`).join()})`,
  };
};
