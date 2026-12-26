import { clamp } from 'lodash-es';
import type { TitleText } from './types';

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

export type TitleMotion = 'rise' | 'open' | 'pop' | 'none';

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
  hasShadow: boolean;
  /** A box behind the letters. */
  box?: string;
  color: string;
}

export const TITLE_DESIGNS: TitleDesign[] = [
  {
    id: 'wide',
    name: 'Wide',
    title: { font: 'montserrat', weight: 600, size: 0.12, spacing: 0.32, isUpper: true },
    subtitle: { font: 'montserrat', weight: 500, size: 0.032, spacing: 0.28, isUpper: true },
    gap: 0.03, align: 'middle', y: 0.36, motion: 'open', hasShadow: true, color: '#ffffff',
  },
  {
    id: 'elegant',
    name: 'Elegant',
    title: { font: 'playfair', weight: 500, size: 0.135, spacing: 0.01 },
    subtitle: { font: 'playfairItalic', weight: 400, size: 0.05, spacing: 0.02 },
    gap: 0.024, align: 'middle', y: 0.5, motion: 'rise', hasShadow: true, color: '#ffffff',
  },
  {
    id: 'bold',
    name: 'Bold',
    title: { font: 'anton', weight: 400, size: 0.2, spacing: 0.01, isUpper: true },
    subtitle: { font: 'montserrat', weight: 700, size: 0.042, spacing: 0.06, isUpper: true },
    gap: 0.026, align: 'middle', y: 0.5, motion: 'pop', hasShadow: true, color: '#ffffff',
  },
  {
    id: 'handwritten',
    name: 'Handwritten',
    title: { font: 'caveat', weight: 700, size: 0.17, spacing: 0 },
    subtitle: { font: 'caveat', weight: 500, size: 0.072, spacing: 0.01 },
    gap: 0.004, align: 'middle', y: 0.5, motion: 'rise', hasShadow: true, color: '#ffffff',
  },
  {
    id: 'label',
    name: 'Label',
    title: { font: 'montserrat', weight: 700, size: 0.046, spacing: 0.01 },
    subtitle: { font: 'montserrat', weight: 500, size: 0.032, spacing: 0.01 },
    gap: 0.012, align: 'left', y: 0.84, motion: 'rise', hasShadow: false, box: 'rgb(12 14 12 / 0.72)', color: '#ffffff',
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

/** Draws a title for a frame of this size. */
export const drawTitle = ({ title, subtitle, design: id, color }: TitleText, frameWidth: number, frameHeight: number): DrawnTitle | null => {
  const design = getTitleDesign(id);
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context || (!title.trim() && !subtitle.trim())) {
    return null;
  }
  const unit = Math.min(frameWidth, frameHeight);
  const padding = Math.ceil(unit * (design.box ? 0.032 : 0.05));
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

  if (design.box) {
    context.fillStyle = design.box;
    context.beginPath();
    context.roundRect(0, 0, canvas.width, canvas.height, unit * 0.014);
    context.fill();
  }
  context.textBaseline = 'alphabetic';
  let y = padding;
  blocks.forEach(({ line, size, room, lines, widths, leading }) => {
    context.font = getFont(line, size);
    context.fillStyle = color;
    if (design.hasShadow) {
      context.shadowColor = 'rgb(0 0 0 / 0.45)';
      context.shadowBlur = Math.max(2, unit * 0.014);
      context.shadowOffsetY = unit * 0.003;
    }
    lines.forEach((letters, index) => {
      let x = padding + (design.align === 'left' ? 0 : (width - widths[index]) / 2);
      letters.forEach((letter) => {
        context.fillText(letter, x, y + leading * 0.5 + size * 0.36);
        x += context.measureText(letter).width + room;
      });
      y += leading;
    });
    y += gap;
  });
  return { canvas, width: canvas.width / frameWidth, height: canvas.height / frameHeight };
};

const COME_IN = 0.7;
const GO_AWAY = 0.45;
const ease = (part: number): number => 1 - (1 - clamp(part, 0, 1)) ** 3;

/** How a title looks at a moment. Times are in seconds. */
export const getTitleMotion = (motion: TitleMotion, seconds: number, duration: number): { opacity: number; zoom: number; down: number } => {
  const comes = ease(seconds / Math.min(COME_IN, duration / 3));
  const goes = clamp((duration - seconds) / Math.min(GO_AWAY, duration / 3), 0, 1);
  const opacity = motion === 'none' ? 1 : comes * goes;
  return {
    opacity,
    zoom: motion === 'open' ? 0.94 + 0.06 * comes + 0.03 * (seconds / duration) : motion === 'pop' ? 1.18 - 0.18 * comes : 1,
    down: motion === 'rise' ? 0.018 * (1 - comes) : 0,
  };
};
