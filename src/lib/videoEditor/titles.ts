import { clamp } from 'lodash-es';
import { BOLD, findFont, getFont, isFontKnown, isFontLoaded, loadFont, loadOwnFonts, type FontId } from './fonts';
import { READY_TITLES } from './readyTitles';
import { drawSticker } from './stickers';
import { drawArt, SIDE_GAP, type ArtBox, type TitleArt } from './titleArt';
import type { TextAlign, TextBackground, TextLook, TextOutline, TextShadow, TitleAway, TitleBacking, TitleMotion, TitleText } from './types';

export const DARK_BOX = 'rgb(12 14 12 / 0.72)';
const DARK_BACKGROUND = { color: '#0c0e0c', opacity: 0.72 };
const LIGHT_BACKGROUND = { color: '#ffffff', opacity: 0.86 };
const USUAL_ROUND = 0.014;
const USUAL_OUTLINE = 0.13;

interface Line {
  font: FontId;
  weight: number;
  /** Everything is a part of the frame's short side. */
  size: number;
  /** Extra room between letters, as a part of the size. */
  spacing: number;
  /** From one row to the next, as a part of the size. */
  leading?: number;
  isUpper?: boolean;
  isBold?: boolean;
  isItalic?: boolean;
}

export interface TitleDesign {
  id: string;
  name: string;
  title: Line;
  subtitle: Line;
  /** From the bottom of the title to the top of the line below it. */
  gap: number;
  align: 'middle' | 'left';
  /** Where the middle of it goes, from the top of the frame. */
  y: number;
  motion: TitleMotion;
  backing: TitleBacking;
  away?: TitleAway;
  /** Every line gets as wide as the widest one. */
  isEven?: boolean;
  /** Light in the middle that gets lost toward the edges, like on metal. */
  isMetal?: boolean;
  /** The color of the box, for designs with a color of their own there. */
  box?: string;
  color: string;
  /** Finished ones have more of their own, and long words get smaller before they fill the frame. */
  isReady?: boolean;
  /** The smaller line is over the title. */
  isSecondFirst?: boolean;
  /** The smaller line has the color of the title, and only what is around them has the other one. */
  isSecondPlain?: boolean;
  /** For the second line and everything around the words. */
  accent?: string;
  /** What is around the letters, where a backing isn't enough. */
  look?: Pick<TextLook, 'background' | 'outline' | 'shadow'>;
  art?: TitleArt[];
  /** Room around the words, as a part of the frame's short side. */
  room?: { x: number; y: number };
  /** In degrees. */
  turn?: number;
}

