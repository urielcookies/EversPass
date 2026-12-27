import { clamp } from 'lodash-es';
import { drawSticker } from './stickers';
import type { TitleBacking, TitleMotion, TitleText } from './types';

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

export interface DrawnTitle {
  canvas: HTMLCanvasElement;
  /** As a part of the frame's width and height. */
  width: number;
  height: number;
}

export const getMotionOf = ({ design, motion }: TitleText): TitleMotion => motion ?? getTitleDesign(design).motion;
export const getBackingOf = ({ design, backing }: TitleText): TitleBacking => backing ?? getTitleDesign(design).backing;

/** Dark letters need something bright around them, and bright ones something dark. */
const isDark = (color: string): boolean => {
  const [red, green, blue] = [1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16) || 0);
  return red * 0.3 + green * 0.59 + blue * 0.11 < 110;
};

/** Draws a title for a frame of this size. Shown is how many letters are there already, without the ones to come changing its size. */
export const drawTitle = (text: TitleText, frameWidth: number, frameHeight: number, shown = Infinity): DrawnTitle | null => {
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
  const blocks = [
    { text: title.trim(), line: design.title },
    { text: subtitle.trim(), line: design.subtitle },
  ]
    .filter(({ text }) => text)
    .map(({ text, line }) => {
      let size = line.size * unit;
      context.font = getFont(line, size);
      // One long word gets smaller instead of leaving the frame
      const longest = Math.max(...text.split(/\s+/).map((word) => measure(context, getLetters(word, line), line.spacing * size)));
      size *= Math.min(1, widest / longest);
      context.font = getFont(line, size);
      const room = line.spacing * size;
      const lines = splitLines(context, text, line, room, widest);
      return { line, size, room, lines, widths: lines.map((letters) => measure(context, letters, room)), leading: size * 1.12 };
    });
  const width = Math.max(...blocks.flatMap(({ widths }) => widths));
  const gap = design.gap * unit;
  const height = blocks.reduce((total, { lines, leading }) => total + lines.length * leading, 0) + (blocks.length > 1 ? gap : 0);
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
  blocks.forEach(({ line, size, room, lines, widths, leading }) => {
    context.font = getFont(line, size);
    const placed: { letter: string; x: number; y: number }[] = [];
    lines.forEach((letters, index) => {
      let x = padding + (design.align === 'left' ? 0 : (width - widths[index]) / 2);
      letters.forEach((letter) => {
        if (left > 0) {
          placed.push({ letter, x, y: y + leading * 0.5 + size * 0.36 });
        }
        left -= letter.trim() ? 1 : 0;
        x += context.measureText(letter).width + room;
      });
      y += leading;
    });
    const fill = () => placed.forEach(({ letter, x, y: down }) => context.fillText(letter, x, down));
    context.fillStyle = color;
    if (backing === 'shadow') {
      context.shadowColor = isDark(color) ? 'rgb(255 255 255 / 0.5)' : 'rgb(0 0 0 / 0.45)';
      context.shadowBlur = Math.max(2, unit * 0.014);
      context.shadowOffsetY = unit * 0.003;
    }
    if (backing === 'outline') {
      context.strokeStyle = isDark(color) ? '#ffffff' : 'rgb(0 0 0 / 0.88)';
      context.lineWidth = Math.max(2, size * 0.13);
      placed.forEach(({ letter, x, y: down }) => context.strokeText(letter, x, down));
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
    y += gap;
  });
  return { canvas, width: canvas.width / frameWidth, height: canvas.height / frameHeight };
};

const COME_IN = 0.7;
const GO_AWAY = 0.45;
const ease = (part: number): number => 1 - (1 - clamp(part, 0, 1)) ** 3;

/** Letters a second, for titles that get written. */
const LETTERS = 18;
const WORDS = 4;

const countLetters = (text: string): number => [...text.replace(/\s/g, '')].length;

/** How many letters a title shows already, or undefined when all of them come together. */
export const countShown = ({ title, subtitle }: TitleText, motion: TitleMotion, seconds: number, duration: number): number | undefined => {
  if (motion !== 'type' && motion !== 'words') {
    return undefined;
  }
  const words = `${title.trim()} ${subtitle.trim()}`.trim().split(/\s+/);
  const letters = countLetters(words.join(''));
  // Everyone needs some time to read it once it's all there
  const time = Math.min(duration * 0.5, motion === 'type' ? letters / LETTERS : words.length / WORDS);
  const part = clamp(seconds / Math.max(time, 0.01), 0, 1);
  if (part === 1) {
    return undefined;
  }
  return motion === 'type' ? Math.floor(part * letters) : countLetters(words.slice(0, Math.floor(part * words.length) + 1).join(''));
};

/** How a title looks at a moment. Times are in seconds. */
export const getTitleMotion = (motion: TitleMotion, seconds: number, duration: number): { opacity: number; zoom: number; down: number; across: number } => {
  const comes = ease(seconds / Math.min(COME_IN, duration / 3));
  const goes = clamp((duration - seconds) / Math.min(GO_AWAY, duration / 3), 0, 1);
  const isWritten = motion === 'type' || motion === 'words';
  return {
    opacity: motion === 'none' ? 1 : isWritten ? goes : comes * goes,
    zoom: motion === 'open' ? 0.94 + 0.06 * comes + 0.03 * (seconds / duration) : motion === 'pop' ? 1.18 - 0.18 * comes : 1,
    down: motion === 'rise' ? 0.018 * (1 - comes) : 0,
    across: motion === 'slide' ? -0.12 * (1 - comes) : 0,
  };
};
