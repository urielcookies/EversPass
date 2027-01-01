import { mapValues } from 'lodash-es';
import { blendCurves, findCurveStrength, isSameCurves } from './curve';
import {
  ADJUSTMENT_KEYS,
  DEFAULT_ADJUSTMENTS,
  DEFAULT_CURVES,
  GRADE_ZONES,
  type AdjustmentKey,
  type Adjustments,
  type Curves,
} from './types';

const STRENGTH_TOLERANCE = 1e-6;

/** These say what kind, and not how much. Weaker grain is fainter, not finer, and a weaker tint keeps its color. */
const KIND_KEYS = new Set<AdjustmentKey>(['grainSize', ...GRADE_ZONES.map((zone) => `${zone}TintHue` as const)]);

export interface Preset {
  id: string;
  label: string;
  adjustments: Adjustments;
}

const makePreset = (id: string, label: string, overrides: Partial<Adjustments> = {}): Preset => ({
  id,
  label,
  adjustments: { ...DEFAULT_ADJUSTMENTS, ...overrides },
});

type CurvePoints = [x: number, y: number][];

const makeCurves = (channels: Partial<Record<keyof Curves, CurvePoints>>): Curves => ({
  ...DEFAULT_CURVES,
  ...mapValues(channels, (points = []) => points.map(([x, y]) => ({ x, y }))),
});

// Fujifilm's three kinds of grain: weak and small, strong and small, strong and large.
const WEAK_GRAIN = { grain: 14, grainSize: 10 };
const STRONG_GRAIN = { grain: 26, grainSize: 15 };
const COARSE_GRAIN = { grain: 26, grainSize: 55 };

export const BASIC_PRESETS: Preset[] = [
  makePreset('original', 'Original'),
  makePreset('vivid', 'Vivid', {
    exposure: 0.1,
    contrast: 10,
    highlights: -20,
    shadows: 12,
    vibrance: 32,
    saturation: 6,
    orangeSaturation: -8,
    yellowHue: -6,
    greenSaturation: 8,
    blueSaturation: 12,
    blueBrightness: -12,
    curves: makeCurves({ all: [[0, 0], [0.25, 0.225], [0.75, 0.785], [1, 1]] }),
  }),
  makePreset('muted', 'Muted', {
    exposure: 0.1,
    contrast: -8,
    highlights: -22,
    shadows: 20,
    saturation: -24,
    vibrance: -8,
    orangeSaturation: 10,
    greenSaturation: -22,
    blueSaturation: -12,
    curves: makeCurves({ all: [[0, 0.035], [0.25, 0.25], [0.75, 0.745], [1, 0.975]] }),
  }),
  makePreset('bw', 'B&W', {
    ...WEAK_GRAIN,
    contrast: 14,
    highlights: -14,
    shadows: 6,
    saturation: -100,
    // Colors turn into grays: brighter skin, darker skies.
    redBrightness: 10,
    orangeBrightness: 14,
    aquaBrightness: -18,
    blueBrightness: -34,
    curves: makeCurves({ all: [[0, 0.01], [0.25, 0.215], [0.75, 0.79], [1, 0.995]] }),
  }),
  makePreset('film', 'Film', {
    ...WEAK_GRAIN,
    exposure: 0.1,
    highlights: -24,
    shadows: 14,
    temperature: 11,
    tint: 8,
    saturation: -8,
    greenHue: 12,
    greenSaturation: -20,
    blueHue: -14,
    blueSaturation: -12,
    curves: makeCurves({
      all: [[0, 0.05], [0.25, 0.24], [0.75, 0.775], [1, 0.97]],
      blue: [[0, 0.015], [0.5, 0.5], [1, 0.98]],
    }),
  }),
  makePreset('fade', 'Fade', {
    exposure: 0.1,
    contrast: -14,
    highlights: -26,
    temperature: 5,
    saturation: -22,
    vibrance: -10,
    orangeSaturation: 8,
    curves: makeCurves({ all: [[0, 0.11], [0.25, 0.285], [0.75, 0.745], [1, 0.94]] }),
  }),
  makePreset('dramatic', 'Dramatic', {
    exposure: -0.1,
    contrast: 22,
    highlights: -34,
    shadows: -8,
    temperature: -8,
    saturation: -6,
    orangeSaturation: 8,
    blueHue: -10,
    blueBrightness: -24,
    aquaBrightness: -12,
    curves: makeCurves({ all: [[0, 0], [0.25, 0.185], [0.75, 0.79], [1, 1]] }),
  }),
  makePreset('golden', 'Golden', {
    exposure: 0.15,
    highlights: -22,
    shadows: 14,
    temperature: 25,
    tint: 10,
    vibrance: 14,
    orangeBrightness: 6,
    yellowHue: -16,
    yellowSaturation: 10,
    greenHue: -14,
    greenSaturation: -10,
    blueSaturation: -16,
    curves: makeCurves({
      all: [[0, 0.015], [0.25, 0.24], [0.75, 0.78], [1, 0.99]],
      blue: [[0, 0.015], [0.5, 0.49], [1, 0.965]],
    }),
  }),
  makePreset('cool', 'Cool', {
    exposure: 0.1,
    contrast: 6,
    highlights: -14,
    temperature: -22,
    tint: -3,
    // Keeps skin from turning gray.
    orangeSaturation: 14,
    orangeBrightness: 4,
    greenHue: 14,
    blueHue: -8,
    blueSaturation: 6,
    curves: makeCurves({
      all: [[0, 0.01], [0.25, 0.235], [0.75, 0.775], [1, 0.995]],
      blue: [[0, 0.02], [0.5, 0.505], [1, 1]],
    }),
  }),
];