export const TITLE_DESIGNS: TitleDesign[] = [
  {
    id: 'basic',
    name: 'Basic',
    title: { font: 'inter', weight: 600, size: 0.1, spacing: 0 },
    subtitle: { font: 'inter', weight: 500, size: 0.05, spacing: 0 },
    gap: 0.014, align: 'middle', y: 0.5, motion: 'none', backing: 'shadow', color: '#ffffff',
  },
  {
    id: 'wide',
    name: 'Wide',
    title: { font: 'montserrat', weight: 600, size: 0.12, spacing: 0.32, isUpper: true },
    subtitle: { font: 'montserrat', weight: 500, size: 0.032, spacing: 0.28, isUpper: true },
    gap: 0.03, align: 'middle', y: 0.36, motion: 'open', backing: 'shadow', color: '#ffffff',
  },
  {
    id: 'elegant',
    name: 'Elegant',
    title: { font: 'playfair', weight: 500, size: 0.135, spacing: 0.01 },
    subtitle: { font: 'playfairItalic', weight: 400, size: 0.05, spacing: 0.02 },
    gap: 0.024, align: 'middle', y: 0.5, motion: 'rise', backing: 'shadow', color: '#ffffff',
  },
  {
    id: 'bold',
    name: 'Bold',
    title: { font: 'anton', weight: 400, size: 0.2, spacing: 0.01, isUpper: true },
    subtitle: { font: 'montserrat', weight: 700, size: 0.042, spacing: 0.06, isUpper: true },
    gap: 0.026, align: 'middle', y: 0.5, motion: 'pop', backing: 'shadow', color: '#ffffff',
  },
  {
    id: 'handwritten',
    name: 'Handwritten',
    title: { font: 'caveat', weight: 700, size: 0.17, spacing: 0 },
    subtitle: { font: 'caveat', weight: 500, size: 0.072, spacing: 0.01 },
    gap: 0.004, align: 'middle', y: 0.5, motion: 'rise', backing: 'shadow', color: '#ffffff',
  },
  {
    id: 'label',
    name: 'Label',
    title: { font: 'montserrat', weight: 700, size: 0.046, spacing: 0.01 },
    subtitle: { font: 'montserrat', weight: 500, size: 0.032, spacing: 0.01 },
    gap: 0.012, align: 'left', y: 0.84, motion: 'rise', backing: 'box', color: '#ffffff',
  },
  {
    id: 'poster',
    name: 'Poster',
    title: { font: 'bebas', weight: 400, size: 0.23, spacing: 0.02, isUpper: true },
    subtitle: { font: 'montserrat', weight: 600, size: 0.034, spacing: 0.3, isUpper: true },
    gap: 0.012, align: 'middle', y: 0.5, motion: 'open', backing: 'shadow', color: '#ffffff',
  },
  {
    id: 'dramatic',
    name: 'Dramatic',
    title: { font: 'bebas', weight: 400, size: 0.2, spacing: 0, isUpper: true },
    subtitle: { font: 'montserrat', weight: 600, size: 0.032, spacing: 0.3, isUpper: true },
    gap: 0.03, align: 'middle', y: 0.5, motion: 'type', away: 'cut', isEven: true, isMetal: true, backing: 'shadow', color: '#ffffff',
  },
  {
    id: 'neon',
    name: 'Neon',
    title: { font: 'pacifico', weight: 400, size: 0.13, spacing: 0 },
    subtitle: { font: 'montserrat', weight: 600, size: 0.034, spacing: 0.2, isUpper: true },
    gap: 0.03, align: 'middle', y: 0.46, motion: 'soft', backing: 'glow', color: '#ff7ac8',
  },
  {
    id: 'marker',
    name: 'Marker',
    title: { font: 'marker', weight: 400, size: 0.12, spacing: 0 },
    subtitle: { font: 'marker', weight: 400, size: 0.05, spacing: 0.01 },
    gap: 0.014, align: 'middle', y: 0.5, motion: 'pop', backing: 'outline', color: '#ffffff',
  },
  {
    id: 'magazine',
    name: 'Magazine',
    title: { font: 'abril', weight: 400, size: 0.15, spacing: 0 },
    subtitle: { font: 'montserrat', weight: 500, size: 0.034, spacing: 0.22, isUpper: true },
    gap: 0.03, align: 'left', y: 0.74, motion: 'slide', backing: 'shadow', color: '#ffffff',
  },
  {
    id: 'epic',
    name: 'Epic',
    title: { font: 'cinzel', weight: 600, size: 0.11, spacing: 0.18, isUpper: true },
    subtitle: { font: 'cinzel', weight: 500, size: 0.038, spacing: 0.24, isUpper: true },
    gap: 0.03, align: 'middle', y: 0.5, motion: 'open', backing: 'shadow', color: '#f2dfb4',
  },
  {
    id: 'romantic',
    name: 'Romantic',
    title: { font: 'vibes', weight: 400, size: 0.17, spacing: 0 },
    subtitle: { font: 'playfairItalic', weight: 400, size: 0.044, spacing: 0.04 },
    gap: 0.02, align: 'middle', y: 0.5, motion: 'rise', backing: 'shadow', color: '#ffffff',
  },
  {
    id: 'typed',
    name: 'Typed',
    title: { font: 'mono', weight: 700, size: 0.056, spacing: 0 },
    subtitle: { font: 'mono', weight: 700, size: 0.036, spacing: 0 },
    gap: 0.02, align: 'left', y: 0.78, motion: 'type', backing: 'box', color: '#ffffff',
  },
  {
    id: 'sticker',
    name: 'Sticker',
    title: { font: 'archivoBlack', weight: 400, size: 0.085, spacing: -0.01 },
    subtitle: { font: 'montserrat', weight: 700, size: 0.036, spacing: 0.02 },
    gap: 0.018, align: 'middle', y: 0.5, motion: 'pop', backing: 'box', box: '#ffd84a', color: '#111411',
  },
];

/** Saved titles can have a design that doesn't exist anymore. */
const USUAL_DESIGN = 'wide';

export const getTitleDesign = (id: string): TitleDesign => (TITLE_DESIGNS.find((design) => design.id === id) ?? READY_TITLES.find((design) => design.id === id) ?? TITLE_DESIGNS.find((design) => design.id === USUAL_DESIGN))!;

type Lettered = Pick<TitleText, 'design' | 'font' | 'isBold' | 'isItalic'>;

