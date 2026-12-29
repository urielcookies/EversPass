import { clamp } from 'lodash-es';
import { drawSticker } from './stickers';
import type { TitleAway, TitleBacking, TitleMotion, TitleText } from './types';

export const DARK_BOX = 'rgb(12 14 12 / 0.72)';
const LIGHT_BOX = 'rgb(255 255 255 / 0.86)';

interface Font {
  family: string;
  source: string;
  weight: string;
  style?: string;
}

const HOST = 'https://fonts.gstatic.com/s/';
const FONTS = {
  montserrat: { family: 'Editor Montserrat', source: 'montserrat/v31/JTUSjIg1_i6t8kCHKm459WlhyyTh89Y.woff2', weight: '400 800' },
  playfair: { family: 'Editor Playfair', source: 'playfairdisplay/v40/nuFiD-vYSZviVYUb_rj3ij__anPXDTzYgEM86xQ.woff2', weight: '400 800' },
  playfairItalic: { family: 'Editor Playfair Italic', source: 'playfairdisplay/v40/nuFkD-vYSZviVYUb_rj3ij__anPXDTnogkk7yRZrPA.woff2', weight: '400 800' },
  anton: { family: 'Editor Anton', source: 'anton/v27/1Ptgg87LROyAm3Kz-C8CSKlv.woff2', weight: '400' },
  bebas: { family: 'Editor Bebas', source: 'bebasneue/v16/JTUSjIg69CK48gW7PXoo9WlhyyTh89Y.woff2', weight: '400' },
  pacifico: { family: 'Editor Pacifico', source: 'pacifico/v23/FwZY7-Qmy14u9lezJ-6H6MmBp0u-.woff2', weight: '400' },
  marker: { family: 'Editor Marker', source: 'permanentmarker/v16/Fh4uPib9Iyv2ucM6pGQMWimMp004La2Cf5b6jlg.woff2', weight: '400' },
  abril: { family: 'Editor Abril', source: 'abrilfatface/v25/zOL64pLDlL1D99S8g8PtiKchq-dmjcDidBc.woff2', weight: '400' },
  mono: { family: 'Editor Mono', source: 'spacemono/v17/i7dMIFZifjKcF5UAWdDRaPpZUFWaHi6WZ3Q.woff2', weight: '700' },
  cinzel: { family: 'Editor Cinzel', source: 'cinzel/v26/8vIJ7ww63mVu7gt79mT7PkRXMw.woff2', weight: '400 800' },
  vibes: { family: 'Editor Vibes', source: 'greatvibes/v21/RWmMoKWR9v4ksMfaWd_JN9XFiaQoDmlr.woff2', weight: '400' },
  archivoBlack: { family: 'Editor Archivo Black', source: 'archivoblack/v23/HTxqL289NzCGg4MzN6KJ7eW6CYyF_jzx13E.woff2', weight: '400' },
  caveat: { family: 'Editor Caveat', source: 'caveat/v23/Wnz6HAc5bAfYB2Q7ZjYYiAzcPA.woff2', weight: '500 700' },
} satisfies Record<string, Font>;
export type FontName = keyof typeof FONTS;

interface Line {
  font: FontName;
  weight: number;
  /** Everything is a part of the frame's short side. */
  size: number;
  /** Extra room between letters, as a part of the size. */
  spacing: number;
  isUpper?: boolean;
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
}

export const TITLE_DESIGNS: TitleDesign[] = [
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

export const getTitleDesign = (id: string): TitleDesign => TITLE_DESIGNS.find((design) => design.id === id) ?? TITLE_DESIGNS[0];

const loading = new Map<FontName, Promise<void>>();
const loaded = new Set<FontName>();

export const loadFont = (name: FontName): Promise<void> => {
  const { family, source, weight } = FONTS[name];
  const promise =
    loading.get(name) ??
    new FontFace(family, `url(${HOST}${source})`, { weight }).load().then((face) => {
      document.fonts.add(face);
      loaded.add(name);
    });
  loading.set(name, promise);
  // Without a connection it can try again later
  promise.catch(() => loading.delete(name));
  return promise;
};

/** Gets a design's letters ready. Without a connection, the title shows in the device's own letters. */
export const loadTitleFonts = async (id: string): Promise<void> => {
  const { title, subtitle } = getTitleDesign(id);
  await Promise.all([title, subtitle].map(({ font }) => loadFont(font).catch(() => undefined)));
};

export const hasTitleFonts = (id: string): boolean => {
  const { title, subtitle } = getTitleDesign(id);
  return loaded.has(title.font) && loaded.has(subtitle.font);
};

export const isFontLoaded = (name: FontName): boolean => loaded.has(name);

export const getFont = ({ font, weight }: Pick<Line, 'font' | 'weight'>, size: number): string => `${weight} ${size}px "${FONTS[font].family}", Archivo, "Helvetica Neue", Arial, sans-serif`;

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
}