/**
 * Fujifilm film recipes translated into sliders. Each starts from its base simulation (Classic Chrome, Classic
 * Negative, Eterna or Acros), then adds the recipe's tone, color, white balance shift and grain.
 */
export const FILM_PRESETS: Preset[] = [
  // Classic Chrome, highlight -1, shadow -1, color +2, white balance red +2 blue -4.
  makePreset('reggies-portra', "Reggie's Portra", {
    ...WEAK_GRAIN,
    exposure: 0.15,
    highlights: -22,
    shadows: 14,
    temperature: 13,
    tint: 4,
    saturation: -6,
    redSaturation: 6,
    orangeSaturation: 5,
    orangeBrightness: 5,
    yellowHue: -10,
    greenSaturation: -26,
    greenBrightness: -8,
    blueHue: -14,
    blueSaturation: -14,
    blueBrightness: -10,
    curves: makeCurves({ all: [[0, 0.025], [0.25, 0.24], [0.75, 0.77], [1, 0.98]] }),
  }),
  // Classic Chrome, highlight -1.5, shadow +0.5, color +3, daylight red +4 blue -5.
  makePreset('kodak-gold-200', 'Kodak Gold 200', {
    ...STRONG_GRAIN,
    exposure: 0.2,
    highlights: -30,
    shadows: -6,
    temperature: 25,
    tint: 8,
    saturation: 2,
    redSaturation: 10,
    yellowHue: -16,
    yellowSaturation: 16,
    greenHue: -22,
    greenSaturation: -16,
    blueHue: -14,
    blueSaturation: -20,
    orangeSaturation: -5,
    curves: makeCurves({ all: [[0, 0.035], [0.25, 0.235], [0.75, 0.78], [1, 0.97]] }),
  }),
  // Classic Chrome, highlight 0, shadow -2, color +2, 5200K red +1 blue -6.
  makePreset('kodak-portra-400', 'Kodak Portra 400', {
    ...STRONG_GRAIN,
    exposure: 0.25,
    contrast: -8,
    highlights: -24,
    shadows: 30,
    temperature: 17,
    tint: -2,
    saturation: -10,
    orangeBrightness: 9,
    yellowSaturation: -8,
    greenHue: 8,
    greenSaturation: -30,
    greenBrightness: 6,
    blueHue: -18,
    blueSaturation: -20,
    blueBrightness: 6,
    curves: makeCurves({ all: [[0, 0.045], [0.3, 0.315], [0.75, 0.775], [1, 0.975]] }),
  }),
  // Acros, highlight 0, shadow +3, clarity +4, daylight red +9 blue -9, which brightens skin and darkens skies.
  makePreset('kodak-tri-x-400', 'Kodak Tri-X 400', {
    ...COARSE_GRAIN,
    exposure: 0.1,
    contrast: 22,
    shadows: -24,
    saturation: -100,
    temperature: 30,
    blueBrightness: -30,
    aquaBrightness: -15,
    curves: makeCurves({ all: [[0, 0.015], [0.25, 0.19], [0.75, 0.81], [1, 0.99]] }),
  }),
  // Classic Chrome, highlight 0, shadow 0, color +2, clarity +3, daylight red +2 blue -5.
  makePreset('kodachrome-64', 'Kodachrome 64', {
    ...WEAK_GRAIN,
    exposure: 0.1,
    highlights: -8,
    temperature: 10,
    tint: 3,
    saturation: -6,
    redSaturation: 12,
    redBrightness: -10,
    orangeSaturation: -8,
    yellowHue: -10,
    yellowSaturation: 8,
    greenSaturation: -20,
    greenBrightness: -14,
    aquaSaturation: -6,
    blueHue: -12,
    blueSaturation: 10,
    blueBrightness: -24,
    curves: makeCurves({ all: [[0, 0.008], [0.25, 0.195], [0.75, 0.79], [1, 0.985]] }),
  }),
  // Classic Negative, highlight -2, shadow +3, color +4, 5800K red +1 blue -3.
  makePreset('pacific-blues', 'Pacific Blues', {
    ...COARSE_GRAIN,
    exposure: 0.3,
    contrast: 10,
    highlights: -38,
    shadows: -18,
    temperature: -6,
    tint: -4,
    redHue: 8,
    orangeSaturation: -8,
    yellowSaturation: -14,
    greenHue: 24,
    greenSaturation: -22,
    greenBrightness: -10,
    aquaSaturation: 22,
    blueHue: -26,
    blueSaturation: 28,
    blueBrightness: -14,
    curves: makeCurves({ all: [[0, 0.03], [0.25, 0.21], [0.75, 0.78], [1, 0.97]] }),
  }),
  // Classic Negative, highlight -2, shadow -1, color +1, white balance red +1 blue -3.
  makePreset('reggies-superia', "Reggie's Superia", {
    ...COARSE_GRAIN,
    exposure: 0.1,
    contrast: 14,
    highlights: -32,
    shadows: 6,
    temperature: 8,
    tint: -5,
    saturation: -8,
    redHue: 8,
    redSaturation: 10,
    orangeSaturation: -4,
    yellowSaturation: -10,
    greenHue: 26,
    greenSaturation: -12,
    greenBrightness: -14,
    blueHue: -24,
    blueSaturation: -4,
    blueBrightness: -18,
    curves: makeCurves({
      all: [[0, 0.025], [0.25, 0.215], [0.75, 0.77], [1, 0.965]],
      green: [[0, 0.012], [0.5, 0.505], [1, 0.995]],
    }),
  }),
  // Classic Negative, highlight -2, shadow +1, color +4, white balance red +4 blue -5.
  makePreset('classic-cuban-negative', 'Classic Cuban Negative', {
    ...COARSE_GRAIN,
    exposure: 0.1,
    contrast: 24,
    highlights: -34,
    shadows: -6,
    temperature: 22,
    tint: 8,
    redSaturation: 8,
    redBrightness: -6,
    orangeSaturation: -4,
    yellowHue: -20,
    yellowSaturation: 8,
    greenHue: 14,
    greenSaturation: -30,
    greenBrightness: -14,
    aquaSaturation: 10,
    blueHue: -30,
    blueSaturation: 6,
    blueBrightness: -16,
    curves: makeCurves({ all: [[0, 0.035], [0.25, 0.21], [0.75, 0.775], [1, 0.96]] }),
  }),
  // Eterna, highlight 0, shadow +2, color +4, fluorescent light red -6 blue -4.
  makePreset('cinestill-800t', 'CineStill 800T', {
    ...COARSE_GRAIN,
    highlights: -16,
    shadows: -8,
    temperature: -32,
    tint: -12,
    saturation: 6,
    redHue: 10,
    redSaturation: 20,
    orangeSaturation: 8,
    aquaSaturation: 16,
    blueHue: -20,
    // Blue-green shadows under warm lights.
    curves: makeCurves({
      all: [[0, 0.025], [0.25, 0.225], [0.75, 0.765], [1, 0.97]],
      red: [[0, 0], [0.25, 0.235], [0.75, 0.775], [1, 1]],
      blue: [[0, 0.03], [0.25, 0.265], [0.75, 0.735], [1, 0.95]],
    }),
  }),
  // Classic Chrome, dynamic range priority, color +4, 4350K red +6 blue -8, brightened by 2/3 to 1 1/3.
  makePreset('vibrant-arizona', 'Vibrant Arizona', {
    ...WEAK_GRAIN,
    exposure: 0.3,
    contrast: -16,
    highlights: -40,
    shadows: 26,
    temperature: 20,
    tint: 9,
    saturation: 4,
    redHue: 6,
    redSaturation: 8,
    orangeSaturation: 0,
    orangeBrightness: 6,
    yellowHue: -14,
    yellowSaturation: 6,
    greenHue: -14,
    greenSaturation: -18,
    aquaSaturation: 12,
    blueHue: -34,
    blueSaturation: 4,
    blueBrightness: 6,
    curves: makeCurves({ all: [[0, 0.04], [0.3, 0.32], [0.75, 0.77], [1, 0.965]] }),
  }),
];

