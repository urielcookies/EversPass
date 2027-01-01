export const MIXER_COLORS = ['red', 'orange', 'yellow', 'green', 'aqua', 'blue', 'purple', 'magenta'] as const;
export const MIXER_CHANNELS = ['Hue', 'Saturation', 'Brightness'] as const;
/** The parts of a photo that can each be tinted. */
export const GRADE_ZONES = ['shadows', 'midtones', 'highlights'] as const;
export const CURVE_CHANNELS = ['all', 'red', 'green', 'blue'] as const;

export type MixerColor = (typeof MIXER_COLORS)[number];
export type MixerChannel = (typeof MIXER_CHANNELS)[number];
export type MixerKey = `${MixerColor}${MixerChannel}`;
export type GradeZone = (typeof GRADE_ZONES)[number];
export type GradeKey = `${GradeZone}TintHue` | `${GradeZone}TintStrength`;
export type CurveChannel = (typeof CURVE_CHANNELS)[number];

/** Both from 0 (black) to 1 (white): how bright a tone was, and how bright it becomes. */
export interface CurvePoint {
  x: number;
  y: number;
}

/** Ordered from dark to bright. The first point is always at x 0 and the last at x 1. */
export type Curves = Record<CurveChannel, CurvePoint[]>;

interface BasicAdjustments {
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
  clarity: number;
  texture: number;
  dehaze: number;
  vignette: number;
  sharpness: number;
  noiseReduction: number;
  colorNoiseReduction: number;
  grain: number;
  grainSize: number;
  glow: number;
  /** How much of the color table is used, from 0 to 100. */
  lutStrength: number;
}

export type AdjustmentKey = keyof BasicAdjustments | MixerKey | GradeKey;

export interface Adjustments extends Record<AdjustmentKey, number> {
  curves: Curves;
  /** The color table on top of everything else. */
  lut: string | null;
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
  /** Straightens buildings that lean back, from -100 to 100. Applied before the rest of the crop. */
  vertical: number;
  /** The same for walls that lead away to one side. */
  horizontal: number;
  /** Mirrors the finished crop left to right, after everything else, so masks and spots stay where they are. */
  isFlipped: boolean;
}

/** What a mask can change on its part of the photo. The renderer sends these to the GPU in this order. */
export const MASK_KEYS = [
  'exposure',
  'contrast',
  'highlights',
  'shadows',
  'whites',
  'blacks',
  'temperature',
  'tint',
  'vibrance',
  'saturation',
] as const;

/** Missing on masks from before these existed. The renderer sends these in this order too. */
export const MASK_EXTRA_KEYS = ['blur', 'smooth', 'clarity', 'texture', 'dehaze', 'sharpness', 'newHue', 'newColor'] as const;

export type MaskKey = (typeof MASK_KEYS)[number];
export type MaskExtraKey = (typeof MASK_EXTRA_KEYS)[number];
export type MaskAdjustments = Record<MaskKey, number>;

/** Shares of the photo as it was taken, from 0 to 1, so a mask stays in place when the crop changes. */
interface MaskPoint {
  x: number;
  y: number;
}

export interface BrushStroke {
  points: MaskPoint[];
  /** Radius as a share of the photo's longest side. */
  size: number;
  /** From 0 to 100. */
  softness: number;
  isErasing: boolean;
  /** The outlines of an object that was found. It is filled, and has no painted points. */
  rings?: MaskPoint[][];
}

interface MaskBase {
  id: string;
  /** Changes everything outside the area instead. */
  isInverted: boolean;
  /** Added on top of the photo's own sliders. */
  adjustments: MaskAdjustments;
  /** How far out of focus the area is, from 0 to 100. */
  blur?: number;
  /** How much blotches are evened out, from 0 to 100. */
  smooth?: number;
  /** These four do the same as the photo's own sliders. */
  clarity?: number;
  texture?: number;
  dehaze?: number;
  sharpness?: number;
  /** Where the new color is on the OKLCH color wheel, in degrees. */
  newHue?: number;
  /** How strong the new color is, from 0 to 100. */
  newColor?: number;
}

