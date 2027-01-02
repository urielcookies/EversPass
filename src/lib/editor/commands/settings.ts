import { isEmpty, isEqual, mapValues, omitBy, pick, sortBy } from 'lodash-es';
import { MAX_POINTS, MIN_GAP } from '../curve';
import { applyStrength, findStrength } from '../presets';
import {
  CURVE_CHANNELS,
  DEFAULT_ADJUSTMENTS,
  DEFAULT_CURVES,
  DEFAULT_EDITS,
  FULL_CROP,
  GRADE_ZONES,
  MIXER_COLORS,
  SLIDER_GROUPS,
  TOOL_KEYS,
  type AdjustmentKey,
  type Adjustments,
  type CurveChannel,
  type CurvePoint,
  type Edits,
  type Mask,
} from '../types';
import { CommandError } from './check';
import { describeFrame, toShownPlace, withCrop } from './frame';
import { defineCommand, type Command, type CommandContext, type NumberSchema } from './types';

const SLIDERS = new Map(SLIDER_GROUPS.flatMap(({ sliders }) => sliders).map((slider) => [slider.key, slider]));

/** The same range as the slider in the editor. */
const slider = (key: AdjustmentKey, description: string): NumberSchema => {
  const { min = -100, max = 100 } = SLIDERS.get(key) ?? {};
  return { type: 'number', minimum: min, maximum: max, description };
};

/** Sliders only stop at whole steps. */
const toStep = (key: AdjustmentKey, value: number): number => {
  const { step = 1 } = SLIDERS.get(key) ?? {};
  return Number((Math.round(value / step) * step).toFixed(2));
};

type Values = Partial<Record<AdjustmentKey, number>>;

const changeAdjustments = (edits: Edits, change: Partial<Adjustments>): Edits => ({
  ...edits,
  adjustments: { ...edits.adjustments, ...change },
});

/** Moves the sliders that were given, and tells where all of this command's sliders are now. */
const moveSliders = ({ edits }: CommandContext, values: Values, all: readonly AdjustmentKey[]) => {
  const given = omitBy(values, (value) => value === undefined) as Values;
  if (isEmpty(given)) {
    throw new CommandError(`Nothing to change. Give at least one of: ${all.join(', ')}. For example {"${all[0]}":20}.`);
  }
  const next = changeAdjustments(edits, mapValues(given, (value, key) => toStep(key as AdjustmentKey, value ?? 0)));
  return { edits: next, data: { now: pick(next.adjustments, all) } };
};

const LIGHT_SLIDERS = {
  exposure: slider('exposure', 'How bright the whole photo is, in camera stops. 0.5 is clearly brighter'),
  contrast: slider('contrast', 'Difference between dark and bright'),
  highlights: slider('highlights', 'Bright parts. Below 0 brings back detail in a bright sky'),
  shadows: slider('shadows', 'Dark parts. Above 0 shows more in the shade'),
  whites: slider('whites', 'The very brightest parts'),
  blacks: slider('blacks', 'The very darkest parts'),
};

const COLOR_SLIDERS = {
  temperature: slider('temperature', 'Above 0 is warmer and more yellow, below 0 is cooler and more blue'),
  tint: slider('tint', 'Above 0 is more pink, below 0 is more green'),
  vibrance: slider('vibrance', 'Strengthens weak colors first. Safer for skin than saturation'),
  saturation: slider('saturation', 'Strength of all colors. -100 is black and white'),
};

const DETAIL_SLIDERS = {
  clarity: slider('clarity', 'Depth and punch in larger shapes. Below 0 is softer'),
  texture: slider('texture', 'Fine detail like skin and fabric. Below 0 is softer'),
  dehaze: slider('dehaze', 'Above 0 removes haze and fog, below 0 adds it'),
  vignette: slider('vignette', 'Below 0 makes the corners darker, above 0 brighter'),
  glow: slider('glow', 'Soft light around bright parts'),
  sharpness: slider('sharpness', 'Crisper edges'),
  noiseReduction: slider('noiseReduction', 'Removes grainy noise, and a little detail'),
  colorNoiseReduction: slider('colorNoiseReduction', 'Removes colored specks in dark photos'),
  grain: slider('grain', 'Adds film grain'),
  grainSize: slider('grainSize', 'How coarse the grain is. Needs grain above 0'),
};

