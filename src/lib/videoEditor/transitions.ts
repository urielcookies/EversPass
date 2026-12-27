import { clamp } from 'lodash-es';
import type { ItemMotion } from './compositor';
import type { TransitionId } from './types';

interface TransitionKind {
  id: TransitionId;
  name: string;
  /** How long it takes at first, in seconds. */
  seconds: number;
}

export const TRANSITIONS: TransitionKind[] = [
  { id: 'blend', name: 'Blend', seconds: 0.6 },
  { id: 'black', name: 'Through black', seconds: 0.8 },
  { id: 'flash', name: 'Flash', seconds: 0.4 },
  { id: 'whip', name: 'Whip', seconds: 0.4 },
  { id: 'zoom', name: 'Zoom through', seconds: 0.5 },
  { id: 'slide', name: 'Slide', seconds: 0.5 },
  { id: 'lift', name: 'Slide up', seconds: 0.5 },
  { id: 'blur', name: 'Blur', seconds: 0.7 },
  { id: 'wipe', name: 'Wipe', seconds: 0.6 },
  { id: 'circle', name: 'Circle', seconds: 0.7 },
  { id: 'glitch', name: 'Glitch', seconds: 0.4 },
];

export const getTransitionSeconds = (id: TransitionId): number => TRANSITIONS.find((kind) => kind.id === id)?.seconds ?? 0.6;

const smooth = (part: number): number => part * part * (3 - 2 * part);
/** From nothing to the most in the middle, and back. */
const swell = (part: number): number => Math.sin(Math.PI * part);
const between = (part: number, from: number, to: number): number => clamp((part - from) / (to - from), 0, 1);

/** How both clips look at a moment of a transition, which goes from 0 to 1. The new clip is on top. */
export const getTransition = (id: TransitionId, part: number): { before: ItemMotion; after: ItemMotion } => {
  const eased = smooth(part);
  // Quick in the middle, so it feels like one move of the camera
  const thrown = smooth(eased);
  switch (id) {
    case 'black':
      return { before: { light: 1 - between(part, 0, 0.5) }, after: { opacity: part < 0.5 ? 0 : 1, light: between(part, 0.5, 1) } };
    case 'flash':
      return { before: { flash: between(part, 0, 0.3) }, after: { opacity: part < 0.3 ? 0 : 1, flash: (1 - between(part, 0.3, 1)) ** 1.6 } };
    case 'whip': {
      const blur = [0.16 * swell(part), 0] as const;
      return { before: { shift: [-thrown, 0], blur }, after: { shift: [1 - thrown, 0], blur } };
    }
    case 'zoom':
      return {
        before: { zoom: 1 + 1.4 * between(part, 0, 0.6) ** 2, soft: 0.02 * between(part, 0, 0.6) },
        after: { zoom: 1 + 0.5 * (1 - between(part, 0.35, 1)) ** 3, soft: 0.02 * (1 - between(part, 0.35, 0.8)), opacity: between(part, 0.35, 0.6) },
      };
    case 'slide':
      return { before: { shift: [-eased, 0] }, after: { shift: [1 - eased, 0] } };
    case 'lift':
      return { before: { shift: [0, -eased] }, after: { shift: [0, 1 - eased] } };
    case 'blur': {
      const soft = 0.05 * swell(part);
      return { before: { soft }, after: { soft, opacity: between(part, 0.25, 0.75) } };
    }
    case 'wipe':
      return { before: {}, after: { reveal: { kind: 'side', part: eased } } };
    case 'circle':
      return { before: {}, after: { reveal: { kind: 'circle', part: eased } } };
    case 'glitch':
      return { before: { split: 0.5 + swell(part), torn: swell(part) }, after: { opacity: part < 0.5 ? 0 : 1, split: 0.5 * (1 - part) + swell(part), torn: swell(part) } };
    default:
      return { before: {}, after: { opacity: part } };
  }
};
