export type Point = [number, number];
export type Curve = [Point, Point, Point, Point];

export interface FilmFrame {
  x: number;
  y: number;
  angle: number;
}

const STEPS = 200;

const pointAt = ([a, b, c, d]: Curve, t: number): Point => {
  const u = 1 - t;
  const mix = (i: 0 | 1): number =>
    u ** 3 * a[i] + 3 * u ** 2 * t * b[i] + 3 * u * t ** 2 * c[i] + t ** 3 * d[i];
  return [mix(0), mix(1)];
};

export const toPath = (curves: Curve[]): string =>
  curves.map(([a, b, c, d], i) => `${i === 0 ? `M${a.join(' ')} ` : ''}C${b.join(' ')} ${c.join(' ')} ${d.join(' ')}`).join(' ');

/** Evenly spaced positions along the curves, by real distance travelled. */
export const framesAlong = (curves: Curve[], spacing: number): FilmFrame[] => {
  const points = curves.flatMap((curve) => Array.from({ length: STEPS }, (_, i) => pointAt(curve, i / (STEPS - 1))));
  const frames: FilmFrame[] = [];
  let travelled = spacing / 2;

  points.slice(1).forEach(([x, y], i) => {
    const [px, py] = points[i];
    travelled += Math.hypot(x - px, y - py);
    if (travelled >= spacing) {
      travelled -= spacing;
      frames.push({ x, y, angle: (Math.atan2(y - py, x - px) * 180) / Math.PI });
    }
  });

  return frames;
};
