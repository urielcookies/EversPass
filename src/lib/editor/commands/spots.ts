import { findSources } from '../spots';
import type { Spot } from '../types';
import { CommandError } from './check';
import { toRadius, toTaken } from './places';
import { defineCommand, PLACE, type Command } from './types';

const MAX_SPOTS = 100;

const removeSpot = defineCommand({
  name: 'remove_spot',
  description:
    'Removes something small, such as a pimple, dust or a wire, by copying a clean part of the photo over it. It does not invent anything, so it is not for large things or people.',
  parameters: {
    type: 'object',
    properties: {
      points: { type: 'array', items: PLACE, minItems: 1, maxItems: 40, description: 'One point for a spot, more to follow a line such as a wire' },
      size: { type: 'number', minimum: 0.004, maximum: 0.4, description: 'How wide it is, a little wider than the thing itself. 1 is as long as the longer side of the photo. Example for a pimple: 0.015' },
      copyFrom: { ...PLACE, description: 'The middle of a clean part that looks like the surroundings. Leave it out to have the best one found' },
    },
    required: ['points', 'size'],
  },
  run: ({ points, size, copyFrom }, context) => {
    const { edits, image } = context;
    if (edits.spots.length >= MAX_SPOTS) {
      throw new CommandError(`A photo can have ${MAX_SPOTS} removed spots. Use restore_spot first.`);
    }
    const spot = { points: points.map((point) => toTaken(context, point)), size: toRadius(context, size) };
    const findOffset = (): Spot['offset'] | undefined => {
      if (!copyFrom) {
        return findSources(image, spot, edits.spots)[0];
      }
      const clean = toTaken(context, copyFrom);
      const offset = { x: clean.x - spot.points[0].x, y: clean.y - spot.points[0].y };
      const isInside = spot.points.every(({ x, y }) => x + offset.x >= 0 && x + offset.x <= 1 && y + offset.y >= 0 && y + offset.y <= 1);
      const { width, height } = context.size;
      const distance = Math.hypot(offset.x * width, offset.y * height) / Math.max(width, height);
      if (!isInside || distance < spot.size) {
        throw new CommandError(`"copyFrom" is ${isInside ? 'too close to the spot, so it would copy the spot itself' : 'too close to the edge of the photo'}. Pick another place, or leave it out.`);
      }
      return offset;
    };
    const offset = findOffset();
    if (!offset) {
      throw new CommandError('This is too large to remove, there is no clean part of that size. Use a smaller size.');
    }
    const makeId = (): string => {
      const id = `spot-${Math.random().toString(36).slice(2, 6)}`;
      return edits.spots.some((other) => other.id === id) ? makeId() : id;
    };
    const id = makeId();
    return { edits: { ...edits, spots: [...edits.spots, { id, ...spot, offset }] }, data: { spot: id } };
  },
});

const restoreSpot = defineCommand({
  name: 'restore_spot',
  description: 'Brings back something that was removed with remove_spot.',
  parameters: { type: 'object', properties: { spot: { type: 'string', description: 'The id of the spot, as given by get_settings or remove_spot' } }, required: ['spot'] },
  run: ({ spot: id }, { edits }) => {
    if (!edits.spots.some((spot) => spot.id === id)) {
      const ids = edits.spots.map((spot) => spot.id).join(', ');
      throw new CommandError(`There is no spot "${id}". ${ids ? `The spots are: ${ids}.` : 'Nothing was removed from this photo.'}`);
    }
    return { edits: { ...edits, spots: edits.spots.filter((spot) => spot.id !== id) } };
  },
});

export const SPOT_COMMANDS: Command[] = [removeSpot, restoreSpot];
