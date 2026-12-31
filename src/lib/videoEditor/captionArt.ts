import { clamp } from 'lodash-es';
import { getStyleOf, type CaptionLine, type CaptionStyle } from './captions';
import { getFont } from './fonts';
import { toPaint, type DrawnTitle } from './titles';
import { toSeconds, type CaptionLook, type CaptionMoves, type TextBackground, type TextOutline, type TextShadow } from './types';

const WIDEST = 0.88;
const LEADING = 1.22;
const CORNERS = 0.28;

/** How far a hard shadow goes to the right and down, as a part of the letters. */
const HARD_SHADOW = 0.06;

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

type StyledLook = CaptionLook & { style: string };

export interface ShownCaption {
  color: string;
  /** For the word that is being said, and the ones someone highlighted. */
  activeColor: string;
  background: TextBackground | null;
  outline: TextOutline | null;
  shadow: TextShadow | null;
  moves: CaptionMoves;
}

/** How captions look right now, with what the style decides where nobody chose anything. */
export const getShownCaption = (look: StyledLook): ShownCaption => {
  const style = getStyleOf(look);
  const { box, corners = CORNERS, outline, shadow = null, moves = 'whole' } = style;
  return {
    color: look.color ?? style.color,
    activeColor: getHighlight(style, look.activeColor),
    background: look.background === undefined ? (box ? { ...box, round: Math.round(corners * style.size * (look.size ?? 1) * 1000) / 1000 } : null) : look.background,
    outline: look.outline === undefined ? (outline ? { color: '#000000', opacity: 0.82, width: outline } : null) : look.outline,
    shadow: look.shadow === undefined ? shadow : look.shadow,
    moves: look.moves ?? moves,
  };
};

/** What shows of a caption at a time. Without a number of words, all of them do. */
export interface CaptionMoment {
  active: number;
  shown?: number;
  /** How many letters of the last word that shows are there. */
  letters?: number;
  /** How large the last word that shows is. */
  grow?: number;
}

/** Seconds that a word takes to pop up, and the pictures for it. */
const POP = { seconds: 0.2, steps: 8 };
/** The most seconds that a letter takes. */
const TYPING = 0.07;

/** A little too large before it's right. */
const getGrow = (part: number): number => {
  const left = part - 1;
  return 0.5 + 0.5 * (1 + 3.6 * left ** 3 + 2.6 * left ** 2);
};

/** Whether a caption comes as one piece. One that only shows a single word does that too. */
export const isWhole = (look: StyledLook): boolean => {
  const { moves } = getShownCaption(look);
  return moves === 'whole' || (moves === 'words' && getStyleOf(look).active === 'only');
};

export const getCaptionMoment = (look: StyledLook, words: CaptionLine['words'], active: number, time: number): CaptionMoment => {
  if (isWhole(look)) {
    return { active };
  }
  const { moves } = getShownCaption(look);
  const { text, start, end } = words[active];
  const since = Math.max(0, toSeconds(time - start));
  const { length } = [...text];
  return {
    active,
    shown: active + 1,
    ...(moves === 'typed' && { letters: clamp(Math.ceil((since / Math.max(0.01, Math.min(toSeconds(end - start), length * TYPING))) * length), 1, length) }),
    ...(moves === 'pop' && { grow: getGrow(Math.round(clamp(since / POP.seconds, 0, 1) * POP.steps) / POP.steps) }),
  };
};

const makeCanvas = (width: number, height: number) => Object.assign(document.createElement('canvas'), { width, height });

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

