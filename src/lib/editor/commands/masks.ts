import { omit, pick } from 'lodash-es';
import { createBrushRaster, createMask, DEFAULT_SOFTNESS, FIRST_NEW_COLOR, isPainted, MAX_MASKS, toPhotoPoint } from '../masks';
import { pickMaskColor } from '../pickColor';
import { DEFAULT_MASK_ADJUSTMENTS, MASK_EXTRA_KEYS, MASK_KEYS, SLIDER_GROUPS, type BrushMask, type Edits, type Mask, type MaskExtraKey, type MaskKey } from '../types';
import { CommandError } from './check';
import { renderView } from './look';
import { toRadii, toRadius, toTaken } from './places';
import { defineCommand, PLACE, type Command, type CommandContext, type CommandResult, type Input, type NumberSchema, type ObjectSchema } from './types';

type MaskSlider = MaskKey | MaskExtraKey;

const HINTS: Partial<Record<MaskSlider, string>> = {
  exposure: 'Brighter or darker. 1 is twice as bright',
  temperature: 'Minus is cooler and bluer, plus is warmer and yellower',
  tint: 'Minus is greener, plus is pinker',
  sharpness: 'Makes edges crisper',
};

const isMaskSlider = (key: string): key is MaskSlider =>
  (MASK_KEYS as readonly string[]).includes(key) || ['clarity', 'texture', 'dehaze', 'sharpness'].includes(key);

const SLIDERS = {
  type: 'object',
  description: 'What changes in the area. It adds to the sliders of the whole photo. Example: {"exposure": 0.7, "saturation": 20}',
  properties: {
    ...(Object.fromEntries(
      SLIDER_GROUPS.flatMap(({ sliders }) => sliders)
        .filter(({ key }) => isMaskSlider(key))
        .map(({ key, min, max }) => [key, { type: 'number', minimum: min, maximum: max, description: HINTS[key as MaskSlider] }]),
    ) as Record<Exclude<MaskSlider, 'blur' | 'newHue' | 'newColor'>, NumberSchema>),
    blur: { type: 'number', minimum: 0, maximum: 100, description: 'Puts the area out of focus' },
    newHue: {
      type: 'number',
      minimum: 0,
      maximum: 360,
      description: 'Gives the object a new color: 30 red, 60 orange, 110 yellow, 140 green, 195 teal, 262 blue, 305 purple, 350 pink. Only for brush and object masks',
    },
    newColor: { type: 'number', minimum: 0, maximum: 100, description: 'How strong the new color is. 0 is off' },
  },
  required: [],
} as const satisfies ObjectSchema;

/** Ids of new masks aren't known yet when a whole list is written at once. */
const NEWEST = 'last';

export const MASK_ID = { type: 'string', description: 'Id of a mask, or "last" for the newest one' } as const;

const changeSliders = <Kind extends Mask>(mask: Kind, sliders: Input<typeof SLIDERS>): Kind => {
  const hasNewColor = sliders.newHue !== undefined || sliders.newColor !== undefined;
  if (hasNewColor && !isPainted(mask)) {
    throw new CommandError('newHue and newColor only work on brush and object masks. Use select_object or paint_mask for the thing that gets the new color.');
  }
  // Like in the editor, a picked color shows right away
  const isFirstColor = sliders.newHue !== undefined && sliders.newColor === undefined && !mask.newColor;
  return {
    ...mask,
    ...omit(sliders, MASK_KEYS),
    ...(isFirstColor && { newColor: FIRST_NEW_COLOR }),
    adjustments: { ...mask.adjustments, ...pick(sliders, MASK_KEYS) },
  };
};

const createId = (masks: Mask[]): string => {
  const id = `mask-${Math.random().toString(36).slice(2, 6)}`;
  return masks.some((mask) => mask.id === id) ? createId(masks) : id;
};

const KIND_NAMES = { radial: 'circle', linear: 'gradient', color: 'color', brightness: 'brightness' } as const;

const nameKind = (mask: Mask): string => (isPainted(mask) ? mask.kind : KIND_NAMES[mask.kind]);

export const findMask = ({ masks }: Edits, id: string): Mask => {
  const mask = id === NEWEST ? masks.at(-1) : masks.find((item) => item.id === id);
  if (!mask) {
    const ids = masks.map((item) => `${item.id} (${nameKind(item)})`).join(', ');
    throw new CommandError(`There is no mask "${id}". ${ids ? `The masks are: ${ids}.` : 'This photo has no masks yet.'}`);
  }
  return mask;
};