const REGULAR = 400;
const THICKEST = 800;

/** The design of a title, with the font someone chose instead of its own. */
export const getDesignOf = ({ design: id, font, isBold, isItalic }: Lettered): TitleDesign => {
  const design = getTitleDesign(id);
  const own = findFont(font);
  if (!own && isBold === undefined && !isItalic) {
    return design;
  }
  const change = (line: Line): Line => {
    const chosen = own ?? line.font;
    // This one has letters that were drawn for it
    const isDrawnItalic = isItalic && (chosen === 'playfair' || chosen === 'playfairItalic');
    return {
      ...line,
      font: isDrawnItalic ? 'playfairItalic' : chosen,
      weight: isBold === undefined ? line.weight : isBold ? THICKEST : Math.min(line.weight, REGULAR),
      isBold,
      isItalic: isItalic && !isDrawnItalic,
    };
  };
  // The two fonts of a finished one were chosen for each other, so only its title changes
  return { ...design, title: change(design.title), subtitle: design.isReady ? design.subtitle : change(design.subtitle) };
};

/** Gets a title's letters ready. Without a connection, it shows in the device's own letters. */
export const loadTitleFonts = async (text: Lettered): Promise<void> => {
  if (!isFontKnown(text.font)) {
    await loadOwnFonts();
  }
  const { title, subtitle } = getDesignOf(text);
  await Promise.all([title, subtitle].map(({ font }) => loadFont(font).catch(() => undefined)));
};

export const hasTitleFonts = (text: Lettered): boolean => {
  const { title, subtitle } = getDesignOf(text);
  return isFontKnown(text.font) && isFontLoaded(title.font) && isFontLoaded(subtitle.font);
};

const getLetters = (text: string, { isUpper }: Line): string[] => [...(isUpper ? text.toLocaleUpperCase() : text)];

/** Letter by letter, because not every browser can change the room between them. */
const measure = (context: CanvasRenderingContext2D, letters: string[], room: number): number =>
  letters.reduce((width, letter) => width + context.measureText(letter).width + room, letters.length > 0 ? -room : 0);

const splitLines = (context: CanvasRenderingContext2D, text: string, line: Line, room: number, widest: number): string[][] => {
  const lines: string[] = [];
  text.split('\n').forEach((paragraph) => {
    let current = '';
    paragraph.split(/\s+/).forEach((word) => {
      const longer = current ? `${current} ${word}` : word;
      if (current && measure(context, getLetters(longer, line), room) > widest) {
        lines.push(current);
        current = word;
      } else {
        current = longer;
      }
    });
    lines.push(current);
  });
  return lines.map((item) => getLetters(item, line));
};

/** Even lines with nothing to say where they end get about as many letters each. */
const splitEvenly = (text: string): string[] => {
  if (text.includes('\n')) {
    return text.split('\n').map((line) => line.trim()).filter(Boolean);
  }
  const words = text.split(/\s+/);
  const least = Math.max(...words.map(({ length }) => length)) * 0.6;
  return words.reduce<string[]>((lines, word) => {
    const last = lines[lines.length - 1];
    return last !== undefined && last.length < least ? [...lines.slice(0, -1), `${last} ${word}`] : [...lines, word];
  }, []);
};

export interface DrawnTitle {
  canvas: HTMLCanvasElement;
  /** As a part of the frame's width and height. */
  width: number;
  height: number;
  /** Where the words begin, for writing in them. Everything is a part of the frame's short side, and pictures have none. */
  words?: { rows: { isTitle: boolean; top: number; size: number; widest: number; leading: number; count: number }[]; padding: number };
}

export const getMotionOf = ({ design, motion }: TitleText): TitleMotion => motion ?? getTitleDesign(design).motion;
export const getAwayOf = (text: TitleText): TitleAway => text.away ?? getTitleDesign(text.design).away ?? (getMotionOf(text) === 'none' ? 'cut' : 'soft');
export const getBackingOf = ({ design, backing }: TitleText): TitleBacking => backing ?? getTitleDesign(design).backing;

/** The same color with less light. */
const mixDark = (color: string, part: number): string => `rgb(${[1, 3, 5].map((at) => Math.round((Number.parseInt(color.slice(at, at + 2), 16) || 0) * part)).join(' ')})`;

/** Dark letters need something bright around them, and bright ones something dark. */
export const isDark = (color: string): boolean => {
  const [red, green, blue] = [1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16) || 0);
  return red * 0.3 + green * 0.59 + blue * 0.11 < 110;
};

