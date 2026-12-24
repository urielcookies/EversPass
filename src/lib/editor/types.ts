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