export const applyStrength = (preset: Adjustments, strength: number): Adjustments => {
  const result = { ...DEFAULT_ADJUSTMENTS, curves: blendCurves(preset.curves, strength / 100), lut: strength > 0 ? preset.lut : null };
  ADJUSTMENT_KEYS.forEach((key) => {
    const share = KIND_KEYS.has(key) && strength > 0 ? 1 : strength / 100;
    result[key] = preset[key] * share;
  });
  return result;
};

/** Works out the strength (1 to 100) from the sliders, so it stays right after undo or a reload. */
export const findStrength = (preset: Adjustments, adjustments: Adjustments): number | null => {
  const key = ADJUSTMENT_KEYS.find((item) => !KIND_KEYS.has(item) && preset[item] !== 0);
  const share = key ? adjustments[key] / preset[key] : findCurveStrength(preset.curves, adjustments.curves);
  const strength = Math.round(share * 100);
  if (strength < 1 || strength > 100) {
    return null;
  }
  const expected = applyStrength(preset, strength);
  const isMatch =
    expected.lut === adjustments.lut &&
    ADJUSTMENT_KEYS.every((item) => Math.abs(expected[item] - adjustments[item]) < STRENGTH_TOLERANCE) &&
    isSameCurves(expected.curves, adjustments.curves, STRENGTH_TOLERANCE);
  return isMatch ? strength : null;
};
