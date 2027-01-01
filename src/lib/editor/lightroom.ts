import { clamp, some, uniq } from 'lodash-es';
import { MIN_GAP } from './curve';
import { pickHue } from './pickColor';
import { DEFAULT_ADJUSTMENTS, DEFAULT_CURVES, type Adjustments, type AdjustmentKey, type CurvePoint } from './types';

/** What a Lightroom preset says, in this editor's own sliders. */
export interface LightroomPreset {
  name: string | null;
  adjustments: Adjustments;
  /** Parts of the preset this editor has nothing for, in words. */
  leftOut: string[];
}

const SETTINGS = 'http://ns.adobe.com/camera-raw-settings/1.0/';
const LISTS = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#';

/** Both go as far in Lightroom as they do here, unless there is a number that says otherwise. */
const SLIDERS: [name: string, key: AdjustmentKey, scale?: number][] = [
  ['Exposure2012', 'exposure'],
  ['Contrast2012', 'contrast'],
  ['Highlights2012', 'highlights'],
  ['Shadows2012', 'shadows'],
  ['Whites2012', 'whites'],
  ['Blacks2012', 'blacks'],
  ['IncrementalTemperature', 'temperature'],
  ['IncrementalTint', 'tint'],
  ['Vibrance', 'vibrance'],
  ['Saturation', 'saturation'],
  ['Clarity2012', 'clarity'],
  ['Texture', 'texture'],
  ['Dehaze', 'dehaze'],
  ['PostCropVignetteAmount', 'vignette'],
  // Goes up to 150 there
  ['Sharpness', 'sharpness', 1 / 1.5],
  ['LuminanceSmoothing', 'noiseReduction'],
  ['ColorNoiseReduction', 'colorNoiseReduction'],
  ['GrainAmount', 'grain'],
  ['GrainSize', 'grainSize'],
  ...(['Red', 'Orange', 'Yellow', 'Green', 'Aqua', 'Blue', 'Purple', 'Magenta'] as const).flatMap((color): [string, AdjustmentKey][] => {
    const own = color.toLowerCase() as Lowercase<typeof color>;
    return [
      [`HueAdjustment${color}`, `${own}Hue`],
      [`SaturationAdjustment${color}`, `${own}Saturation`],
      [`LuminanceAdjustment${color}`, `${own}Brightness`],
    ];
  }),
];
const GRAYS = (['Red', 'Orange', 'Yellow', 'Green', 'Aqua', 'Blue', 'Purple', 'Magenta'] as const).map(
  (color) => [`GrayMixer${color}`, `${color.toLowerCase() as Lowercase<typeof color>}Brightness`] as const,
);
const TINTS = [
  ['SplitToningShadow', 'shadows'],
  ['ColorGradeMidtone', 'midtones'],
  ['SplitToningHighlight', 'highlights'],
] as const;
const CURVES = [
  ['ToneCurvePV2012', 'all'],
  ['ToneCurvePV2012Red', 'red'],
  ['ToneCurvePV2012Green', 'green'],
  ['ToneCurvePV2012Blue', 'blue'],
] as const;
/** Settings this editor has no slider for, and the number each one has when nobody touched it. */
const MISSING: [part: string, settings: Record<string, number>][] = [
  ['color wheel brightness', { ColorGradeShadowLum: 0, ColorGradeMidtoneLum: 0, ColorGradeHighlightLum: 0, ColorGradeGlobalLum: 0 }],
  ['camera calibration', { ShadowTint: 0, RedHue: 0, RedSaturation: 0, GreenHue: 0, GreenSaturation: 0, BlueHue: 0, BlueSaturation: 0 }],
  ['lens corrections', { LensProfileEnable: 0, LensManualDistortionAmount: 0, VignetteAmount: 0, DefringePurpleAmount: 0, DefringeGreenAmount: 0 }],
];
/** These only change something while the slider they belong to is on. */
const DETAILS: [part: string, keys: AdjustmentKey[], settings: Record<string, number>][] = [
  ['color wheel balance', ['shadowsTintStrength', 'midtonesTintStrength', 'highlightsTintStrength'], { SplitToningBalance: 0, ColorGradeBlending: 50 }],
  ['vignette size and shape', ['vignette'], { PostCropVignetteMidpoint: 50, PostCropVignetteFeather: 50, PostCropVignetteRoundness: 0 }],
  ['sharpening details', ['sharpness'], { SharpenRadius: 1, SharpenDetail: 25, SharpenEdgeMasking: 0 }],
  ['grain roughness', ['grain'], { GrainFrequency: 50 }],
];
const PARTS = ['MaskGroupBasedCorrections', 'GradientBasedCorrections', 'CircularGradientBasedCorrections', 'PaintBasedCorrections'];
/** How Lightroom shows every photo unless someone chooses another profile. */
const USUAL_PROFILES = /^(Adobe (Standard|Color|Monochrome)|Embedded|Color|)$/;