export interface BrushMask extends MaskBase {
  /** An object starts by drawing around something, and can be painted on like a brush mask. */
  kind: 'brush' | 'object';
  strokes: BrushStroke[];
  /** How softly all of it ends, from 0 to 100, on top of how soft each stroke is. */
  edge?: number;
}

/** Full strength before the start, fading to nothing at the end. */
export interface LinearMask extends MaskBase {
  kind: 'linear';
  start: MaskPoint;
  end: MaskPoint;
}

export interface RadialMask extends MaskBase {
  kind: 'radial';
  center: MaskPoint;
  /** Shares of the photo's longest side. */
  radiusX: number;
  radiusY: number;
  /** From 0 to 100. */
  softness: number;
}

/** Every part of the photo with a color like this one. */
export interface ColorMask extends MaskBase {
  kind: 'color';
  /** In OKLab, as it was before any edits. Null until one is picked on the photo. */
  color: [lightness: number, a: number, b: number] | null;
  /** How different a color can be, from 0 to 100. */
  range: number;
  /** From 0 to 100. */
  softness: number;
}

/** Every part of the photo that is this bright. */
export interface BrightnessMask extends MaskBase {
  kind: 'brightness';
  /** Both from 0 (black) to 100 (white). */
  darkest: number;
  brightest: number;
  /** From 0 to 100. */
  softness: number;
}

export type Mask = BrushMask | LinearMask | RadialMask | ColorMask | BrightnessMask;
export type MaskKind = Mask['kind'];

/** Something removed from the photo, by copying a clean part of it over. */
export interface Spot {
  id: string;
  /** One point for a tap, more for a painted line. */
  points: MaskPoint[];
  /** Radius as a share of the photo's longest side. */
  size: number;
  /** How far away the clean part is. */
  offset: MaskPoint;
}

/** Where editing starts from. Switched for each photo, so looks and presets leave them alone. */
export interface CameraSettings {
  /** Shows a RAW photo in the colors its camera would have given it. */
  hasCameraColors: boolean;
  /** Straightens bent lines and brightens dark corners. */
  hasLensFix: boolean;
}

export interface Edits {
  adjustments: Adjustments;
  camera: CameraSettings;
  crop: Crop;
  masks: Mask[];
  /** Later ones can cover or copy from earlier ones. */
  spots: Spot[];
}

export interface SliderConfig<Key extends string = AdjustmentKey> {
  key: Key;
  label: string;
  min: number;
  max: number;
  step: number;
  /** CSS background that shows what each end of the slider does. */
  track?: string;
}

export interface SliderGroup {
  title: AdjustmentTool;
  sliders: SliderConfig[];
}

export const getMixerKeys = (color: MixerColor): MixerKey[] =>
  MIXER_CHANNELS.map((channel): MixerKey => `${color}${channel}`);

const MIXER_KEYS = MIXER_COLORS.flatMap(getMixerKeys);

export const GRADE_KEYS = GRADE_ZONES.flatMap((zone): GradeKey[] => [`${zone}TintHue`, `${zone}TintStrength`]);

const STRAIGHT: CurvePoint[] = [
  { x: 0, y: 0 },
  { x: 1, y: 1 },
];

export const DEFAULT_CURVES: Curves = { all: STRAIGHT, red: STRAIGHT, green: STRAIGHT, blue: STRAIGHT };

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
  clarity: 0,
  texture: 0,
  dehaze: 0,
  vignette: 0,
  sharpness: 0,
  noiseReduction: 0,
  colorNoiseReduction: 0,
  grain: 0,
  grainSize: 0,
  glow: 0,
  lutStrength: 0,
  ...(Object.fromEntries(MIXER_KEYS.map((key) => [key, 0])) as Record<MixerKey, number>),
  ...(Object.fromEntries(GRADE_KEYS.map((key) => [key, 0])) as Record<GradeKey, number>),
  curves: DEFAULT_CURVES,
  lut: null,
};

