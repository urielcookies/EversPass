import type { TitleDesign } from './titles';

/** A finished title: words that show what it's for, and everything around them. */
export interface ReadyTitle extends TitleDesign {
  isReady: true;
  /** In English, for the page to translate. */
  sample: { title: string; subtitle: string };
}

const SOFT_DARK = { color: '#000000', opacity: 0.72, kind: 'soft' } as const;
const NO_SHADOW = { background: null, outline: null, shadow: null };

const wedding: ReadyTitle[] = [
  {
    id: 'readyVows', name: 'Our wedding', sample: { title: 'Our wedding', subtitle: 'June 12, 2027' }, isReady: true, isSecondPlain: true,
    title: { font: 'vibes', weight: 400, size: 0.2, spacing: 0 },
    subtitle: { font: 'cormorant', weight: 600, size: 0.05, spacing: 0.16, isUpper: true },
    gap: 0.044, align: 'middle', y: 0.5, motion: 'slow', away: 'soft', backing: 'shadow', color: '#ffffff', accent: '#f3dfb8',
    look: { shadow: SOFT_DARK }, art: [{ kind: 'sides', length: 0.09, thick: 0.003 }],
  },
  {
    id: 'readyInvitation', name: 'Ana & Luis', sample: { title: 'Ana & Luis', subtitle: 'are getting married' }, isReady: true,
    title: { font: 'cormorant', weight: 600, size: 0.125, spacing: 0.06, isUpper: true },
    subtitle: { font: 'playfairItalic', weight: 400, size: 0.045, spacing: 0.01 },
    gap: 0.075, align: 'middle', y: 0.5, motion: 'soft', away: 'soft', backing: 'none', color: '#2f3b30', accent: '#a07d45', room: { x: 0.11, y: 0.1 },
    look: { ...NO_SHADOW, background: { color: '#fbf6ec', opacity: 1, round: 0.006 } },
    art: [{ kind: 'frame', inset: 0.03, thick: 0.0045, isDouble: true }, { kind: 'rule', length: 0.26, thick: 0.0028, shape: 'heart', size: 0.026 }],
  },
  {
    id: 'readyJustMarried', name: 'Just married', sample: { title: 'Just married', subtitle: 'Ana & Luis' }, isReady: true,
    title: { font: 'playfairItalic', weight: 600, size: 0.145, spacing: 0 },
    subtitle: { font: 'montserrat', weight: 600, size: 0.034, spacing: 0.24, isUpper: true },
    gap: 0.026, align: 'middle', y: 0.5, motion: 'rise', away: 'soft', backing: 'shadow', color: '#ffffff', accent: '#ffffff',
    look: { shadow: SOFT_DARK }, art: [{ kind: 'emblem', shape: 'rings', size: 0.1, gap: 0.012 }],
  },
];

