import type { CaptionStyle } from './captions';
import { getFont } from './fonts';
import type { DrawnTitle } from './titles';

const WIDEST = 0.88;
const LEADING = 1.22;

interface Row {
  words: { text: string; index: number; width: number }[];
  width: number;
}

/** Dark letters on light colors, and the other way around. */
const getReadable = (background: string): string => {
  const [red, green, blue] = [1, 3, 5].map((at) => parseInt(background.slice(at, at + 2), 16));
  return red * 0.299 + green * 0.587 + blue * 0.114 > 140 ? '#111411' : '#ffffff';
};

/** The style with another color for the word that is being said, which can be its letters or what's behind it. */
const lightUp = (style: CaptionStyle, color: string | undefined): CaptionStyle => {
  if (!color) {
    return style;
  }
  return style.active === 'box' ? { ...style, activeBox: color, activeColor: getReadable(color) } : { ...style, activeColor: color };
};

/** For highlighted words where the style has no color for them. */
const HIGHLIGHT = '#ffd84a';
export const getHighlight = (usual: CaptionStyle, activeColor?: string): string => {
  const style = lightUp(usual, activeColor);
  return (style.active === 'box' ? style.activeBox : style.activeColor) ?? HIGHLIGHT;
};

/**
 * Browsers on some systems round every letter to whole pixels, so the same words take more or less room in a small preview than in the exported video.
 * Only there, because this also changes the edges of letters a little.
 */
const keepWidths = (context: CanvasRenderingContext2D, style: CaptionStyle): void => {
  context.font = getFont(style, 10.4);
  if ([...'inoat'].every((letter) => Number.isInteger(context.measureText(letter).width))) {
    context.textRendering = 'geometricPrecision';
  }
};

/** Draws a caption for a frame of this size, with the word that is being said. */
export const drawCaption = (texts: readonly string[], active: number, usual: CaptionStyle, color: string, size: number, frameWidth: number, frameHeight: number, activeColor?: string, lit: readonly number[] = []): DrawnTitle | null => {
  const style = lightUp(usual, activeColor);
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  const shown = texts.map((text, index) => ({ text: style.isUpper ? text.toLocaleUpperCase() : text, index })).filter(({ index }) => style.active !== 'only' || index === active);
  if (!context || shown.length === 0) {
    return null;
  }
  const unit = Math.min(frameWidth, frameHeight);
  const widest = frameWidth * WIDEST;
  let letters = style.size * size * unit;
  keepWidths(context, style);
  context.font = getFont(style, letters);
  // One long word gets smaller instead of leaving the frame
  letters *= Math.min(1, widest / Math.max(...shown.map(({ text }) => context.measureText(text).width)));
  context.font = getFont(style, letters);
  const space = context.measureText(' ').width;

  const rows: Row[] = [];
  const whole = shown.reduce((sum, { text }) => sum + context.measureText(text).width + space, -space);
  // Two rows of about the same length look calmer than a full one with a single word under it
  const goal = whole <= widest ? widest : Math.min(widest, (whole / Math.ceil(whole / widest)) * 1.12);
  shown.forEach(({ text, index }) => {
    const { width } = context.measureText(text);
    const row = rows.at(-1);
    if (row && row.width + space + width <= goal) {
      row.words.push({ text, index, width });
      row.width += space + width;
    } else {
      rows.push({ words: [{ text, index, width }], width });
    }
  });

  const padding = Math.ceil(letters * (style.box ? 0.5 : 0.35));
  const width = Math.max(...rows.map((row) => row.width));
  canvas.width = Math.ceil(width + padding * 2);
  canvas.height = Math.ceil(rows.length * letters * LEADING + padding * (style.box ? 1.2 : 2));
  if (style.box) {
    context.fillStyle = style.box;
    context.beginPath();
    context.roundRect(0, 0, canvas.width, canvas.height, letters * 0.28);
    context.fill();
  }
  // A canvas forgets its settings when its size changes
  keepWidths(context, style);
  context.font = getFont(style, letters);
  context.textBaseline = 'alphabetic';
  context.lineJoin = 'round';
  const top = (canvas.height - rows.length * letters * LEADING) / 2;
  const draw = (paint: (text: string, x: number, y: number, isActive: boolean, width: number, index: number) => void) =>
    rows.forEach((row, line) => {
      let x = (canvas.width - row.width) / 2;
      row.words.forEach(({ text, index, width: wide }) => {
        paint(text, x, top + letters * LEADING * (line + 0.5) + letters * 0.36, index === active, wide, index);
        x += wide + space;
      });
    });
  if (style.outline) {
    context.lineWidth = letters * style.outline;
    // Dark letters need a light line around them
    const hasDarkLit = getReadable(getHighlight(usual, activeColor)) === '#ffffff';
    draw((text, x, y, isActive, _, index) => {
      if (!(isActive && style.active === 'box')) {
        context.strokeStyle = hasDarkLit && !isActive && lit.includes(index) ? 'rgb(255 255 255 / 0.9)' : 'rgb(0 0 0 / 0.82)';
        context.strokeText(text, x, y);
      }
    });
  }
  draw((_, x, y, isActive, wide) => {
    if (isActive && style.activeBox) {
      context.fillStyle = style.activeBox;
      context.beginPath();
      context.roundRect(x - letters * 0.16, y - letters * 0.88, wide + letters * 0.32, letters * 1.1, letters * 0.18);
      context.fill();
    }
  });
  draw((text, x, y, isActive, _, index) => {
    context.fillStyle = isActive && (style.active === 'color' || style.active === 'box') ? (style.activeColor ?? color) : lit.includes(index) ? getHighlight(usual, activeColor) : color;
    context.fillText(text, x, y);
  });
  return { canvas, width: canvas.width / frameWidth, height: canvas.height / frameHeight };
};
