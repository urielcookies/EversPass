export interface Adjustments {
  exposure: number;
  contrast: number;
  highlights: number;
  shadows: number;
  whites: number;
  blacks: number;
  temperature: number;
  tint: number;
  vibrance: number;
  saturation: number;
}

/** Sizes and positions are shares of the photo, so one crop fits the preview and the full photo alike. */
export interface Crop {
  /** Quarter turns clockwise. */
  turns: 0 | 1 | 2 | 3;
  /** Extra tilt in degrees, clockwise. */
  angle: number;
  /** Middle of the crop on the photo as it was taken, from 0 to 1. */
  centerX: number;
  centerY: number;
  /** Share of the photo's width and height after the quarter turns. */
  width: number;
  height: number;
}

export interface Edits {
  adjustments: Adjustments;
  crop: Crop;
}

export type AdjustmentKey = keyof Adjustments;

export interface SliderConfig {
  key: AdjustmentKey;
  label: string;
  min: number;
  max: number;
  step: number;
}

export interface SliderGroup {
  title: string;
  sliders: SliderConfig[];
}

export const DEFAULT_ADJUSTMENTS: Adjustments = {
  exposure: 0,
  contrast: 0,
  highlights: 0,
  shadows: 0,
  whites: 0,
  blacks: 0,
  temperature: 0,
  tint: 0,
  vibrance: 0,
  saturation: 0,
};

export const FULL_CROP: Crop = { turns: 0, angle: 0, centerX: 0.5, centerY: 0.5, width: 1, height: 1 };

export const DEFAULT_EDITS: Edits = { adjustments: DEFAULT_ADJUSTMENTS, crop: FULL_CROP };

const percentSlider = (key: AdjustmentKey, label: string): SliderConfig => ({
  key,
  label,
  min: -100,
  max: 100,
  step: 1,
});

export const SLIDER_GROUPS: SliderGroup[] = [
  {
    title: 'Light',
    sliders: [
      { key: 'exposure', label: 'Exposure', min: -5, max: 5, step: 0.05 },
      percentSlider('contrast', 'Contrast'),
      percentSlider('highlights', 'Highlights'),
      percentSlider('shadows', 'Shadows'),
      percentSlider('whites', 'Whites'),
      percentSlider('blacks', 'Blacks'),
    ],
  },
  {
    title: 'Color',
    sliders: [
      percentSlider('temperature', 'Temperature'),
      percentSlider('tint', 'Tint'),
      percentSlider('vibrance', 'Vibrance'),
      percentSlider('saturation', 'Saturation'),
    ],
  },
];