/** The line has to start at the left end and stop at the right one, with some room between its points. */
const toCurve = (items: string[]): CurvePoint[] | null => {
  const points = items
    .map((item) => item.split(',').map((part) => Number(part) / 255))
    .filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y))
    .map(([x, y]) => ({ x: clamp(x, 0, 1), y: clamp(y, 0, 1) }))
    .sort((a, b) => a.x - b.x);
  if (points.length < 2) {
    return null;
  }
  const [first, last] = [points[0], points[points.length - 1]];
  const inside = points.filter(({ x }) => x >= MIN_GAP && x <= 1 - MIN_GAP).filter(({ x }, index, all) => index === 0 || x - all[index - 1].x >= MIN_GAP);
  return [{ x: 0, y: first.y }, ...inside, { x: 1, y: last.y }];
};

/** Reads an .xmp file, or gives null when it has no Lightroom settings. */
export const readLightroom = (text: string): LightroomPreset | null => {
  const page = new DOMParser().parseFromString(text, 'application/xml');
  if (page.querySelector('parsererror')) {
    return null;
  }
  const descriptions = [...page.getElementsByTagNameNS(LISTS, 'Description')];
  /** Lightroom writes settings either as attributes or as elements, and a profile inside has the same names. */
  const main = descriptions.find((item) => !item.parentElement?.closest('*|Description'));
  if (!main) {
    return null;
  }
  const tops = descriptions.filter((item) => item.parentElement === main.parentElement);
  const findElement = (name: string): Element | undefined =>
    tops.flatMap((item) => [...item.children]).find((item) => item.namespaceURI === SETTINGS && item.localName === name);
  const read = (name: string): string | null =>
    tops.map((item) => item.getAttributeNS(SETTINGS, name)).find((value) => value !== null) ??
    (findElement(name)?.childElementCount === 0 ? (findElement(name)?.textContent ?? null) : null);
  const readNumber = (name: string): number | null => {
    const text = read(name);
    const value = text === null || text.trim() === '' ? NaN : Number(text);
    return Number.isFinite(value) ? value : null;
  };
  const readList = (name: string): string[] => [...(findElement(name)?.getElementsByTagNameNS(LISTS, 'li') ?? [])].map((item) => item.textContent?.trim() ?? '');

  const adjustments: Adjustments = { ...DEFAULT_ADJUSTMENTS, curves: { ...DEFAULT_CURVES } };
  let found = 0;
  SLIDERS.forEach(([name, key, scale = 1]) => {
    const value = readNumber(name);
    if (value !== null) {
      const [low, high] = key === 'exposure' ? [-5, 5] : [-100, 100];
      adjustments[key] = clamp(key === 'exposure' ? value : Math.round(value * scale), low, high);
      found += 1;
    }
  });
  CURVES.forEach(([name, channel]) => {
    const curve = toCurve(readList(name));
    if (curve) {
      adjustments.curves[channel] = curve;
      found += 1;
    }
  });
  TINTS.forEach(([name, zone]) => {
    const [hue, strength] = [readNumber(`${name}Hue`), readNumber(`${name}Saturation`) ?? readNumber(`${name}Sat`)];
    if (hue !== null && strength) {
      adjustments[`${zone}TintHue`] = pickHue(hue);
      adjustments[`${zone}TintStrength`] = clamp(Math.round(strength), 0, 100);
      found += 1;
    }
  });
  if (read('ConvertToGrayscale')?.toLowerCase() === 'true') {
    adjustments.saturation = -100;
    GRAYS.forEach(([name, key]) => {
      adjustments[key] = clamp(readNumber(name) ?? adjustments[key], -100, 100);
    });
    found += 1;
  }
  const isOld = ['Exposure', 'Brightness', 'Shadows'].some((name) => readNumber(name)) && readNumber('Exposure2012') === null;
  if (found === 0 && !isOld) {
    return null;
  }

  const look = findElement('Look')?.getElementsByTagNameNS(LISTS, 'Description')[0]?.getAttributeNS(SETTINGS, 'Name');
  const hasProfile = [read('CameraProfile'), look].some((name) => name && !USUAL_PROFILES.test(name));
  const hasOwnWhite = read('WhiteBalance') !== 'As Shot' && readNumber('Temperature') !== null && readNumber('IncrementalTemperature') === null;
  const hasZones = ['ParametricShadows', 'ParametricDarks', 'ParametricLights', 'ParametricHighlights'].some((name) => readNumber(name));
  const isChanged = (settings: Record<string, number>): boolean => some(settings, (usual, name) => (readNumber(name) ?? usual) !== usual);
  const leftOut = uniq([
    ...(hasProfile ? ["Adobe's own base colors"] : []),
    ...(hasOwnWhite ? ['white balance'] : []),
    ...(hasZones ? ['tone curve sliders'] : []),
    ...(readNumber('ColorGradeGlobalSat') ? ['color grading for all tones'] : []),
    ...MISSING.filter(([, settings]) => isChanged(settings)).map(([part]) => part),
    ...DETAILS.filter(([, keys, settings]) => keys.some((key) => adjustments[key] !== 0) && isChanged(settings)).map(([part]) => part),
    ...(PARTS.some((name) => (findElement(name)?.childElementCount ?? 0) > 0) ? ['edits on one part of the photo'] : []),
    ...(isOld ? ['sliders from before 2012'] : []),
  ]);
  return { name: readList('Name').find(Boolean) ?? null, adjustments, leftOut };
};
