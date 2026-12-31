
/** What goes along with the words of a finished title. Lengths are parts of the frame's short side. */
export type TitleArt =
  /** A line between the two lines of words, with a little shape in its middle. */
  | { kind: 'rule'; length: number; thick: number; shape?: string; size?: number }
  /** A line on each side of the second line. */
  | { kind: 'sides'; length: number; thick: number; shape?: string; size?: number }
  /** A thin line around everything. */
  | { kind: 'frame'; inset: number; thick: number; round?: number; isDouble?: boolean; isCorners?: boolean }
  /** A line down the left side. */
  | { kind: 'bar'; thick: number }
  /** An area behind the second line. */
  | { kind: 'pill'; round: number }
  /** A shape over the words. */
  | { kind: 'emblem'; shape: string; size: number; gap: number }
  /** Shapes around the words. Places are parts of the whole title. */
  | { kind: 'spread'; shapes: { shape: string; x: number; y: number; size: number; turn?: number; color?: string }[] };

interface Area {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ArtBox {
  /** The frame's short side, in pixels. */
  unit: number;
  width: number;
  height: number;
  /** Where the words are. */
  words: Area;
  second?: Area;
  /** The middle of the room between the two lines. */
  ruleY: number;
  align: 'left' | 'middle' | 'right';
  accent: string;
}

interface Drawing {
  path: string;
  /** Only lines, this wide, instead of an area. */
  line?: number;
}

const turned = (x: number, y: number, angle: number, length: number): string => `${(x + Math.cos(angle) * length).toFixed(1)} ${(y + Math.sin(angle) * length).toFixed(1)}`;
const leaf = (x: number, y: number, angle: number, length: number): string =>
  `M${x} ${y}Q${turned(x, y, angle - 0.62, length * 0.7)} ${turned(x, y, angle, length)}Q${turned(x, y, angle + 0.62, length * 0.7)} ${x} ${y}Z`;
/** Leaves on both sides, smaller toward the tip. */
const TWIG = [14, 36, 57].flatMap((x, index) => [leaf(x, 50, -0.62, 33 - index * 4), leaf(x + 9, 50, 0.62, 31 - index * 4)]).join('');
const FLAKE = Array.from({ length: 6 }, (_, index) => {
  const angle = (index * Math.PI) / 3 - Math.PI / 2;
  const [x, y] = turned(50, 50, angle, 27).split(' ').map(Number);
  return `M50 50L${turned(50, 50, angle, 46)}M${turned(x, y, angle - 0.8, 16)}L${x} ${y}L${turned(x, y, angle + 0.8, 16)}`;
}).join('');
const PETALS = Array.from({ length: 6 }, (_, index) => leaf(50, 50, (index * Math.PI) / 3 - Math.PI / 2, 47)).join('');

const point = (angle: number, reach: number): string => `${(50 + reach * Math.sin(angle)).toFixed(2)} ${(50 - reach * Math.cos(angle)).toFixed(2)}`;
/** A star with this many tips. Inner is how far its corners are from the middle. */
const star = (tips: number, inner: number): string => `M${Array.from({ length: tips * 2 }, (_, index) => point((index * Math.PI) / tips, index % 2 === 0 ? 48 : inner)).join('L')}Z`;

/** In a square of 100. */
const DRAWINGS: Record<string, Drawing> = {
  heart: { path: 'M50 90C20 68 5 50 5 31C5 16 16 7 28 7C38 7 46 13 50 22C54 13 62 7 72 7C84 7 95 16 95 31C95 50 80 68 50 90Z' },
  star: { path: star(5, 21) },
  sparkle: { path: 'M50 2C54 34 66 46 98 50C66 54 54 66 50 98C46 66 34 54 2 50C34 46 46 34 50 2Z' },
  crown: { path: 'M8 82L2 26L28 48L50 12L72 48L98 26L92 82Z' },
  dot: { path: 'M50 3A47 47 0 1 1 49.9 3Z' },
  diamond: { path: 'M50 6L82 50L50 94L18 50Z' },
  twig: { path: `${TWIG}${leaf(74, 50, 0, 25)}M0 48.4L78 49L78 51L0 51.6Z` },
  flake: { path: FLAKE, line: 6 },
  flower: { path: PETALS },
  cap: { path: 'M50 16L99 39L50 62L1 39Z M22 55L50 68L78 55L78 74C66 86 34 86 22 74Z M88 45L92 43L92 68L95 80L85 80L88 68Z' },
  plane: { path: 'M3 47L97 5L41 58Z M47 63L97 5L71 93Z' },
  balloon: { path: 'M50 2C72 2 84 19 84 36C84 55 66 69 54 72L58 79L42 79L46 72C34 69 16 55 16 36C16 19 28 2 50 2Z M49 79L51 79C56 87 45 91 51 99L48.4 99C43 91 53 87 49 79Z' },
  moon: { path: 'M64 5A46 46 0 1 0 95 64A38 38 0 0 1 64 5Z' },
  rings: { path: 'M35 28A27 27 0 1 1 34.9 28ZM65 28A27 27 0 1 1 64.9 28Z', line: 5.5 },
  strip: { path: 'M34 4L66 4L66 96L34 96Z' },
};

const drawShape = (context: CanvasRenderingContext2D, id: string, x: number, y: number, size: number, color: string, turn = 0): void => {
  const drawing = DRAWINGS[id];
  if (!drawing) {
    return;
  }
  const path = new Path2D();
  path.addPath(new Path2D(drawing.path), new DOMMatrix().translate(x, y).rotate(turn).scale(size / 100).translate(-50, -50));
  context.lineJoin = 'round';
  context.lineCap = 'round';
  if (drawing.line) {
    context.strokeStyle = color;
    context.lineWidth = Math.max(1, (drawing.line * size) / 100);
    context.stroke(path);
  } else {
    context.fillStyle = color;
    context.fill(path);
  }
};

/** A line from side to side, or two of them around a shape. */
const drawRule = (context: CanvasRenderingContext2D, { x, y, length, thick, shape, size = 0, color }: { x: number; y: number; length: number; thick: number; shape?: string; size?: number; color: string }): void => {
  const hole = shape ? size * 1.5 : 0;
  context.fillStyle = color;
  if (hole > 0) {
    const half = (length - hole) / 2;
    context.fillRect(x, y - thick / 2, half, thick);
    context.fillRect(x + length - half, y - thick / 2, half, thick);
    drawShape(context, shape!, x + length / 2, y, size, color);
    return;
  }
  context.fillRect(x, y - thick / 2, length, thick);
};

const drawCorners = (context: CanvasRenderingContext2D, { x, y, width, height }: Area, reach: number): void => {
  const path = new Path2D();
  [[x, y, 1, 1], [x + width, y, -1, 1], [x + width, y + height, -1, -1], [x, y + height, 1, -1]].forEach(([left, top, right, down]) => {
    path.moveTo(left + right * reach, top);
    path.lineTo(left, top);
    path.lineTo(left, top + down * reach);
  });
  context.stroke(path);
};

export const SIDE_GAP = 0.022;

/** Draws what belongs to the words. What is behind them has to be first. */
export const drawArt = (context: CanvasRenderingContext2D, art: TitleArt, { unit, width, height, words, second, ruleY, align, accent }: ArtBox): void => {
  const middle = words.x + words.width / 2;
  switch (art.kind) {
    case 'rule': {
      const length = art.length * unit;
      const x = align === 'left' ? words.x : align === 'right' ? words.x + words.width - length : middle - length / 2;
      drawRule(context, { x, y: ruleY, length, thick: Math.max(1, art.thick * unit), shape: art.shape, size: (art.size ?? 0) * unit, color: accent });
      return;
    }
    case 'sides': {
      if (second) {
        const [length, gap, thick, y] = [art.length * unit, SIDE_GAP * unit, Math.max(1, art.thick * unit), second.y + second.height / 2];
        [second.x - gap - length, second.x + second.width + gap].forEach((x, index) => {
          if (art.shape) {
            // The left one looks the other way
            drawShape(context, art.shape, x + length / 2, y, length, accent, index === 0 ? 180 : 0);
          } else {
            drawRule(context, { x, y, length, thick, color: accent });
          }
        });
      }
      return;
    }
    case 'frame': {
      context.strokeStyle = accent;
      context.lineWidth = Math.max(1, art.thick * unit);
      const draw = (inset: number): void => {
        const area = { x: inset, y: inset, width: width - inset * 2, height: height - inset * 2 };
        if (art.isCorners) {
          drawCorners(context, area, unit * 0.055);
          return;
        }
        context.beginPath();
        context.roundRect(area.x, area.y, area.width, area.height, (art.round ?? 0) * unit);
        context.stroke();
      };
      draw(art.inset * unit);
      if (art.isDouble) {
        context.lineWidth = Math.max(1, (art.thick * unit) / 2.5);
        draw((art.inset + art.thick * 2.6) * unit);
      }
      return;
    }
    case 'bar':
      context.fillStyle = accent;
      context.fillRect(words.x - 0.028 * unit, words.y, Math.max(2, art.thick * unit), words.height);
      return;
    case 'pill':
      if (second) {
        context.fillStyle = accent;
        context.beginPath();
        context.roundRect(second.x, second.y, second.width, second.height, Math.min(second.height / 2, art.round * unit));
        context.fill();
      }
      return;
    case 'emblem': {
      const size = art.size * unit;
      const x = align === 'left' ? words.x + size / 2 : align === 'right' ? words.x + words.width - size / 2 : middle;
      drawShape(context, art.shape, x, words.y - (art.gap + art.size / 2) * unit, size, accent);
      return;
    }
    case 'spread': {
      // The ones at the sides stay in the room there, however long the words are
      const side = Math.min(width, unit * 0.9);
      const toX = (x: number): number => (x < 0.25 ? x * side : x > 0.75 ? width - (1 - x) * side : x * width);
      art.shapes.forEach(({ shape, x, y, size, turn, color }) => drawShape(context, shape, toX(x), y * height, size * unit, color ?? accent, turn));
    }
  }
};