export const toPaint = (color: string, opacity: number): string => `rgb(${[1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16) || 0).join(' ')} / ${opacity})`;

export interface ShownLook {
  background: TextBackground | null;
  outline: TextOutline | null;
  shadow: TextShadow | null;
  isBold: boolean;
  isItalic: boolean;
  isUnderlined: boolean;
  align: TextAlign;
}

/** How a title looks right now, with what the design decides where nobody chose anything. */
export const getLook = (text: TitleText): ShownLook => {
  const design = getTitleDesign(text.design);
  const backing = getBackingOf(text);
  const isOnLight = isDark(text.color);
  const usualBox = !isOnLight ? DARK_BACKGROUND : design.box ? { color: design.box, opacity: 1 } : LIGHT_BACKGROUND;
  const getUsualShadow = (): TextShadow | null => {
    if (backing === 'glow') {
      return { color: text.color, opacity: 1, kind: 'glow' };
    }
    return backing === 'shadow' ? { color: isOnLight ? '#ffffff' : '#000000', opacity: isOnLight ? 0.5 : 0.45, kind: 'soft' } : null;
  };
  const choose = <T>(chosen: T | undefined, usual: T): T => (chosen === undefined ? usual : chosen);
  return {
    background: choose(text.background ?? (text.background === null ? null : design.look?.background), backing === 'box' ? { ...usualBox, round: USUAL_ROUND } : null),
    outline: choose(text.outline ?? (text.outline === null ? null : design.look?.outline), backing === 'outline' ? { color: isOnLight ? '#ffffff' : '#000000', opacity: isOnLight ? 1 : 0.88, width: USUAL_OUTLINE } : null),
    shadow: choose(text.shadow ?? (text.shadow === null ? null : design.look?.shadow), getUsualShadow()),
    isBold: text.isBold ?? design.title.weight >= BOLD,
    isItalic: text.isItalic ?? false,
    isUnderlined: text.isUnderlined ?? false,
    align: text.align ?? design.align,
  };
};

/** Short words between long ones would get too large otherwise. */
const LARGEST_EVEN = 2.2;
/** Capital letters under each other need less room. */
const EVEN_LEADING = 0.8;

const makeMetal = (context: CanvasRenderingContext2D, color: string, width: number, height: number): CanvasGradient => {
  const light = context.createRadialGradient(width / 2, height * 0.42, 0, width / 2, height * 0.42, Math.max(width, height) * 0.62);
  light.addColorStop(0, color);
  light.addColorStop(0.45, mixDark(color, 0.8));
  light.addColorStop(1, mixDark(color, 0.34));
  return light;
};

/** How far a hard shadow goes to the right and down, as a part of the letters. */
const HARD_SHADOW = 0.05;
/** A line under the words, as parts of the letters. */
const UNDERLINE = { down: 0.1, height: 0.06 };

const makeSame = ({ width, height }: HTMLCanvasElement): { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D | null } => {
  const canvas = document.createElement('canvas');
  Object.assign(canvas, { width, height });
  const context = canvas.getContext('2d');
  if (context) {
    context.textBaseline = 'alphabetic';
    context.lineJoin = 'round';
  }
  return { canvas, context };
};

/** How many rows a line of a finished title gets before it's smaller, and how small that can be. */
const MOST_ROWS = { title: 2, subtitle: 1 };
const SMALLEST = { title: 0.42, subtitle: 0.7 };
/** How much narrower rows get at once, on the way to even ones. */
const EVENLY = 0.95;
/** Around the letters of a second line with an area behind it, as parts of the letters. */
const PILL = { x: 0.75, y: 0.32 };
const NO_PAD = { x: 0, y: 0 };
const getLeading = ({ leading = 1.12 }: Line): number => leading;

/** How far the letters drift apart, as a part of their size. */
const DRIFT = 0.16;
/** How many letters are on their way in at once, when each one fades in. */
const FADING = 4;