const birthday: ReadyTitle[] = [
  {
    id: 'readyConfetti', name: 'Happy birthday', sample: { title: 'Happy\nbirthday', subtitle: 'Sofia' }, isReady: true,
    title: { font: 'pacifico', weight: 400, size: 0.145, spacing: 0, leading: 1.42 },
    subtitle: { font: 'nunito', weight: 800, size: 0.056, spacing: 0.04 },
    gap: 0.045, align: 'middle', y: 0.5, motion: 'pop', away: 'soft', backing: 'shadow', color: '#ffffff', accent: '#ffcf4a', room: { x: 0.12, y: 0.09 },
    look: { shadow: SOFT_DARK },
    art: [
      { kind: 'pill', round: 0.1 },
      {
        kind: 'spread',
        shapes: [
          { shape: 'dot', x: 0.07, y: 0.3, size: 0.024, color: '#ff6f61' }, { shape: 'strip', x: 0.13, y: 0.13, size: 0.036, turn: 32, color: '#58c4dc' },
          { shape: 'star', x: 0.3, y: 0.08, size: 0.036, turn: -12, color: '#ffcf4a' }, { shape: 'strip', x: 0.06, y: 0.56, size: 0.034, turn: -40, color: '#ffcf4a' },
          { shape: 'dot', x: 0.15, y: 0.8, size: 0.02, color: '#58c4dc' }, { shape: 'star', x: 0.09, y: 0.94, size: 0.03, turn: 16, color: '#ff8fb8' },
          { shape: 'strip', x: 0.7, y: 0.07, size: 0.034, turn: -28, color: '#ff8fb8' }, { shape: 'dot', x: 0.86, y: 0.13, size: 0.024, color: '#ffcf4a' },
          { shape: 'star', x: 0.94, y: 0.32, size: 0.036, turn: 14, color: '#58c4dc' }, { shape: 'strip', x: 0.95, y: 0.58, size: 0.036, turn: 40, color: '#ff6f61' },
          { shape: 'dot', x: 0.86, y: 0.82, size: 0.022, color: '#ff8fb8' }, { shape: 'strip', x: 0.92, y: 0.95, size: 0.03, turn: -20, color: '#ffcf4a' },
        ],
      },
    ],
  },
  {
    id: 'readyYears', name: '30 years', sample: { title: '30', subtitle: 'and just getting started' }, isReady: true,
    title: { font: 'alfaSlab', weight: 400, size: 0.34, spacing: 0 },
    subtitle: { font: 'poppins', weight: 600, size: 0.04, spacing: 0.02 },
    gap: 0.012, align: 'middle', y: 0.5, motion: 'slam', away: 'soft', backing: 'none', color: '#ffd84a', accent: '#d42f3a',
    look: { shadow: { color: '#7d1424', opacity: 1, kind: 'hard' } }, art: [{ kind: 'pill', round: 0.012 }],
  },
];

const quince: ReadyTitle[] = [
  {
    id: 'readyQuince', name: 'Mis quince', sample: { title: 'Mis quince', subtitle: 'Valentina' }, isReady: true,
    title: { font: 'vibes', weight: 400, size: 0.21, spacing: 0 },
    subtitle: { font: 'cinzel', weight: 600, size: 0.046, spacing: 0.26, isUpper: true },
    gap: 0.042, align: 'middle', y: 0.5, motion: 'letters', away: 'blur', backing: 'shadow', color: '#ffe3ea', accent: '#f1cd84',
    look: { shadow: SOFT_DARK }, art: [{ kind: 'emblem', shape: 'crown', size: 0.1, gap: 0.004 }],
  },
  {
    id: 'readyXv', name: 'XV', sample: { title: 'XV', subtitle: 'Valentina' }, isReady: true,
    title: { font: 'cinzel', weight: 600, size: 0.32, spacing: 0.04, isUpper: true },
    subtitle: { font: 'dancing', weight: 700, size: 0.085, spacing: 0 },
    gap: 0.012, align: 'middle', y: 0.5, motion: 'open', away: 'soft', backing: 'shadow', color: '#f3d48c', accent: '#ffffff', isMetal: false,
    look: { shadow: SOFT_DARK }, art: [{ kind: 'sides', length: 0.09, thick: 0, shape: 'twig' }],
  },
];

