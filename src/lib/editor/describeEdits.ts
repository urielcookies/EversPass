import { isEqual, uniq } from 'lodash-es';
import { DEFAULT_EDITS, SLIDER_GROUPS, type Adjustments, type Crop, type Edits } from './types';

const LABELS = new Map<string, string>(SLIDER_GROUPS.flatMap(({ sliders }) => sliders.map(({ key, label }) => [key, label] as const)));

const nameAdjustment = (key: keyof Adjustments): string => {
  if (key === 'curves') {
    return 'Curves';
  }
  if (key === 'lut' || key === 'lutStrength') {
    return 'LUT';
  }
  if (key.includes('Tint')) {
    return 'Color grading';
  }
  return LABELS.get(key) ?? 'Color mixer';
};

const nameCrop = (before: Crop, after: Crop): string => {
  if (before.isFlipped !== after.isFlipped) {
    return 'Flip';
  }
  return before.turns === after.turns ? 'Crop' : 'Rotate';
};

/** What someone did between two states of a photo, in a few words, for undo and redo. */
export const describeEdits = (before: Edits, after: Edits): string => {
  if (isEqual(after, { ...DEFAULT_EDITS, camera: after.camera })) {
    return 'Reset';
  }
  const keys = (Object.keys(after.adjustments) as (keyof Adjustments)[]).filter((key) => !isEqual(before.adjustments[key], after.adjustments[key]));
  const names = uniq([
    ...keys.map(nameAdjustment),
    ...(isEqual(before.crop, after.crop) ? [] : [nameCrop(before.crop, after.crop)]),
    ...(isEqual(before.masks, after.masks) ? [] : ['Masks']),
    ...(isEqual(before.spots, after.spots) ? [] : ['Retouch']),
    ...(before.camera.hasLensFix === after.camera.hasLensFix ? [] : ['Lens']),
    ...(before.camera.hasCameraColors === after.camera.hasCameraColors ? [] : ['Camera colors']),
  ]);
  // Presets, Auto and copied edits change many at once
  return names.length === 1 ? names[0] : 'Several values';
};