/** Adds a new mask, or puts a changed one in its place. */
export const putMask = ({ edits }: CommandContext, mask: Mask): Edits => {
  const isKnown = edits.masks.some(({ id }) => id === mask.id);
  return { ...edits, masks: isKnown ? edits.masks.map((item) => (item.id === mask.id ? mask : item)) : [...edits.masks, mask] };
};

export const makeMask = <Kind extends Mask['kind']>({ edits, size }: CommandContext, kind: Kind): Extract<Mask, { kind: unknown }> => {
  if (edits.masks.length >= MAX_MASKS) {
    throw new CommandError(`A photo can have ${MAX_MASKS} masks, and this one has them all. Use delete_mask first, or change one that is there.`);
  }
  return createMask(kind, createId(edits.masks), edits.crop, size);
};

const COVER_STEPS = 80;

/** How much of the photo as it looks now lies in an area that was painted or found, from 0 to 1. */
export const measureCover = (mask: BrushMask, { edits, size }: CommandContext): number => {
  const raster = createBrushRaster(size);
  raster.update(mask.strokes, mask.edge);
  const { canvas } = raster;
  const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
  let sum = 0;
  for (let index = 0; index < COVER_STEPS ** 2; index += 1) {
    const { x, y } = toPhotoPoint(edits.crop, size, { x: ((index % COVER_STEPS) + 0.5) / COVER_STEPS, y: (Math.floor(index / COVER_STEPS) + 0.5) / COVER_STEPS });
    const column = Math.min(canvas.width - 1, Math.max(0, Math.floor(x * canvas.width)));
    const row = Math.min(canvas.height - 1, Math.max(0, Math.floor(y * canvas.height)));
    sum += data[(row * canvas.width + column) * 4] / 255;
  }
  return sum / COVER_STEPS ** 2;
};

export const toPercent = (share: number): string => (share > 0 && share < 0.01 ? 'less than 1%' : `${Math.round(share * 100)}%`);

/** The photo with the area of one mask in red. Without what the mask changes, because red can't be seen on a thing that was made red. */
export const drawMask = (context: CommandContext, edits: Edits, id: string): Promise<Blob> => {
  const masks = edits.masks.map((mask) => (mask.id === id ? { ...omit(mask, MASK_EXTRA_KEYS), adjustments: DEFAULT_MASK_ADJUSTMENTS } : mask)) as Mask[];
  return renderView({ ...context, edits: { ...edits, masks } }, { shownMaskId: id });
};

const SOFTNESS = { type: 'number', minimum: 0, maximum: 100, description: 'How softly the edge fades. 0 is a hard edge' } as const;

const FIELDS: Record<'circle' | 'gradient' | 'color' | 'brightness', readonly string[]> = {
  circle: ['center', 'width', 'height', 'softness'],
  gradient: ['from', 'to'],
  color: ['place', 'range', 'softness'],
  brightness: ['darkest', 'brightest', 'softness'],
};
const SHAPE_FIELDS = ['center', 'width', 'height', 'from', 'to', 'place', 'range', 'darkest', 'brightest', 'softness'] as const;

const SHAPES = {
  center: { ...PLACE, description: 'circle: its middle' },
  width: { type: 'number', minimum: 0.02, maximum: 3, description: 'circle: its width, 1 is as wide as the photo' },
  height: { type: 'number', minimum: 0.02, maximum: 3, description: 'circle: its height, 1 is as high as the photo' },
  from: { ...PLACE, description: 'gradient: full effect up to here. For a sky: {"x": 0.5, "y": 0.2}' },
  to: { ...PLACE, description: 'gradient: no effect from here on. For a sky: {"x": 0.5, "y": 0.5}' },
  place: { ...PLACE, description: 'color: a place that has the color to look for, anywhere on the photo' },
  range: { type: 'number', minimum: 0, maximum: 100, description: 'color: how different a color may be. 40 is usual' },
  darkest: { type: 'number', minimum: 0, maximum: 100, description: 'brightness: the darkest tone that counts. 0 is black' },
  brightest: { type: 'number', minimum: 0, maximum: 100, description: 'brightness: the brightest tone that counts. 100 is white' },
  softness: SOFTNESS,
} as const;