/** Draws a title for a frame of this size. Shown is how many letters are there already, without the ones to come changing its size. Apart is how far they drifted, from 0 to 1. */
export const drawTitle = (text: TitleText, frameWidth: number, frameHeight: number, shown = Infinity, apart = 0.5): DrawnTitle | null => {
  if (text.sticker) {
    return drawSticker(text, frameWidth, frameHeight);
  }
  const { title, subtitle, color } = text;
  const design = getDesignOf(text);
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context || (!title.trim() && !subtitle.trim())) {
    return null;
  }
  const unit = Math.min(frameWidth, frameHeight);
  const { background, outline, shadow, isUnderlined, align } = getLook(text);
  const largest = design.title.size * (design.isEven ? LARGEST_EVEN : 1);
  const ownOutline = text.outline ?? (text.outline === null ? null : design.look?.outline);
  const reach = largest * ((ownOutline ? ownOutline.width / 2 : 0) + (shadow?.kind === 'hard' ? HARD_SHADOW : 0));
  const paddingX = Math.ceil(unit * Math.max(design.room?.x ?? (background ? 0.032 : 0.05), reach));
  const paddingY = Math.ceil(unit * Math.max(design.room?.y ?? (background ? 0.032 : 0.05), reach));
  const widest = design.isReady ? Math.min(frameWidth * 0.88, frameWidth * 0.97 - paddingX * 2) : frameWidth * 0.88;
  const art = design.art ?? [];
  const accent = text.accent ?? design.accent ?? color;
  const sides = art.find((item) => item.kind === 'sides');
  const hasPill = art.some(({ kind }) => kind === 'pill');
  const emblem = art.find((item) => item.kind === 'emblem');
  /** What is next to the second line, on each of its sides. */
  const beside = sides ? (sides.length + SIDE_GAP) * unit : 0;
  const motion = getMotionOf(text);
  // There has to be room for the letters where they are the farthest apart
  const drift = motion === 'drift' ? DRIFT : 0;
  const unevenLines = [
    { text: title.trim(), line: design.title },
    { text: subtitle.trim(), line: design.subtitle },
  ].filter(({ text }) => text);
  if (design.isSecondFirst) {
    unevenLines.reverse();
  }
  const texts = design.isEven && title.trim() ? [...splitEvenly(title.trim()).map((text) => ({ text, line: design.title })), ...unevenLines.slice(1)] : unevenLines;
  const evenLines = design.isEven ? texts.filter(({ line }) => line === design.title) : [];
  const evenWidths = evenLines.map(({ text, line }) => {
    context.font = getFont(line, line.size * unit);
    return Math.max(1, measure(context, getLetters(text, line), (line.spacing + drift) * line.size * unit));
  });
  const widestEven = Math.min(widest, Math.max(0, ...evenWidths));
  // Many lines have to fit under each other too
  const evenHeight = evenWidths.reduce((total, width) => total + EVEN_LEADING * design.title.size * unit * Math.min(LARGEST_EVEN, widestEven / width), 0);
  const evenWidth = widestEven * Math.min(1, (frameHeight * 0.8) / Math.max(1, evenHeight));
  const blocks = texts.map(({ text, line: { spacing, ...rest } }, order) => {
    const line = { ...rest, spacing: spacing + drift };
    const isEven = order < evenLines.length;
    let size = line.size * unit;
    context.font = getFont(line, size);
    const isSecond = texts[order].line === design.subtitle;
    let most = widest - (isSecond ? beside * 2 + (hasPill ? size * PILL.x * 2 : 0) : 0);
    // One long word gets smaller instead of leaving the frame
    const longest = Math.max(...text.split(/\s+/).map((word) => measure(context, getLetters(word, line), line.spacing * size)));
    size *= Math.min(1, most / longest);
    if (isEven) {
      context.font = getFont(line, size);
      const now = measure(context, getLetters(text, line), line.spacing * size);
      size *= Math.min(LARGEST_EVEN, evenWidth / Math.max(1, now));
    }
    const split = (): string[][] => {
      context.font = getFont(line, size);
      return isEven ? [getLetters(text, line)] : splitLines(context, text, line, line.spacing * size, most);
    };
    let lines = split();
    const enough = Math.max(MOST_ROWS[isSecond ? 'subtitle' : 'title'], text.split('\n').length);
    while (design.isReady && lines.length > enough && size > line.size * unit * SMALLEST[isSecond ? 'subtitle' : 'title']) {
      size *= 0.92;
      lines = split();
    }
    if (design.isReady && lines.length > 1) {
      // Rows of about the same width, so no word ends up alone
      const word = Math.max(...text.split(/\s+/).map((item) => measure(context, getLetters(item, line), line.spacing * size)));
      const full = most;
      while (most * EVENLY > word) {
        most *= EVENLY;
        if (split().length > lines.length) {
          most /= EVENLY;
          break;
        }
      }
      most = Math.min(full, most);
      lines = split();
    }
    const room = line.spacing * size;
    return {
      line, size, lines, isSecond, most,
      /** The room of the area behind it. */
      pad: isSecond && hasPill ? { x: size * PILL.x, y: size * PILL.y } : NO_PAD,
      widths: lines.map((letters) => measure(context, letters, room)),
      room: room - drift * size * (1 - apart),
      leading: size * (isEven ? EVEN_LEADING : getLeading(line)),
      gap: order < evenLines.length - 1 ? 0 : design.gap * unit,
    };
  });
  const width = Math.max(...blocks.flatMap(({ widths, isSecond, pad }) => widths.map((wide) => wide + (isSecond ? beside * 2 : 0) + pad.x * 2)));
  const hasRule = art.some(({ kind }) => kind === 'rule');
  // A line between the two is under the title while there's no second one
  const height = blocks.reduce((total, { lines, leading, gap, pad }, index) => total + lines.length * leading + pad.y * 2 + (index < blocks.length - 1 || (hasRule && blocks.length === 1) ? gap : 0), 0);
  const top = paddingY + (emblem ? (emblem.size + emblem.gap) * unit : 0);
  canvas.width = Math.ceil(width + paddingX * 2);
  canvas.height = Math.ceil(height + top + paddingY);

  const tops = blocks.reduce<number[]>((all, { lines, leading, gap, pad }) => [...all, all[all.length - 1] + lines.length * leading + pad.y * 2 + gap], [top]);
  const drawn: DrawnTitle = {
    canvas,
    width: canvas.width / frameWidth,
    height: canvas.height / frameHeight,
    words: { rows: blocks.map(({ size, isSecond, pad, most, lines }, order) => ({ isTitle: !isSecond, top: (tops[order] + pad.y) / unit, size: size / unit, widest: most / unit, leading: getLeading(texts[order].line), count: lines.length })), padding: paddingX / unit },
  };
  if (shown <= 0) {
    return drawn;
  }
  if (background) {
    context.fillStyle = toPaint(background.color, background.opacity);
    context.beginPath();
    context.roundRect(0, 0, canvas.width, canvas.height, unit * background.round);
    context.fill();
  }
  context.textBaseline = 'alphabetic';
  context.lineJoin = 'round';
  let left = shown;
  const paint = design.isMetal ? makeMetal(context, color, canvas.width, canvas.height) : color;
  // The tube of a neon light is almost white
  const fillPaint = shadow?.kind === 'glow' ? `color-mix(in srgb, ${color} 35%, white)` : paint;
  const toFill = (own: string): string => (shadow?.kind === 'glow' ? `color-mix(in srgb, ${own} 35%, white)` : own);
  const hasAccent = accent !== color;
  const letters = blocks.map(({ line, size, room, lines, leading, isSecond, pad }, order) => {
    context.font = getFont(line, size);
    const placed: { letter: string; x: number; y: number; part: number }[] = [];
    const underlines: { x: number; y: number; width: number; height: number }[] = [];
    lines.forEach((letters, row) => {
      const spare = width - measure(context, letters, room);
      const inside = isSecond ? pad.x + beside : 0;
      let x = paddingX + (align === 'left' ? inside : align === 'right' ? spare - inside : spare / 2);
      const start = x;
      let end = x;
      const down = tops[order] + pad.y + row * leading + leading * 0.5 + size * 0.36;
      letters.forEach((letter) => {
        const letterWidth = context.measureText(letter).width;
        if (left > 0) {
          placed.push({ letter, x, y: down, part: motion === 'letters' ? clamp(left / FADING, 0, 1) : 1 });
          end = x + letterWidth;
        }
        left -= letter.trim() ? 1 : 0;
        x += letterWidth + room;
      });
      if (isUnderlined && end > start) {
        underlines.push({ x: start, y: down + size * UNDERLINE.down, width: end - start, height: Math.max(1, size * UNDERLINE.height) });
      }
    });
    const each = (target: CanvasRenderingContext2D, write: (letter: string, x: number, y: number) => void) => {
      target.font = getFont(line, size);
      placed.forEach(({ letter, x, y, part }) => {
        target.globalAlpha = part;
        write(letter, x, y);
      });
      target.globalAlpha = 1;
    };
    const own = isSecond && hasPill ? (isDark(accent) ? '#ffffff' : '#111411') : isSecond && hasAccent && !design.isSecondPlain ? accent : null;
    return {
      size,
      paint: own === null ? { first: paint, last: fillPaint } : { first: own, last: toFill(own) },
      fill: (target: CanvasRenderingContext2D) => {
        each(target, (...letter) => target.fillText(...letter));
        underlines.forEach((under) => target.fillRect(under.x, under.y, under.width, under.height));
      },
      stroke: (target: CanvasRenderingContext2D) => {
        each(target, (...letter) => target.strokeText(...letter));
        underlines.forEach((under) => target.strokeRect(under.x, under.y, under.width, under.height));
      },
    };
  });
  const secondAt = blocks.findIndex(({ isSecond }) => isSecond);
  const second = blocks[secondAt];
  const getSecond = (): ArtBox['second'] => {
    if (!second) {
      return undefined;
    }
    const wide = Math.max(...second.widths) + second.pad.x * 2;
    const spare = width - wide;
    return { x: paddingX + (align === 'left' ? beside : align === 'right' ? spare - beside : spare / 2), y: tops[secondAt], width: wide, height: second.lines.length * second.leading + second.pad.y * 2 };
  };
  const written = [
    ...(art.length > 0
      ? [
          {
            size: 0,
            paint: { first: accent, last: accent },
            fill: (target: CanvasRenderingContext2D) => {
              const box: ArtBox = { unit, width: canvas.width, height: canvas.height, words: { x: paddingX, y: top, width, height }, second: getSecond(), ruleY: tops[1] - blocks[0].gap / 2, align, accent };
              art.forEach((item) => drawArt(target, item, box));
            },
            stroke: () => undefined,
          },
        ]
      : []),
    ...letters,
  ];
  const setShadow = (blur: number, across = 0, down = 0) => {
    context.shadowColor = shadow ? toPaint(shadow.color, shadow.opacity) : 'transparent';
    Object.assign(context, { shadowBlur: blur, shadowOffsetX: across, shadowOffsetY: down });
  };
  /** Draws the same several times, once for each part of the shadow. */
  const drawLit = (draw: (isLast: boolean) => void) => {
    if (shadow?.kind === 'glow') {
      [0.045, 0.02, 0.006].forEach((part, index) => {
        setShadow(unit * part);
        draw(index === 2);
      });
      return;
    }
    if (shadow?.kind === 'hard') {
      const away = unit * largest * HARD_SHADOW;
      setShadow(0, away, away);
    } else if (shadow) {
      if (design.isReady && !text.shadow) {
        // Small and thin letters need more than an edge on a bright video
        setShadow(unit * 0.05, 0, unit * 0.004);
        draw(false);
        setShadow(unit * 0.022, 0, unit * 0.002);
        draw(false);
      }
      setShadow(Math.max(2, unit * 0.014), 0, unit * 0.003);
    }
    draw(true);
  };

  if (!text.outline && !text.shadow && !design.isReady) {
    written.forEach(({ size, paint: own, fill, stroke }) => {
      if (outline) {
        context.strokeStyle = toPaint(outline.color, outline.opacity);
        context.lineWidth = Math.max(2, size * outline.width);
        setShadow(0);
        stroke(context);
      }
      drawLit((isLast) => {
        context.fillStyle = isLast ? own.last : own.first;
        fill(context);
      });
    });
    return drawn;
  }
  // As one picture, so letters next to each other don't throw their shadow or outline on each other
  const words = makeSame(canvas);
  const around = outline && makeSame(canvas);
  if (!words.context) {
    return drawn;
  }
  if (outline && around?.context) {
    const target = around.context;
    target.strokeStyle = outline.color;
    target.fillStyle = outline.color;
    written.forEach(({ size, stroke }) => {
      target.lineWidth = Math.max(2, size * outline.width);
      stroke(target);
    });
    words.context.globalAlpha = outline.opacity;
    words.context.drawImage(around.canvas, 0, 0);
    words.context.globalAlpha = 1;
  }
  written.forEach(({ paint: own, fill }) => {
    words.context!.fillStyle = own.last;
    fill(words.context!);
  });
  drawLit(() => context.drawImage(words.canvas, 0, 0));
  return drawn;
};