export const getMotionOf = ({ design, motion }: TitleText): TitleMotion => motion ?? getTitleDesign(design).motion;
export const getAwayOf = (text: TitleText): TitleAway => text.away ?? getTitleDesign(text.design).away ?? (getMotionOf(text) === 'none' ? 'cut' : 'soft');
export const getBackingOf = ({ design, backing }: TitleText): TitleBacking => backing ?? getTitleDesign(design).backing;

/** The same color with less light. */
const mixDark = (color: string, part: number): string => `rgb(${[1, 3, 5].map((at) => Math.round((Number.parseInt(color.slice(at, at + 2), 16) || 0) * part)).join(' ')})`;

/** Dark letters need something bright around them, and bright ones something dark. */
const isDark = (color: string): boolean => {
  const [red, green, blue] = [1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16) || 0);
  return red * 0.3 + green * 0.59 + blue * 0.11 < 110;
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

/** How far the letters drift apart, as a part of their size. */
const DRIFT = 0.16;
/** How many letters are on their way in at once, when each one fades in. */
const FADING = 4;

/** Draws a title for a frame of this size. Shown is how many letters are there already, without the ones to come changing its size. Apart is how far they drifted, from 0 to 1. */
export const drawTitle = (text: TitleText, frameWidth: number, frameHeight: number, shown = Infinity, apart = 0.5): DrawnTitle | null => {
  if (text.sticker) {
    return drawSticker(text, frameWidth, frameHeight);
  }
  const { title, subtitle, design: id, color } = text;
  const design = getTitleDesign(id);
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context || (!title.trim() && !subtitle.trim())) {
    return null;
  }
  const unit = Math.min(frameWidth, frameHeight);
  const backing = getBackingOf(text);
  const padding = Math.ceil(unit * (backing === 'box' ? 0.032 : 0.05));
  const widest = frameWidth * 0.88;
  const motion = getMotionOf(text);
  // There has to be room for the letters where they are the farthest apart
  const drift = motion === 'drift' ? DRIFT : 0;
  const unevenLines = [
    { text: title.trim(), line: design.title },
    { text: subtitle.trim(), line: design.subtitle },
  ].filter(({ text }) => text);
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
    // One long word gets smaller instead of leaving the frame
    const longest = Math.max(...text.split(/\s+/).map((word) => measure(context, getLetters(word, line), line.spacing * size)));
    size *= Math.min(1, widest / longest);
    if (isEven) {
      context.font = getFont(line, size);
      const now = measure(context, getLetters(text, line), line.spacing * size);
      size *= Math.min(LARGEST_EVEN, evenWidth / Math.max(1, now));
    }
    context.font = getFont(line, size);
    const room = line.spacing * size;
    const lines = isEven ? [getLetters(text, line)] : splitLines(context, text, line, room, widest);
    return {
      line, size, lines,
      widths: lines.map((letters) => measure(context, letters, room)),
      room: room - drift * size * (1 - apart),
      leading: size * (isEven ? EVEN_LEADING : 1.12),
      gap: order < evenLines.length - 1 ? 0 : design.gap * unit,
    };
  });
  const width = Math.max(...blocks.flatMap(({ widths }) => widths));
  const height = blocks.reduce((total, { lines, leading, gap }, index) => total + lines.length * leading + (index < blocks.length - 1 ? gap : 0), 0);
  canvas.width = Math.ceil(width + padding * 2);
  canvas.height = Math.ceil(height + padding * 2);

  if (shown <= 0) {
    return { canvas, width: canvas.width / frameWidth, height: canvas.height / frameHeight };
  }
  if (backing === 'box') {
    context.fillStyle = isDark(color) ? (design.box ?? LIGHT_BOX) : DARK_BOX;
    context.beginPath();
    context.roundRect(0, 0, canvas.width, canvas.height, unit * 0.014);
    context.fill();
  }
  context.textBaseline = 'alphabetic';
  context.lineJoin = 'round';
  let y = padding;
  let left = shown;
  const paint = design.isMetal ? makeMetal(context, color, canvas.width, canvas.height) : color;
  blocks.forEach(({ line, size, room, lines, leading, gap }) => {
    context.font = getFont(line, size);
    const placed: { letter: string; x: number; y: number; part: number }[] = [];
    lines.forEach((letters) => {
      let x = padding + (design.align === 'left' ? 0 : (width - measure(context, letters, room)) / 2);
      letters.forEach((letter) => {
        if (left > 0) {
          placed.push({ letter, x, y: y + leading * 0.5 + size * 0.36, part: motion === 'letters' ? clamp(left / FADING, 0, 1) : 1 });
        }
        left -= letter.trim() ? 1 : 0;
        x += context.measureText(letter).width + room;
      });
      y += leading;
    });
    const fill = () =>
      placed.forEach(({ letter, x, y: down, part }) => {
        context.globalAlpha = part;
        context.fillText(letter, x, down);
      });
    context.fillStyle = paint;
    if (backing === 'shadow') {
      context.shadowColor = isDark(color) ? 'rgb(255 255 255 / 0.5)' : 'rgb(0 0 0 / 0.45)';
      context.shadowBlur = Math.max(2, unit * 0.014);
      context.shadowOffsetY = unit * 0.003;
    }
    if (backing === 'outline') {
      context.strokeStyle = isDark(color) ? '#ffffff' : 'rgb(0 0 0 / 0.88)';
      context.lineWidth = Math.max(2, size * 0.13);
      placed.forEach(({ letter, x, y: down, part }) => {
        context.globalAlpha = part;
        context.strokeText(letter, x, down);
      });
    }
    if (backing === 'glow') {
      context.shadowColor = color;
      [0.045, 0.02].forEach((reach) => {
        context.shadowBlur = unit * reach;
        fill();
      });
      // The tube itself is almost white
      context.shadowBlur = unit * 0.006;
      context.fillStyle = `color-mix(in srgb, ${color} 35%, white)`;
    }
    fill();
    context.globalAlpha = 1;
    y += gap;
  });
  return { canvas, width: canvas.width / frameWidth, height: canvas.height / frameHeight };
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

