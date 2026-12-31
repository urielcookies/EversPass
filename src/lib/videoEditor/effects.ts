import type { ItemMotion } from './compositor';
import type { Effect, EffectId } from './types';

export const EFFECTS: { id: EffectId; name: string }[] = [
  { id: 'dream', name: 'Dreamy' },
  { id: 'leak', name: 'Light leak' },
  { id: 'film', name: 'Old film' },
  { id: 'vhs', name: 'Home video' },
  { id: 'shake', name: 'Shake' },
  { id: 'pulse', name: 'Pulse' },
  { id: 'glitch', name: 'Glitch' },
  { id: 'soft', name: 'Out of focus' },
  { id: 'bars', name: 'Cinema bars' },
];

export const USUAL_STRENGTH = 0.6;

/** The same moment always gets the same number, so exports look like the preview. */
const random = (step: number, salt: number): number => {
  const value = Math.sin(step * 127.1 + salt * 311.7) * 43758.5453;
  return (value - Math.floor(value)) * 2 - 1;
};

/** Soft steps between random places, like a hand that isn't quite still. */
const wander = (seconds: number, perSecond: number, salt: number): number => {
  const at = seconds * perSecond;
  const step = Math.floor(at);
  const part = (1 - Math.cos((at - step) * Math.PI)) / 2;
  return random(step, salt) * (1 - part) + random(step + 1, salt) * part;
};

/** How an effect changes a clip at a moment. Seconds count from the clip's start. */
export const getEffect = ({ id, strength }: Effect, seconds: number): ItemMotion => {
  switch (id) {
    case 'dream':
      return { glow: strength };
    case 'leak':
      return { leak: strength, seconds };
    case 'film': {
      // Old cameras took about 18 pictures a second, and none sat still
      const step = Math.floor(seconds * 18);
      return { aged: strength, seconds, zoom: 1 + 0.012 * strength, shift: [random(step, 1) * 0.0015 * strength, random(step, 2) * 0.004 * strength], light: 1 - 0.09 * strength * (0.5 + 0.5 * random(step, 3)) };
    }
    case 'vhs':
      return { tape: strength, split: 0.35 * strength, seconds };
    case 'shake': {
      const reach = 0.022 * strength;
      return { zoom: 1 + reach * 2.2, shift: [wander(seconds, 9, 1) * reach, wander(seconds, 9, 2) * reach] };
    }
    case 'pulse': {
      const part = (seconds * 2) % 1;
      return { zoom: 1 + 0.09 * strength * (1 - part) ** 3 };
    }
    case 'glitch': {
      // Short attacks with calm between them, because a picture that always breaks is only hard to watch
      const step = Math.floor(seconds * 3);
      const isBroken = random(step, 4) > 0.15 && (seconds * 3) % 1 < 0.45;
      return isBroken ? { split: strength, torn: strength, seconds } : { split: 0.12 * strength, seconds };
    }
    case 'soft':
      return { soft: 0.035 * strength };
    default:
      return { bars: strength };
  }
};

/** Adds effects with a time of their own to what a clip does already. Where both do the same, the stronger one counts. */
export const addMotions = (motion: ItemMotion, added: ItemMotion[]): ItemMotion =>
  added.reduce<ItemMotion>((one, other) => {
    const most = (name: 'glow' | 'leak' | 'aged' | 'tape' | 'bars') => (one[name] === undefined && other[name] === undefined ? {} : { [name]: Math.max(one[name] ?? 0, other[name] ?? 0) });
    return { ...joinMotions(one, other), ...most('glow'), ...most('leak'), ...most('aged'), ...most('tape'), ...most('bars'), seconds: one.seconds ?? other.seconds };
  }, motion);

/** Both at once, for an effect during a transition. */
export const joinMotions = (one: ItemMotion, other: ItemMotion): ItemMotion => ({
  ...one,
  ...other,
  zoom: (one.zoom ?? 1) * (other.zoom ?? 1),
  light: (one.light ?? 1) * (other.light ?? 1),
  opacity: (one.opacity ?? 1) * (other.opacity ?? 1),
  shift: [(one.shift?.[0] ?? 0) + (other.shift?.[0] ?? 0), (one.shift?.[1] ?? 0) + (other.shift?.[1] ?? 0)],
  soft: Math.max(one.soft ?? 0, other.soft ?? 0),
  split: Math.max(one.split ?? 0, other.split ?? 0),
  torn: Math.max(one.torn ?? 0, other.torn ?? 0),
});