const keysOf = <Key extends string>(sliders: Record<Key, NumberSchema>): Key[] => Object.keys(sliders) as Key[];

const setLight = defineCommand({
  name: 'set_light',
  description: 'Sets brightness and contrast. Values replace the old ones. What you leave out stays. For example {"exposure":0.3,"highlights":-30}.',
  parameters: { type: 'object', properties: LIGHT_SLIDERS, required: [] },
  run: (input, context) => moveSliders(context, input, keysOf(LIGHT_SLIDERS)),
});

const setColor = defineCommand({
  name: 'set_color',
  description: 'Sets the color of the whole photo. Values replace the old ones. What you leave out stays. For example {"temperature":15}.',
  parameters: { type: 'object', properties: COLOR_SLIDERS, required: [] },
  run: (input, context) => moveSliders(context, input, keysOf(COLOR_SLIDERS)),
});

const setDetail = defineCommand({
  name: 'set_detail',
  description: 'Sets sharpness, haze, noise, grain, glow and dark corners. Values replace the old ones. What you leave out stays. For example {"clarity":20}.',
  parameters: { type: 'object', properties: DETAIL_SLIDERS, required: [] },
  run: (input, context) => moveSliders(context, input, keysOf(DETAIL_SLIDERS)),
});

const toPercents = (points: CurvePoint[]) =>
  points.map(({ x, y }) => ({ from: Math.round(x * 100), to: Math.round(y * 100) }));

const setCurve = defineCommand({
  name: 'set_curve',
  description:
    'Sets how bright each tone becomes. Replaces the old curve of that channel. Soft faded blacks: {"channel":"all","points":[{"from":0,"to":8},{"from":100,"to":100}]}. Straight again: {"channel":"all","points":[{"from":0,"to":0},{"from":100,"to":100}]}.',
  parameters: {
    type: 'object',
    properties: {
      channel: { type: 'string', enum: CURVE_CHANNELS, description: '"all" is brightness. The others change one color' },
      points: {
        type: 'array',
        minItems: 2,
        maxItems: MAX_POINTS,
        description: 'The first point needs "from" 0 and the last "from" 100',
        items: {
          type: 'object',
          properties: {
            from: { type: 'number', minimum: 0, maximum: 100, description: 'How bright a tone is. 0 is black, 100 is white' },
            to: { type: 'number', minimum: 0, maximum: 100, description: 'How bright it becomes' },
          },
          required: ['from', 'to'],
        },
      },
    },
    required: ['channel', 'points'],
  },
  run: ({ channel, points }, { edits }) => {
    const sorted = sortBy(points, 'from').map(({ from, to }) => ({ x: from / 100, y: to / 100 }));
    if (sorted[0].x !== 0 || sorted[sorted.length - 1].x !== 1) {
      throw new CommandError('The curve needs a point with "from" 0 and one with "from" 100. Add them, for example {"from":0,"to":0} and {"from":100,"to":100}.');
    }
    if (sorted.some(({ x }, index) => index > 0 && x - sorted[index - 1].x < MIN_GAP)) {
      throw new CommandError(`Two points are too close. Their "from" values must be at least ${MIN_GAP * 100} apart.`);
    }
    return {
      edits: changeAdjustments(edits, { curves: { ...edits.adjustments.curves, [channel]: sorted } }),
      data: { now: { channel, points: toPercents(sorted) } },
    };
  },
});