const COME_IN = 0.7;
const GO_AWAY = 0.45;
const ease = (part: number): number => 1 - (1 - clamp(part, 0, 1)) ** 3;

/** Letters a second, for titles that get written. */
const LETTERS = 18;
const FAST_LETTERS = 34;
/** How far out of focus a title begins or ends, as a part of the frame. */
const OUT_OF_FOCUS = 0.03;
const SLAM = 0.22;
const WORDS = 4;

const countLetters = (text: string): number => [...text.replace(/\s/g, '')].length;

const isWritten = (motion: TitleMotion): boolean => motion === 'type' || motion === 'words' || motion === 'fast' || motion === 'letters';

/** What someone can choose for the time, in seconds. */
export const MOVE_TIMES = { min: 0.1, max: 3 };
/** How much of a title these can take at most, so it's never on its way in and out at once. */
export const MOST_COMING = 0.6;
export const MOST_GOING = 0.4;

const getUsualComeTime = ({ title, subtitle }: TitleText, motion: TitleMotion, duration: number): number => {
  if (isWritten(motion)) {
    const words = `${title.trim()} ${subtitle.trim()}`.trim().split(/\s+/);
    // Everyone needs some time to read it once it's all there
    return Math.min(duration * 0.5, motion === 'words' ? words.length / WORDS : countLetters(words.join('')) / (motion === 'fast' ? FAST_LETTERS : LETTERS));
  }
  if (motion === 'slam') {
    return Math.min(SLAM, duration / 4);
  }
  return Math.min(motion === 'slow' || motion === 'drift' ? 1.8 : motion === 'focus' ? 1.1 : COME_IN, duration / 3);
};