export const DEFAULT_MASK_ADJUSTMENTS = Object.fromEntries(MASK_KEYS.map((key) => [key, 0])) as MaskAdjustments;

export const ADJUSTMENT_KEYS = Object.keys(DEFAULT_ADJUSTMENTS).filter(
  (key): key is AdjustmentKey => key !== 'curves' && key !== 'lut',
);

export const FULL_CROP: Crop = {
  turns: 0,
  angle: 0,
  centerX: 0.5,
  centerY: 0.5,
  width: 1,
  height: 1,
  vertical: 0,
  horizontal: 0,
  isFlipped: false,
};

/** Also what photos saved before these existed keep, so they look the way they were left. */
export const PLAIN_CAMERA: CameraSettings = { hasCameraColors: false, hasLensFix: false };
export const RAW_CAMERA: CameraSettings = { hasCameraColors: true, hasLensFix: true };

export const DEFAULT_EDITS: Edits = {
  adjustments: DEFAULT_ADJUSTMENTS,
  camera: PLAIN_CAMERA,
  crop: FULL_CROP,
  masks: [],
  spots: [],
};

export const percentSlider = (key: AdjustmentKey, label: string, track?: string): SliderConfig => ({
  key,
  label,
  min: -100,
  max: 100,
  step: 1,
  track,
});

/** Needs the pixels around each pixel, unlike everything else, so it is worked out in its own step. */
export const DETAIL_KEYS = ['sharpness', 'noiseReduction', 'colorNoiseReduction'] as const;

/** Compare each pixel with the area around it, which is measured once for the whole photo. */
export const EFFECT_KEYS = ['clarity', 'texture', 'dehaze'] as const;

/** Added on top of the finished photo. */
export const GRAIN_KEYS = ['grain', 'grainSize'] as const;

export type DetailKey = (typeof DETAIL_KEYS)[number];
export type EffectKey = (typeof EFFECT_KEYS)[number];
export type GrainKey = (typeof GRAIN_KEYS)[number];
export type AdjustmentTool = 'Light' | 'Color' | 'Detail';

/** Everything each tool changes, for resetting one without the others. */
export const TOOL_KEYS: Record<AdjustmentTool, (keyof Adjustments)[]> = {
  Light: ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'curves'],
  Color: ['temperature', 'tint', 'vibrance', 'saturation', ...MIXER_KEYS, ...GRADE_KEYS],
  Detail: [...EFFECT_KEYS, 'vignette', 'glow', ...DETAIL_KEYS, ...GRAIN_KEYS],
};

/** Some change nothing until another one is above 0. */
export const isWithoutEffect = (key: string, adjustments: Partial<Record<AdjustmentKey, number>>): boolean =>
  key === 'grainSize' && !adjustments.grain;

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
      percentSlider('temperature', 'Temperature', 'linear-gradient(90deg, #4b83c0, #8a9086, #d9a93f)'),
      percentSlider('tint', 'Tint', 'linear-gradient(90deg, #5f9a5c, #8a9086, #bf5f95)'),
      percentSlider('vibrance', 'Vibrance'),
      percentSlider('saturation', 'Saturation'),
    ],
  },
  {
    title: 'Detail',
    sliders: [
      percentSlider('clarity', 'Clarity'),
      percentSlider('texture', 'Texture'),
      percentSlider('dehaze', 'Dehaze'),
      percentSlider('vignette', 'Vignette', 'linear-gradient(90deg, #1c201b, #8a9086, #eceee6)'),
      { ...percentSlider('glow', 'Glow'), min: 0 },
      { ...percentSlider('sharpness', 'Sharpen'), min: 0 },
      { ...percentSlider('noiseReduction', 'Reduce noise'), min: 0 },
      { ...percentSlider('colorNoiseReduction', 'Reduce color noise'), min: 0 },
      { ...percentSlider('grain', 'Grain'), min: 0 },
      { ...percentSlider('grainSize', 'Grain size'), min: 0 },
    ],
  },
];