const setColorMixer = defineCommand({
  name: 'set_color_mixer',
  description:
    'Changes one color everywhere in the photo. Values replace the old ones. What you leave out stays. A deeper blue sky: {"color":"blue","saturation":20,"brightness":-15}. Skin is orange.',
  parameters: {
    type: 'object',
    properties: {
      color: { type: 'string', enum: MIXER_COLORS },
      hue: { type: 'number', minimum: -100, maximum: 100, description: 'Moves it toward the color before (below 0) or after it (above 0) in the list' },
      saturation: { type: 'number', minimum: -100, maximum: 100, description: 'How strong the color is' },
      brightness: { type: 'number', minimum: -100, maximum: 100, description: 'How bright the color is' },
    },
    required: ['color'],
  },
  run: ({ color, hue, saturation, brightness }, { edits }) => {
    const given = omitBy(
      { [`${color}Hue`]: hue, [`${color}Saturation`]: saturation, [`${color}Brightness`]: brightness },
      (value) => value === undefined,
    ) as Values;
    if (isEmpty(given)) {
      throw new CommandError('Nothing to change. Give at least one of: hue, saturation, brightness. For example {"color":"blue","saturation":20}.');
    }
    const next = changeAdjustments(edits, mapValues(given, (value) => Math.round(value ?? 0)));
    return { edits: next, data: { now: { color, ...describeMixerColor(next.adjustments, color) } } };
  },
});

const describeMixerColor = (adjustments: Adjustments, color: (typeof MIXER_COLORS)[number]) => ({
  hue: adjustments[`${color}Hue`],
  saturation: adjustments[`${color}Saturation`],
  brightness: adjustments[`${color}Brightness`],
});

const describeGradeZone = (adjustments: Adjustments, zone: (typeof GRADE_ZONES)[number]) => ({
  hue: adjustments[`${zone}TintHue`],
  strength: adjustments[`${zone}TintStrength`],
});

const setColorGrade = defineCommand({
  name: 'set_color_grade',
  description:
    'Tints the dark, middle or bright parts of the photo. Teal shadows: {"part":"shadows","hue":195,"strength":20}. Strength 0 removes the tint.',
  parameters: {
    type: 'object',
    properties: {
      part: { type: 'string', enum: GRADE_ZONES },
      hue: {
        type: 'number',
        minimum: 0,
        maximum: 360,
        description: 'red 29, orange 60, yellow 105, green 142, teal 195, blue 253, purple 300, pink 345',
      },
      strength: { type: 'number', minimum: 0, maximum: 100, description: 'Around 10 to 25 looks natural' },
    },
    required: ['part', 'hue', 'strength'],
  },
  run: ({ part, hue, strength }, { edits }) => {
    const next = changeAdjustments(edits, {
      [`${part}TintHue`]: Math.round(hue) % 360,
      [`${part}TintStrength`]: Math.round(strength),
    });
    return { edits: next, data: { now: { part, ...describeGradeZone(next.adjustments, part) } } };
  },
});

const applyPreset = defineCommand({
  name: 'apply_preset',
  description:
    'Gives the photo a finished look. Replaces all light, color and detail settings, so use it first and fine-tune after. get_settings lists the names. For example {"name":"Vivid","strength":60}.',
  parameters: {
    type: 'object',
    properties: {
      name: { type: 'string', description: 'The name of the preset' },
      strength: { type: 'number', minimum: 1, maximum: 100, description: '100 when you leave it out' },
    },
    required: ['name'],
  },
  run: ({ name, strength = 100 }, { edits, presets }) => {
    const wanted = name.trim().toLowerCase();
    const preset = presets.find((item) => item.name.toLowerCase() === wanted);
    if (!preset) {
      throw new CommandError(`There is no preset "${name}". Use one of: ${presets.map((item) => item.name).join(', ')}.`);
    }
    const share = Math.round(strength);
    return {
      edits: { ...edits, adjustments: applyStrength(preset.adjustments, share) },
      data: { now: { preset: preset.name, strength: share } },
    };
  },
});

const RESETS = {
  everything: (edits: Edits): Edits => ({ ...DEFAULT_EDITS, camera: edits.camera }),
  light: (edits: Edits): Edits => changeAdjustments(edits, pick(DEFAULT_ADJUSTMENTS, TOOL_KEYS.Light)),
  color: (edits: Edits): Edits => changeAdjustments(edits, pick(DEFAULT_ADJUSTMENTS, TOOL_KEYS.Color)),
  detail: (edits: Edits): Edits => changeAdjustments(edits, pick(DEFAULT_ADJUSTMENTS, TOOL_KEYS.Detail)),
  crop: (edits: Edits): Edits => withCrop(edits, FULL_CROP),
  masks: (edits: Edits): Edits => ({ ...edits, masks: [] }),
  spots: (edits: Edits): Edits => ({ ...edits, spots: [] }),
};