/** How long a title takes to come in, in seconds. */
export const getComeTime = (text: TitleText, motion: TitleMotion, duration: number): number =>
  text.comeTime === undefined ? getUsualComeTime(text, motion, duration) : Math.min(text.comeTime, duration * MOST_COMING);

/** How long a title takes to go away, in seconds. */
export const getAwayTime = ({ awayTime }: TitleText, duration: number): number => (awayTime === undefined ? Math.min(GO_AWAY, duration / 3) : Math.min(awayTime, duration * MOST_GOING));

/** How many letters a title shows already, or undefined when all of them come together. */
export const countShown = (text: TitleText, motion: TitleMotion, seconds: number, duration: number): number | undefined => {
  if (!isWritten(motion)) {
    return undefined;
  }
  const words = `${text.title.trim()} ${text.subtitle.trim()}`.trim().split(/\s+/);
  const letters = countLetters(words.join(''));
  const part = clamp(seconds / Math.max(getComeTime(text, motion, duration), 0.01), 0, 1);
  if (part === 1) {
    return undefined;
  }
  if (motion === 'letters') {
    // The last ones still have to get all of their color, and steps this small can't be seen
    return Math.round(part * (letters + FADING) * 8) / 8;
  }
  return motion !== 'words' ? Math.floor(part * letters) : countLetters(words.slice(0, Math.floor(part * words.length) + 1).join(''));
};