/** Draws a caption for a frame of this size, at a moment. */
export const drawCaption = (texts: readonly string[], moment: CaptionMoment, look: StyledLook, frameWidth: number, frameHeight: number, lit: readonly number[] = []): DrawnTitle | null => {
  const { active, shown: count = texts.length, letters: typed, grow } = moment;
  const { activeColor, size = 1 } = look;
  const usual = getStyleOf(look);
  const { color, background, outline, shadow } = getShownCaption(look);
  const style = lightUp(usual, activeColor);
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  const shown = texts.map((text, index) => ({ text: style.isUpper ? text.toLocaleUpperCase() : text, index })).filter(({ index }) => style.active !== 'only' || index === active);
  if (!context || shown.length === 0) {
    return null;
  }
  const unit = Math.min(frameWidth, frameHeight);
  const widest = frameWidth * WIDEST;
  const leading = style.leading ?? LEADING;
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

  const padding = Math.ceil(letters * (background ? 0.5 : 0.35));
  // A shadow needs room around everything
  const edge = shadow ? Math.ceil(shadow.kind === 'glow' ? unit * 0.06 : shadow.kind === 'hard' ? letters * HARD_SHADOW : unit * 0.024) : 0;
  const width = Math.max(...rows.map((row) => row.width));
  canvas.width = Math.ceil(width + padding * 2) + edge * 2;
  canvas.height = Math.ceil(rows.length * letters * leading + padding * (background ? 1.2 : 2)) + edge * 2;
  if (background) {
    context.fillStyle = toPaint(background.color, background.opacity);
    context.beginPath();
    context.roundRect(edge, edge, canvas.width - edge * 2, canvas.height - edge * 2, look.background ? background.round * unit : letters * (style.corners ?? CORNERS));
    context.fill();
  }
  // As one picture, so words don't throw their shadow on each other
  const picture = shadow && makeCanvas(canvas.width, canvas.height);
  const target = picture?.getContext('2d') ?? context;
  // A canvas forgets its settings when its size changes
  keepWidths(target, style);
  target.font = getFont(style, letters);
  target.textBaseline = 'alphabetic';
  target.lineJoin = 'round';
  const top = (canvas.height - rows.length * letters * leading) / 2;
  const draw = (paint: (text: string, x: number, y: number, isActive: boolean, width: number, index: number) => void) =>
    rows.forEach((row, line) => {
      let x = (canvas.width - row.width) / 2;
      row.words.forEach(({ text, index, width: wide }) => {
        const y = top + letters * leading * (line + 0.5) + letters * 0.36;
        const isLast = index === count - 1;
        if (index < count) {
          target.save();
          if (isLast && grow !== undefined) {
            const [middleX, middleY] = [x + wide / 2, y - letters * 0.36];
            target.translate(middleX, middleY);
            target.scale(grow, grow);
            target.translate(-middleX, -middleY);
          }
          const part = isLast && typed !== undefined ? [...text].slice(0, typed).join('') : text;
          paint(part, x, y, index === active, part === text ? wide : target.measureText(part).width, index);
          target.restore();
        }
        x += wide + space;
      });
    });
  if (outline) {
    target.lineWidth = letters * outline.width;
    // Dark letters need a light line around them
    const hasDarkLit = !look.outline && getReadable(getHighlight(usual, activeColor)) === '#ffffff';
    draw((text, x, y, isActive, _, index) => {
      if (!(isActive && style.active === 'box')) {
        target.strokeStyle = hasDarkLit && !isActive && lit.includes(index) ? 'rgb(255 255 255 / 0.9)' : toPaint(outline.color, outline.opacity);
        target.strokeText(text, x, y);
      }
    });
  }
  draw((_, x, y, isActive, wide) => {
    if (isActive && style.activeBox) {
      target.fillStyle = style.activeBox;
      target.beginPath();
      target.roundRect(x - letters * 0.16, y - letters * 0.88, wide + letters * 0.32, letters * 1.1, letters * 0.18);
      target.fill();
    }
  });
  draw((text, x, y, isActive, wide, index) => {
    target.fillStyle = isActive && (style.active === 'color' || style.active === 'box') ? (style.activeColor ?? color) : lit.includes(index) ? getHighlight(usual, activeColor) : color;
    target.fillText(text, x, y);
    if (typed !== undefined && index === count - 1) {
      target.fillStyle = getHighlight(usual, activeColor);
      target.fillRect(x + wide + letters * 0.05, y - letters * 0.78, Math.max(1, letters * 0.07), letters * 0.94);
    }
  });
  if (picture && shadow) {
    const paint = (blur: number, away = 0, down = away) => {
      context.shadowColor = toPaint(shadow.color, shadow.opacity);
      Object.assign(context, { shadowBlur: blur, shadowOffsetX: away, shadowOffsetY: down });
      context.drawImage(picture, 0, 0);
    };
    if (shadow.kind === 'glow') {
      [0.045, 0.02, 0.006].forEach((part) => paint(unit * part));
    } else if (shadow.kind === 'hard') {
      paint(0, letters * HARD_SHADOW);
    } else {
      paint(Math.max(2, unit * 0.014), 0, unit * 0.003);
    }
  }
  return { canvas, width: canvas.width / frameWidth, height: canvas.height / frameHeight };
};
