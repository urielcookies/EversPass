import { DEFAULT_ADJUSTMENTS, type AdjustmentKey, type Adjustments } from './types';

const STRENGTH_TOLERANCE = 1e-6;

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

export const PRESETS: Preset[] = [
  makePreset('original', 'Original'),
  makePreset('vivid', 'Vivid', {
    exposure: 0.2,
    contrast: 20,
    highlights: -15,
    shadows: 10,
    saturation: 20,
    vibrance: 25,
  }),
  makePreset('muted', 'Muted', {
    exposure: 0.1,
    contrast: -15,
    highlights: -20,
    shadows: 25,
    blacks: 10,
    saturation: -30,
    vibrance: -10,
  }),
  makePreset('bw', 'B&W', {
    contrast: 25,
    highlights: -10,
    shadows: 5,
    saturation: -100,
  }),
  makePreset('film', 'Film', {
    exposure: 0.1,
    contrast: 10,
    highlights: -20,
    shadows: 20,
    blacks: 25,
    temperature: 12,
    tint: 6,
    saturation: -10,
    vibrance: 5,
  }),
  makePreset('fade', 'Fade', {
    exposure: 0.15,
    contrast: -25,
    highlights: -30,
    blacks: 40,
    temperature: 5,
    saturation: -25,
    vibrance: -15,
  }),
  makePreset('dramatic', 'Dramatic', {
    exposure: -0.2,
    contrast: 50,
    highlights: -30,
    shadows: -20,
    temperature: -12,
    tint: -4,
    saturation: 10,
  }),
  makePreset('golden', 'Golden', {
    exposure: 0.2,
    contrast: 5,
    highlights: -10,
    shadows: 15,
    temperature: 28,
    tint: 4,
    saturation: 8,
    vibrance: 20,
  }),
  makePreset('cool', 'Cool', {
    exposure: 0.1,
    contrast: 10,
    highlights: -5,
    temperature: -28,
    tint: -4,
    saturation: 5,
  }),
];

const KEYS = Object.keys(DEFAULT_ADJUSTMENTS) as AdjustmentKey[];

export const applyStrength = (preset: Adjustments, strength: number): Adjustments => {
  const result = { ...DEFAULT_ADJUSTMENTS };
  KEYS.forEach((key) => {
    result[key] = (preset[key] * strength) / 100;
  });
  return result;
};

/** Works out the strength (1 to 100) from the sliders, so it stays right after undo or a reload. */
export const findStrength = (preset: Adjustments, adjustments: Adjustments): number | null => {
  const key = KEYS.find((item) => preset[item] !== 0);
  if (!key) {
    return KEYS.every((item) => adjustments[item] === 0) ? 100 : null;
  }

  const strength = Math.round((adjustments[key] / preset[key]) * 100);
  if (strength < 1 || strength > 100) {
    return null;
  }
  const expected = applyStrength(preset, strength);
  const isMatch = KEYS.every(
    (item) => Math.abs(expected[item] - adjustments[item]) < STRENGTH_TOLERANCE,
  );
  return isMatch ? strength : null;
};