/** How far the letters of a title drifted apart by then, from 0 to 1. */
export const getApart = (motion: TitleMotion, seconds: number, duration: number): number | undefined => (motion === 'drift' ? clamp(seconds / duration, 0, 1) : undefined);

export interface TitleMoment {
  opacity: number;
  zoom: number;
  down: number;
  across: number;
  /** Out of focus, as a part of the frame. */
  soft: number;
}

/** How a title looks at a moment. Times are in seconds. */
export const getTitleMotion = (text: TitleText, motion: TitleMotion, away: TitleAway, seconds: number, duration: number): TitleMoment => {
  const comeTime = getComeTime(text, motion, duration);
  const comes = ease(seconds / comeTime);
  const goes = away === 'cut' ? 1 : clamp((duration - seconds) / getAwayTime(text, duration), 0, 1);
  const through = seconds / duration;
  // It falls faster and faster, and goes on growing a little once it's there
  const slam = clamp(seconds / comeTime, 0, 1) ** 2;
  const getComing = (): number => (motion === 'none' || isWritten(motion) ? 1 : motion === 'slam' ? 0.25 + 0.75 * slam : comes);
  const getZoom = (): number => {
    switch (motion) {
      case 'open':
        return 0.94 + 0.06 * comes + 0.03 * through;
      case 'pop':
        return 1.18 - 0.18 * comes;
      case 'slam':
        return 3.4 - 2.4 * slam + 0.06 * through;
      case 'slow':
      case 'focus':
        return 1 + 0.04 * through;
      default:
        return 1;
    }
  };
  return {
    opacity: getComing() * goes,
    zoom: getZoom(),
    down: motion === 'rise' ? 0.018 * (1 - comes) : 0,
    across: motion === 'slide' ? -0.12 * (1 - comes) : 0,
    soft: Math.max(motion === 'focus' ? OUT_OF_FOCUS * (1 - comes) : 0, away === 'blur' ? OUT_OF_FOCUS * (1 - goes) : 0),
  };
};