type ShapeInput = { [Key in keyof typeof SHAPES]?: Input<(typeof SHAPES)[Key]> };

/** Moves a circle, a gradient, or what a color or brightness mask looks for. */
const shapeMask = (mask: Exclude<Mask, BrushMask>, input: ShapeInput, context: CommandContext): Mask => {
  const kind = KIND_NAMES[mask.kind];
  const given = SHAPE_FIELDS.filter((name) => input[name] !== undefined);
  const wrong = given.filter((name) => !FIELDS[kind].includes(name));
  if (wrong.length > 0) {
    throw new CommandError(`"${wrong[0]}" does not belong to a ${kind} mask. Use only: ${FIELDS[kind].join(', ')}.`);
  }
  const softness = input.softness ?? ('softness' in mask ? mask.softness : DEFAULT_SOFTNESS);
  if (mask.kind === 'radial') {
    const { radiusX, radiusY } = toRadii(context, input.width ?? 1, input.height ?? 1);
    const isOnSide = context.edits.crop.turns % 2 === 1;
    const [hasX, hasY] = isOnSide ? [input.height, input.width] : [input.width, input.height];
    return {
      ...mask,
      softness,
      ...(input.center && { center: toTaken(context, input.center) }),
      ...(hasX !== undefined && { radiusX }),
      ...(hasY !== undefined && { radiusY }),
    };
  }
  if (mask.kind === 'linear') {
    return { ...mask, ...(input.from && { start: toTaken(context, input.from) }), ...(input.to && { end: toTaken(context, input.to) }) };
  }
  if (mask.kind === 'color') {
    return {
      ...mask,
      softness,
      range: input.range ?? mask.range,
      ...(input.place && { color: pickMaskColor(context.image, toTaken(context, input.place)) }),
    };
  }
  const { darkest = mask.darkest, brightest = mask.brightest } = input;
  if (darkest >= brightest) {
    throw new CommandError(`"darkest" must be lower than "brightest". Got ${darkest} and ${brightest}.`);
  }
  return { ...mask, softness, darkest, brightest };
};

const NEEDED: Record<keyof typeof FIELDS, readonly (keyof typeof SHAPES)[]> = {
  circle: ['center', 'width', 'height'],
  gradient: ['from', 'to'],
  color: ['place'],
  brightness: ['darkest', 'brightest'],
};
const KINDS = { circle: 'radial', gradient: 'linear', color: 'color', brightness: 'brightness' } as const;

const addMask = defineCommand({
  name: 'add_mask',
  description:
    'Makes an area for its own sliders: a circle, a gradient (good for a sky), everything in one color, or everything in a range of brightness. For a thing or a person use select_object. With "mask" it moves or reshapes that mask instead. Then use change_mask to set its sliders.',
  parameters: {
    type: 'object',
    properties: { kind: { type: 'string', enum: ['circle', 'gradient', 'color', 'brightness'], description: 'Which kind of area' }, ...SHAPES, mask: MASK_ID },
    required: ['kind'],
  },
  run: async ({ kind, mask: id, ...shape }, context) => {
    const old = id === undefined ? null : findMask(context.edits, id);
    if (old && old.kind !== KINDS[kind]) {
      throw new CommandError(`The mask "${old.id}" is a ${nameKind(old)} mask, not a ${kind} mask. Leave out "mask" to make a new one.`);
    }
    const missing = old ? [] : NEEDED[kind].filter((name) => shape[name] === undefined);
    if (missing.length > 0) {
      throw new CommandError(`A ${kind} mask needs ${NEEDED[kind].map((name) => `"${name}"`).join(', ')}. Missing: ${missing.join(', ')}.`);
    }
    const mask = shapeMask((old ?? makeMask(context, KINDS[kind])) as Exclude<Mask, BrushMask>, shape, context);
    const edits = putMask(context, mask);
    return { edits, data: { mask: mask.id }, picture: await drawMask(context, edits, mask.id) };
  },
});

const MAX_POINTS = 60;
const MAX_STROKES = 200;