/** How many letters a title shows already, or undefined when all of them come together. */
export const countShown = ({ title, subtitle }: TitleText, motion: TitleMotion, seconds: number, duration: number): number | undefined => {
  if (motion !== 'type' && motion !== 'words' && motion !== 'fast' && motion !== 'letters') {
    return undefined;
  }
  const words = `${title.trim()} ${subtitle.trim()}`.trim().split(/\s+/);
  const letters = countLetters(words.join(''));
  // Everyone needs some time to read it once it's all there
  const time = Math.min(duration * 0.5, motion === 'words' ? words.length / WORDS : letters / (motion === 'fast' ? FAST_LETTERS : LETTERS));
  const part = clamp(seconds / Math.max(time, 0.01), 0, 1);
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
export const getTitleMotion = (motion: TitleMotion, seconds: number, duration: number, away: TitleAway = 'soft'): TitleMoment => {
  const isSlow = motion === 'slow' || motion === 'drift';
  const comes = ease(seconds / Math.min(isSlow ? 1.8 : motion === 'focus' ? 1.1 : COME_IN, duration / 3));
  const goes = away === 'cut' ? 1 : clamp((duration - seconds) / Math.min(GO_AWAY, duration / 3), 0, 1);
  const isWritten = motion === 'type' || motion === 'words' || motion === 'fast' || motion === 'letters';
  const through = seconds / duration;
  // It falls faster and faster, and goes on growing a little once it's there
  const slam = clamp(seconds / Math.min(SLAM, duration / 4), 0, 1) ** 2;
  const getComing = (): number => (motion === 'none' || isWritten ? 1 : motion === 'slam' ? 0.25 + 0.75 * slam : comes);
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
