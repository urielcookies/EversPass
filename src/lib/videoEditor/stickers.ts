import type { StickerLoop, TitleText } from './types';

interface Shape {
  id: string;
  name: string;
  /** In a square of 100. */
  path: string;
  color: string;
  /** Only lines, this wide, instead of an area. */
  line?: number;
}

const point = (angle: number, reach: number): string => `${(50 + reach * Math.sin(angle)).toFixed(2)} ${(50 - reach * Math.cos(angle)).toFixed(2)}`;
/** A star with this many tips. Inner is how far its corners are from the middle. */
const star = (tips: number, inner: number): string => `M${Array.from({ length: tips * 2 }, (_, index) => point((index * Math.PI) / tips, index % 2 === 0 ? 48 : inner)).join('L')}Z`;

export const SHAPES: Shape[] = [
  { id: 'heart', name: 'Heart', color: '#e5484d', path: 'M50 90C20 68 5 50 5 31C5 16 16 7 28 7C38 7 46 13 50 22C54 13 62 7 72 7C84 7 95 16 95 31C95 50 80 68 50 90Z' },
  { id: 'star', name: 'Star', color: '#f4c95d', path: star(5, 21) },
  { id: 'sparkle', name: 'Sparkle', color: '#ffffff', path: 'M50 2C54 34 66 46 98 50C66 54 54 66 50 98C46 66 34 54 2 50C34 46 46 34 50 2Z' },
  { id: 'burst', name: 'Burst', color: '#f08a6b', path: star(14, 35) },
  { id: 'bolt', name: 'Lightning', color: '#f4c95d', path: 'M60 2L16 56L44 56L36 98L84 40L54 40Z' },
  { id: 'crown', name: 'Crown', color: '#f4c95d', path: 'M8 82L2 26L28 48L50 12L72 48L98 26L92 82Z' },
  { id: 'arrow', name: 'Arrow', color: '#ffffff', path: 'M4 38L56 38L56 14L96 50L56 86L56 62L4 62Z' },
  { id: 'curve', name: 'Curved arrow', color: '#ffffff', line: 9, path: 'M10 22C52 10 82 34 80 82M58 64L80 86L96 58' },
  { id: 'circle', name: 'Circle around it', color: '#e5484d', line: 6, path: 'M62 12C30 2 6 24 6 50C6 78 30 92 54 90C80 88 96 68 93 44C90 22 66 8 34 14' },
  { id: 'underline', name: 'Underline', color: '#f4c95d', line: 8, path: 'M4 44C34 32 66 32 96 40C64 44 34 52 16 62C44 56 66 56 84 60' },
  { id: 'bubble', name: 'Speech bubble', color: '#ffffff', path: 'M18 8L82 8C92 8 98 14 98 24L98 54C98 64 92 70 82 70L46 70L22 92L26 70L18 70C8 70 2 64 2 54L2 24C2 14 8 8 18 8Z' },
  { id: 'check', name: 'Check mark', color: '#8fd0ac', line: 15, path: 'M12 54L38 80L88 22' },
  { id: 'cross', name: 'Cross', color: '#e5484d', line: 15, path: 'M18 18L82 82M82 18L18 82' },
  { id: 'dot', name: 'Dot', color: '#8fb8e8', path: 'M50 3A47 47 0 1 1 49.9 3Z' },
];

export const EMOJIS = [
  '😂', '🤣', '😍', '🥰', '😎', '🥳', '😭', '😱', '🤯', '😴', '😡', '🤔', '🙄', '😇', '🤩', '😜',
  '❤️', '💔', '💯', '🔥', '✨', '⭐', '🎉', '🎂', '🎁', '🎈', '👀', '👏', '🙌', '👍', '👎', '🙏',
  '💪', '👋', '✌️', '👑', '💍', '🎵', '📸', '🎬', '🌹', '🌈', '☀️', '🌙', '🌊', '✈️', '🚗', '🏠',
  '🐶', '🐱', '🦋', '🍕', '🍔', '🍩', '☕', '🍻', '⚽', '🏆', '⏰', '📍', '💰', '💡', '✅', '❌',
];

export const STICKER_LOOPS: { id: StickerLoop; name: string }[] = [
  { id: 'wiggle', name: 'Wiggles' },
  { id: 'beat', name: 'Beats' },
  { id: 'float', name: 'Floats' },
  { id: 'spin', name: 'Spins' },
];

export const getShape = (sticker: string): Shape | undefined => SHAPES.find(({ id }) => id === sticker);

/** As a part of the frame's short side, before someone changes it. */
const SIZE = 0.3;
/** Drawn with more pixels than it needs at first, because people make stickers larger. */
const DETAIL = 2;
/** The room around it, for its edge and its shadow. */
const EDGE = 0.12;

export const drawSticker = ({ sticker = '', color }: Pick<TitleText, 'sticker' | 'color'>, frameWidth: number, frameHeight: number) => {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) {
    return null;
  }
  const side = Math.min(frameWidth, frameHeight) * SIZE;
  const full = Math.ceil(side * DETAIL);
  Object.assign(canvas, { width: full, height: full });
  const inner = full * (1 - 2 * EDGE);
  context.shadowColor = 'rgb(0 0 0 / 0.35)';
  context.shadowBlur = full * 0.03;
  context.shadowOffsetY = full * 0.008;
  const shape = getShape(sticker);
  if (shape) {
    const path = new Path2D();
    path.addPath(new Path2D(shape.path), new DOMMatrix().translate(full * EDGE, full * EDGE).scale(inner / 100));
    context.lineJoin = 'round';
    context.lineCap = 'round';
    // White around it like a real sticker, and dark around a white one
    const border = color.toLowerCase() === '#ffffff' ? '#111411' : '#ffffff';
    const line = ((shape.line ?? 0) * inner) / 100;
    context.strokeStyle = border;
    context.lineWidth = line + full * 0.045;
    context.stroke(path);
    context.shadowColor = 'transparent';
    context.strokeStyle = color;
    context.fillStyle = color;
    if (shape.line) {
      context.lineWidth = line;
      context.stroke(path);
    } else {
      context.fill(path);
    }
  } else {
    context.font = `${inner * 0.86}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
    context.textAlign = 'center';
    context.textBaseline = 'alphabetic';
    const { actualBoundingBoxAscent: above, actualBoundingBoxDescent: below } = context.measureText(sticker);
    context.fillText(sticker, full / 2, full / 2 + (above - below) / 2);
  }
  return { canvas, width: side / frameWidth, height: side / frameHeight };
};

/** How far a sticker is in what it does again and again. Seconds is since it came. */
export const getLoop = (loop: StickerLoop | undefined, seconds: number): { turn: number; zoom: number; down: number } => {
  const round = seconds * Math.PI * 2;
  switch (loop) {
    case 'wiggle':
      return { turn: 9 * Math.sin(round * 1.6), zoom: 1, down: 0 };
    case 'beat':
      return { turn: 0, zoom: 1 + 0.13 * Math.max(0, Math.sin(round * 1.2)) ** 2, down: 0 };
    case 'float':
      return { turn: 0, zoom: 1, down: 0.018 * Math.sin(round * 0.5) };
    case 'spin':
      return { turn: (seconds * 120) % 360, zoom: 1, down: 0 };
    default:
      return { turn: 0, zoom: 1, down: 0 };
  }
};