const paintMask = defineCommand({
  name: 'paint_mask',
  description:
    'Paints an area by hand with a round brush. Without "mask" it starts a new mask. With the id of a brush or object mask it adds to that one, or takes away with "erase". Gives back the mask id and a picture with the area in red.',
  parameters: {
    type: 'object',
    properties: {
      mask: MASK_ID,
      points: { type: 'array', items: PLACE, minItems: 1, maxItems: MAX_POINTS, description: 'The line the brush follows. One point is a single dab' },
      size: { type: 'number', minimum: 0.01, maximum: 0.5, description: 'How wide the brush is, 1 is as long as the longer side of the photo. Example: 0.1' },
      softness: SOFTNESS,
      erase: { type: 'boolean', description: 'true takes the painted part out of the area' },
    },
    required: ['points', 'size'],
  },
  run: async ({ mask: id, points, size, softness = DEFAULT_SOFTNESS, erase = false }, context) => {
    if (erase && id === undefined) {
      throw new CommandError('"erase" needs "mask", the id of the mask to take something away from.');
    }
    const mask = id === undefined ? makeMask(context, 'brush') : findMask(context.edits, id);
    if (!isPainted(mask)) {
      throw new CommandError(`The mask "${mask.id}" is a ${nameKind(mask)} mask and can't be painted on. Leave out "mask" to start a new one.`);
    }
    if (mask.strokes.length >= MAX_STROKES) {
      throw new CommandError('This mask has too many strokes already. Start a new one without "mask".');
    }
    const stroke = { points: points.map((point) => toTaken(context, point)), size: toRadius(context, size), softness, isErasing: erase };
    const painted = { ...mask, strokes: [...mask.strokes, stroke] };
    const edits = putMask(context, painted);
    return {
      edits,
      data: { mask: mask.id, covers: `${toPercent(measureCover(painted, context))} of the photo` },
      picture: await drawMask(context, edits, mask.id),
    };
  },
});

const changeMask = defineCommand({
  name: 'change_mask',
  description: 'Sets the sliders of a mask, so its area looks different from the rest. What you leave out stays as it is.',
  parameters: {
    type: 'object',
    properties: { mask: MASK_ID, sliders: SLIDERS, softness: SOFTNESS, inverted: { type: 'boolean', description: 'true changes everything except the area' } },
    required: ['mask'],
  },
  run: ({ mask: id, sliders = {}, softness, inverted }, context): CommandResult => {
    const mask = findMask(context.edits, id);
    if (softness === undefined && inverted === undefined && Object.keys(sliders).length === 0) {
      throw new CommandError('Nothing to change. Example: {"mask": "last", "sliders": {"exposure": 0.5}}');
    }
    if (softness !== undefined && mask.kind === 'linear') {
      throw new CommandError('A gradient has no softness. Use add_mask with this mask id and move "from" and "to" further apart.');
    }
    // The edge of an object already follows its shape. Softer, a new color would glow around it
    const isIgnored = softness !== undefined && mask.kind === 'object';
    const edge = softness !== undefined && !isIgnored && (isPainted(mask) ? { edge: softness } : { softness });
    return {
      edits: putMask(context, { ...changeSliders(mask, sliders), ...edge, isInverted: inverted ?? mask.isInverted }),
      data: { mask: mask.id, ...(isIgnored && { note: 'The softness was left out, because the edge of an object already fits.' }) },
    };
  },
});

const showMask = defineCommand({
  name: 'show_mask',
  description: 'Gives you a picture of the photo with the area of one mask in red. Changes nothing.',
  parameters: { type: 'object', properties: { mask: MASK_ID }, required: ['mask'] },
  run: async ({ mask: id }, context) => {
    const mask = findMask(context.edits, id);
    return {
      data: isPainted(mask) ? { covers: `${toPercent(measureCover(mask, context))} of the photo${mask.isInverted ? ', inverted' : ''}` } : {},
      picture: await drawMask(context, context.edits, mask.id),
    };
  },
});

const deleteMask = defineCommand({
  name: 'delete_mask',
  description: 'Deletes a mask and everything it changed.',
  parameters: { type: 'object', properties: { mask: MASK_ID }, required: ['mask'] },
  run: ({ mask: id }, { edits }) => {
    const mask = findMask(edits, id);
    return { edits: { ...edits, masks: edits.masks.filter((item) => item !== mask) } };
  },
});

export const MASK_COMMANDS: Command[] = [addMask, paintMask, changeMask, showMask, deleteMask];