const baby: ReadyTitle[] = [
  {
    id: 'readyOhBaby', name: 'Oh baby', sample: { title: 'Oh baby', subtitle: 'We can’t wait to meet you' }, isReady: true,
    title: { font: 'lobster', weight: 400, size: 0.15, spacing: 0 },
    subtitle: { font: 'nunito', weight: 700, size: 0.038, spacing: 0.02 },
    gap: 0.022, align: 'middle', y: 0.5, motion: 'pop', away: 'soft', backing: 'none', color: '#4a7a96', accent: '#66808f', room: { x: 0.125, y: 0.065 },
    look: { ...NO_SHADOW, background: { color: '#eaf5fa', opacity: 1, round: 0.07 } },
    art: [{ kind: 'spread', shapes: [{ shape: 'moon', x: 0.1, y: 0.25, size: 0.07, turn: -14, color: '#f3c969' }, { shape: 'star', x: 0.9, y: 0.2, size: 0.036, turn: 10, color: '#f3c969' }, { shape: 'star', x: 0.935, y: 0.42, size: 0.02, turn: -8, color: '#f3c969' }] }],
  },
  {
    id: 'readyWelcome', name: 'Welcome, Emma', sample: { title: 'Welcome,\nEmma', subtitle: 'Baby shower' }, isReady: true, isSecondFirst: true,
    title: { font: 'caveat', weight: 700, size: 0.19, spacing: 0, leading: 0.86 },
    subtitle: { font: 'josefin', weight: 600, size: 0.038, spacing: 0.24, isUpper: true },
    gap: 0.016, align: 'middle', y: 0.5, motion: 'rise', away: 'soft', backing: 'shadow', color: '#ffffff', accent: '#ffc9d6',
    look: { shadow: SOFT_DARK }, art: [{ kind: 'emblem', shape: 'balloon', size: 0.12, gap: 0.016 }],
  },
];

const graduation: ReadyTitle[] = [
  {
    id: 'readyClass', name: 'Class of 2027', sample: { title: 'Class of 2027', subtitle: 'Mariana Torres' }, isReady: true,
    title: { font: 'bebas', weight: 400, size: 0.19, spacing: 0.03, isUpper: true },
    subtitle: { font: 'montserrat', weight: 600, size: 0.04, spacing: 0.14, isUpper: true },
    gap: 0.05, align: 'middle', y: 0.5, motion: 'open', away: 'soft', backing: 'shadow', color: '#ffffff', accent: '#f2c14e',
    look: { shadow: SOFT_DARK }, art: [{ kind: 'emblem', shape: 'cap', size: 0.13, gap: 0.004 }, { kind: 'rule', length: 0.3, thick: 0.005 }],
  },
  {
    id: 'readyWeDidIt', name: 'We did it!', sample: { title: 'We did it!', subtitle: 'Graduation 2027' }, isReady: true,
    title: { font: 'bangers', weight: 400, size: 0.2, spacing: 0.02 },
    subtitle: { font: 'archivoBlack', weight: 400, size: 0.036, spacing: 0.02, isUpper: true },
    gap: 0.022, align: 'middle', y: 0.5, motion: 'slam', away: 'soft', backing: 'none', color: '#ffffff', accent: '#1d4ed8', turn: -4, room: { x: 0.09, y: 0.06 },
    look: { background: null, outline: { color: '#1d4ed8', opacity: 1, width: 0.14 }, shadow: SOFT_DARK },
    art: [{ kind: 'pill', round: 0.01 }, { kind: 'spread', shapes: [{ shape: 'star', x: 0.07, y: 0.2, size: 0.06, turn: -14, color: '#ffd84a' }, { shape: 'star', x: 0.94, y: 0.62, size: 0.05, turn: 12, color: '#ffd84a' }] }],
  },
];

const anniversary: ReadyTitle[] = [
  {
    id: 'readyTogether', name: '25 years together', sample: { title: '25', subtitle: 'years together' }, isReady: true, isSecondPlain: true,
    title: { font: 'lora', weight: 500, size: 0.33, spacing: -0.02 },
    subtitle: { font: 'playfairItalic', weight: 400, size: 0.054, spacing: 0.02 },
    gap: 0.02, align: 'middle', y: 0.5, motion: 'focus', away: 'blur', backing: 'shadow', color: '#ffffff', accent: '#e9d5a8',
    look: { shadow: SOFT_DARK }, art: [{ kind: 'sides', length: 0.085, thick: 0, shape: 'twig' }],
  },
  {
    id: 'readyStillUs', name: 'Still us', sample: { title: 'Still us', subtitle: 'since 2012' }, isReady: true, isSecondPlain: true,
    title: { font: 'dancing', weight: 700, size: 0.18, spacing: 0 },
    subtitle: { font: 'lora', weight: 500, size: 0.044, spacing: 0.06 },
    gap: 0.066, align: 'middle', y: 0.5, motion: 'soft', away: 'soft', backing: 'shadow', color: '#ffffff', accent: '#ffb3a7',
    look: { shadow: SOFT_DARK }, art: [{ kind: 'rule', length: 0.34, thick: 0.0035, shape: 'heart', size: 0.036 }],
  },
];

