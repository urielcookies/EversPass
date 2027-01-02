import { compact } from 'lodash-es';
import { findObjectAt, isInRings, NoModelError } from '../findObject';
import type { BrushMask } from '../types';
import { CommandError } from './check';
import { drawMask, findMask, makeMask, MASK_ID, measureCover, putMask, toPercent } from './masks';
import { toTaken } from './places';
import { defineCommand, PLACE, type Command } from './types';

const ALMOST_NOTHING = 0.002;
const ALMOST_EVERYTHING = 0.85;
/** The first time the model has to be downloaded. */
const MAX_WAIT = 180_000;

const selectObject = defineCommand({
  name: 'select_object',
  description:
    'Selects one thing or person by its shape, from points on it. Then use change_mask to set its sliders. Look at the picture you get back: the red area must be the whole thing and nothing else. If not, call it again with the mask id and ALL points, the old ones too: add points in "on" for missing parts, and in "off" for parts that do not belong.',
  parameters: {
    type: 'object',
    properties: {
      on: { type: 'array', items: PLACE, minItems: 1, maxItems: 12, description: 'Points on the thing, well inside it. Start with one in its middle' },
      off: { type: 'array', items: PLACE, minItems: 0, maxItems: 12, description: 'Points on what does not belong to it' },
      mask: { ...MASK_ID, description: 'The id of an object mask to select again. Its sliders stay, its old area is replaced. Leave it out for a new mask' },
    },
    required: ['on'],
  },
  run: async ({ on, off = [], mask: id }, context) => {
    const mask = id === undefined ? makeMask(context, 'object') : findMask(context.edits, id);
    if (mask.kind !== 'object') {
      throw new CommandError(`The mask "${mask.id}" is not an object mask. Leave out "mask" to make a new one.`);
    }
    const toPlaces = (points: typeof on) => points.map((point) => toTaken(context, point));
    const [onPlaces, offPlaces] = [toPlaces(on), toPlaces(off)];
    const rings = await findObjectAt(context.image, onPlaces, offPlaces, AbortSignal.timeout(MAX_WAIT)).catch((error: unknown) => {
      if (error instanceof NoModelError) {
        throw new CommandError('Selecting objects does not work on this device or without a connection. Use add_mask with a circle, or paint_mask.');
      }
      throw new CommandError('Selecting took too long. Try again, or use add_mask with a circle, or paint_mask.');
    });
    if (rings.length === 0) {
      throw new CommandError('Nothing was found at these points. Put a point in the middle of the thing, or use paint_mask.');
    }
    const found: BrushMask = { ...mask, strokes: [{ points: [], size: 0, softness: 0, isErasing: false, rings }] };
    const edits = putMask(context, found);
    const cover = measureCover(found, context);
    const name = (list: string, indexes: number[]): string => indexes.map((index) => `${list}[${index}]`).join(', ');
    const missed = [...onPlaces.keys()].filter((index) => !isInRings(rings, onPlaces[index]));
    const extra = [...offPlaces.keys()].filter((index) => isInRings(rings, offPlaces[index]));
    const warning = compact([
      cover < ALMOST_NOTHING && 'Almost nothing got selected. Move the points or add more in "on".',
      cover > ALMOST_EVERYTHING && 'Nearly the whole photo got selected. Add points in "off" on what does not belong.',
      missed.length > 0 && `Not selected: ${name('on', missed)}. Add more points there, or paint that part with paint_mask.`,
      extra.length > 0 && `Still selected: ${name('off', extra)}. Add more points there, or erase that part with paint_mask.`,
    ]).join(' ');
    return {
      edits,
      data: { mask: mask.id, covers: `${toPercent(cover)} of the photo`, ...(warning && { warning }) },
      picture: await drawMask(context, edits, mask.id),
    };
  },
});

export const OBJECT_COMMANDS: Command[] = [selectObject];