const reset = defineCommand({
  name: 'reset',
  description: 'Puts settings back to how the photo came in. For example {"what":"color"}.',
  parameters: {
    type: 'object',
    properties: {
      what: {
        type: 'string',
        enum: ['everything', 'light', 'color', 'detail', 'crop', 'masks', 'spots'],
        description: '"crop" also takes back turning and straightening',
      },
    },
    required: ['what'],
  },
  run: ({ what }, { edits }) => ({ edits: RESETS[what](edits) }),
});

/** Only what was changed, so the answer stays short. */
const pickChanged = (adjustments: Adjustments, keys: readonly AdjustmentKey[]): Values =>
  omitBy(pick(adjustments, keys), (value) => value === 0);

const isZero = (values: object): boolean => Object.values(values).every((value) => value === 0);

const describeCurves = (adjustments: Adjustments) =>
  Object.fromEntries(
    CURVE_CHANNELS.filter((channel: CurveChannel) =>
      adjustments.curves[channel].some(({ x, y }) => x !== y),
    ).map((channel) => [channel, toPercents(adjustments.curves[channel])]),
  );

const MASK_PLACE_KEYS = new Set(['id', 'kind', 'isInverted', 'adjustments', 'strokes', 'start', 'end', 'center', 'color']);

const describeMask = (mask: Mask, { edits: { crop }, size }: CommandContext) => {
  const toShown = (place: { x: number; y: number }) =>
    mapValues(toShownPlace(place, crop, size), (value) => Number(value.toFixed(3)));
  return {
    id: mask.id,
    kind: mask.kind,
    ...(mask.isInverted && { isInverted: true }),
    ...(mask.kind === 'radial' && { center: toShown(mask.center) }),
    ...(mask.kind === 'linear' && { start: toShown(mask.start), end: toShown(mask.end) }),
    settings: {
      ...omitBy(mask.adjustments, (value) => value === 0),
      ...omitBy(mask, (value, key) => MASK_PLACE_KEYS.has(key) || value === undefined || value === 0),
    },
  };
};

const getSettings = defineCommand({
  name: 'get_settings',
  description: 'Everything that was changed on this photo so far, and the names of all presets. What is not listed is at 0.',
  parameters: { type: 'object', properties: {}, required: [] },
  run: (_, context) => {
    const { edits, size, presets } = context;
    const { adjustments, crop, masks, spots } = edits;
    const active = presets
      // "Original" is no look, it only takes everything away
      .filter(({ adjustments: look }) => !isEqual(look, DEFAULT_ADJUSTMENTS))
      .map(({ name, adjustments: look }) => ({ name, strength: findStrength(look, adjustments) }))
      .find(({ strength }) => strength !== null);
    return {
      data: {
        light: pickChanged(adjustments, keysOf(LIGHT_SLIDERS)),
        color: pickChanged(adjustments, keysOf(COLOR_SLIDERS)),
        detail: pickChanged(adjustments, keysOf(DETAIL_SLIDERS)),
        curves: describeCurves(adjustments),
        colorMixer: omitBy(
          Object.fromEntries(MIXER_COLORS.map((color) => [color, describeMixerColor(adjustments, color)])),
          isZero,
        ),
        colorGrade: Object.fromEntries(
          GRADE_ZONES.map((zone) => [zone, describeGradeZone(adjustments, zone)] as const).filter(([, { strength }]) => strength > 0),
        ),
        ...(active && { preset: active }),
        ...(!active && adjustments.lut && { lut: { strength: adjustments.lutStrength } }),
        crop: describeFrame(crop, size),
        masks: masks.map((mask) => describeMask(mask, context)),
        spots: spots.map(({ id, points }) => ({
          id,
          ...mapValues(toShownPlace(points[0], crop, size), (value) => Number(value.toFixed(3))),
        })),
        presets: presets.map(({ name }) => name),
      },
    };
  },
});

export const SETTINGS_COMMANDS: Command[] = [
  getSettings,
  setLight,
  setColor,
  setCurve,
  setColorMixer,
  setColorGrade,
  setDetail,
  applyPreset,
  reset,
];