const trip: ReadyTitle[] = [
  {
    id: 'readySummer', name: 'Summer in Oaxaca', sample: { title: 'Oaxaca', subtitle: 'Summer in' }, isReady: true, isSecondFirst: true,
    title: { font: 'anton', weight: 400, size: 0.24, spacing: 0.02, isUpper: true },
    subtitle: { font: 'pacifico', weight: 400, size: 0.08, spacing: 0 },
    gap: 0.014, align: 'middle', y: 0.5, motion: 'slide', away: 'soft', backing: 'shadow', color: '#ffffff', accent: '#ffcf4a',
    look: { shadow: SOFT_DARK },
  },
  {
    id: 'readyPostcard', name: 'On our way', sample: { title: 'On our way', subtitle: 'Mexico City to Cancun' }, isReady: true,
    title: { font: 'elite', weight: 400, size: 0.1, spacing: 0.01 },
    subtitle: { font: 'courier', weight: 700, size: 0.036, spacing: 0.02 },
    gap: 0.074, align: 'middle', y: 0.5, motion: 'type', away: 'cut', backing: 'none', color: '#2b3440', accent: '#c2452d', turn: -3, room: { x: 0.085, y: 0.075 },
    look: { ...NO_SHADOW, background: { color: '#f4ead5', opacity: 1, round: 0.004 }, shadow: null },
    art: [{ kind: 'frame', inset: 0.022, thick: 0.004, isCorners: true }, { kind: 'rule', length: 0.4, thick: 0.004, shape: 'plane', size: 0.046 }],
  },
];

const holidays: ReadyTitle[] = [
  {
    id: 'readyChristmas', name: 'Merry Christmas', sample: { title: 'Merry Christmas', subtitle: 'from our family' }, isReady: true,
    title: { font: 'lobster', weight: 400, size: 0.16, spacing: 0 },
    subtitle: { font: 'lora', weight: 500, size: 0.044, spacing: 0.04 },
    gap: 0.026, align: 'middle', y: 0.5, motion: 'soft', away: 'soft', backing: 'none', color: '#fff8ec', accent: '#f0c869', room: { x: 0.135, y: 0.085 },
    look: { ...NO_SHADOW, background: { color: '#8c1f28', opacity: 1, round: 0.02 } },
    art: [
      { kind: 'frame', inset: 0.022, thick: 0.003, round: 0.012 },
      { kind: 'spread', shapes: [{ shape: 'flake', x: 0.085, y: 0.3, size: 0.062, color: '#e9b9b3' }, { shape: 'flake', x: 0.905, y: 0.72, size: 0.07, turn: 15, color: '#e9b9b3' }, { shape: 'flake', x: 0.07, y: 0.74, size: 0.034, turn: 10, color: '#d98d88' }, { shape: 'flake', x: 0.925, y: 0.26, size: 0.038, color: '#d98d88' }] },
    ],
  },
  {
    id: 'readyNewYear', name: 'Happy New Year', sample: { title: '2027', subtitle: 'Happy New Year' }, isReady: true, isSecondFirst: true,
    title: { font: 'abril', weight: 400, size: 0.28, spacing: 0.02 },
    subtitle: { font: 'josefin', weight: 600, size: 0.048, spacing: 0.26, isUpper: true },
    gap: 0.012, align: 'middle', y: 0.5, motion: 'open', away: 'soft', backing: 'shadow', color: '#f6d27c', accent: '#ffffff', room: { x: 0.13, y: 0.08 },
    look: { shadow: SOFT_DARK },
    art: [{ kind: 'spread', shapes: [{ shape: 'sparkle', x: 0.07, y: 0.32, size: 0.075, color: '#fff3cf' }, { shape: 'sparkle', x: 0.1, y: 0.62, size: 0.035, color: '#f6d27c' }, { shape: 'sparkle', x: 0.93, y: 0.7, size: 0.085, color: '#fff3cf' }, { shape: 'sparkle', x: 0.89, y: 0.26, size: 0.04, color: '#f6d27c' }] }],
  },
];

const anything: ReadyTitle[] = [
  {
    id: 'readyName', name: 'Maria Lopez', sample: { title: 'Maria Lopez', subtitle: 'Mother of the bride' }, isReady: true, isSecondPlain: true,
    title: { font: 'montserrat', weight: 700, size: 0.066, spacing: 0 },
    subtitle: { font: 'montserrat', weight: 500, size: 0.038, spacing: 0.01 },
    gap: 0.036, align: 'left', y: 0.82, motion: 'slide', away: 'soft', backing: 'shadow', color: '#ffffff', accent: '#ffcf4a',
    look: { shadow: SOFT_DARK }, art: [{ kind: 'rule', length: 0.12, thick: 0.007 }],
  },
  {
    id: 'readyPlace', name: 'Place and date', sample: { title: 'Puebla, Mexico', subtitle: 'June 12, 2027' }, isReady: true, isSecondPlain: true,
    title: { font: 'oswald', weight: 600, size: 0.078, spacing: 0.03, isUpper: true },
    subtitle: { font: 'oswald', weight: 400, size: 0.044, spacing: 0.06 },
    gap: 0.012, align: 'left', y: 0.82, motion: 'fast', away: 'cut', backing: 'shadow', color: '#ffffff', accent: '#ff8a5c', room: { x: 0.06, y: 0.045 },
    look: { shadow: SOFT_DARK }, art: [{ kind: 'bar', thick: 0.009 }],
  },
  {
    id: 'readyChapter', name: 'Chapter one', sample: { title: 'The morning', subtitle: 'Chapter one' }, isReady: true, isSecondFirst: true,
    title: { font: 'garamond', weight: 500, size: 0.135, spacing: 0 },
    subtitle: { font: 'montserrat', weight: 600, size: 0.031, spacing: 0.34, isUpper: true },
    gap: 0.05, align: 'middle', y: 0.5, motion: 'slow', away: 'soft', backing: 'shadow', color: '#ffffff', accent: '#e8e0d0',
    look: { shadow: SOFT_DARK }, art: [{ kind: 'rule', length: 0.16, thick: 0.003, shape: 'diamond', size: 0.018 }],
  },
  {
    id: 'readyEnd', name: 'The end', sample: { title: 'The end', subtitle: 'Thank you for being here' }, isReady: true,
    title: { font: 'abril', weight: 400, size: 0.17, spacing: 0 },
    subtitle: { font: 'garamond', weight: 500, size: 0.048, spacing: 0.02 },
    gap: 0.034, align: 'middle', y: 0.5, motion: 'focus', away: 'blur', backing: 'shadow', color: '#ffffff', accent: '#ffffff', room: { x: 0.12, y: 0.1 },
    look: { shadow: SOFT_DARK }, art: [{ kind: 'frame', inset: 0.035, thick: 0.004, isCorners: true }],
  },
];

export const READY_GROUPS = [
  { name: 'Wedding', titles: wedding },
  { name: 'Birthday', titles: birthday },
  { name: 'Quinceañera', titles: quince },
  { name: 'Baby shower', titles: baby },
  { name: 'Graduation', titles: graduation },
  { name: 'Anniversary', titles: anniversary },
  { name: 'Trip', titles: trip },
  { name: 'Holidays', titles: holidays },
  { name: 'For anything', titles: anything },
];

export const READY_TITLES: ReadyTitle[] = READY_GROUPS.flatMap(({ titles }) => titles);

export const isReadyTitle = (id: string): boolean => READY_TITLES.some((title) => title.id === id);
