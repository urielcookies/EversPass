import { clamp, uniqBy } from 'lodash-es';
import { LARGEST_VIEW, moveAcross, USUAL_VIEW } from './framing';
import { dropKeys, followValue, getKey, readValue, SAME_POINT, withoutKeys } from './keyPoints';
import { TICKS_PER_SECOND, type Clip, type KeyName, type KeyPoint } from './types';

/** What can get softer at an end of a clip: its picture or its sound. */
export type FadeName = Extract<KeyName, 'opacity' | 'volume'>;
export type FadeSide = 'in' | 'out';

const USUAL_FADE = TICKS_PER_SECOND;
/** How much larger a picture gets on a slow zoom. */
const SLOW_ZOOM = 1.2;
const PAN_SIZE = 1.15;

const getEdge = (clip: Clip, side: FadeSide): number => (side === 'in' ? 0 : clip.duration);
const getTimer = (clip: Clip, side: FadeSide): number => (side === 'in' ? clip.fadeIn : clip.fadeOut) ?? 0;

/** Whether nothing is there at this end of the clip, and it comes from somewhere. */
export const hasFade = (clip: Clip, name: FadeName, side: FadeSide): boolean => getTimer(clip, side) > 0 || getKey(clip, name, clip.start + getEdge(clip, side))?.value === 0;

const getUsual = (clip: Clip, name: FadeName, at: number): number => {
  const points = clip.keys?.[name];
  return points?.length ? followValue(points, at, ({ value }) => value) : readValue(clip, name);
};

const addFade = (clip: Clip, name: FadeName, side: FadeSide, length: number): Clip => {
  const edge = getEdge(clip, side);
  const inner = Math.round(clamp(side === 'in' ? length : clip.duration - length, 0, clip.duration));
  const isKept = ({ at }: KeyPoint) => (side === 'in' ? at > inner + SAME_POINT : at < inner - SAME_POINT);
  const full = { at: inner, value: getUsual(clip, name, inner) };
  const points: KeyPoint[] = side === 'in' ? [{ at: edge, value: 0, ease: 'even' }, full] : [{ ...full, ease: 'even' }, { at: edge, value: 0 }];
  const others = (clip.keys?.[name] ?? []).filter(isKept);
  return { ...clip, keys: { ...clip.keys, [name]: side === 'in' ? [...points, ...others] : [...others, ...points] } };
};

const removeFade = (clip: Clip, name: FadeName, side: FadeSide): Clip => {
  const points = clip.keys?.[name] ?? [];
  const edge = getKey(clip, name, clip.start + getEdge(clip, side));
  if (!edge || edge.value !== 0) {
    return clip;
  }
  const kept = points.filter((point) => point !== edge);
  // What stays the same all the time needs no points
  return kept.length === 0 || uniqBy(kept, 'value').length === 1 ? { ...clip, ...dropKeys({ ...clip, keys: { ...clip.keys, [name]: kept } }, [name], clip.start) } : { ...clip, keys: { ...clip.keys, [name]: kept } };
};

const getChange = ({ keys, fadeIn, fadeOut, opacity, volume, place }: Clip): Partial<Clip> => ({ keys, fadeIn, fadeOut, opacity, volume, place });

/** Fades that were a length become points. They look and sound the same. */
export const pointFades = (clip: Clip, names: readonly FadeName[]): Partial<Clip> => {
  const sides = (['in', 'out'] as const).filter((side) => getTimer(clip, side) > 0);
  const pointed = sides.reduce((all, side) => names.reduce((current, name) => addFade(current, name, side, getTimer(clip, side)), all), clip);
  return getChange({ ...pointed, fadeIn: undefined, fadeOut: undefined });
};

export const toggleFade = (clip: Clip, names: readonly FadeName[], name: FadeName, side: FadeSide): Partial<Clip> => {
  const pointed = { ...clip, ...pointFades(clip, names) };
  return getChange(hasFade(clip, name, side) ? removeFade(pointed, name, side) : addFade(pointed, name, side, Math.min(USUAL_FADE, clip.duration / 2)));
};

export type SlowMove = 'closer' | 'away' | 'left' | 'right';

const goEvenly = (duration: number, from: number, to: number): KeyPoint[] => [{ at: 0, value: from, ease: 'even' }, { at: duration, value: to }];

/** A slow move of a clip of the video itself, as two points that can be changed. The ratios are width divided by height. */
export const makeSlowMove = (clip: Clip, move: SlowMove, picture: number, ratio: number): Partial<Clip> => {
  const view = clip.view ?? USUAL_VIEW;
  const others = withoutKeys(clip, ['x', 'size']);
  const closer = Math.min(LARGEST_VIEW, view.size * SLOW_ZOOM);
  if (move === 'closer' || move === 'away') {
    return { zoom: undefined, keys: { ...others, size: move === 'closer' ? goEvenly(clip.duration, view.size, closer) : goEvenly(clip.duration, closer, view.size) } };
  }
  const near = { ...view, size: Math.max(view.size, PAN_SIZE) };
  const getX = (part: number) => moveAcross(near, picture, ratio, clip.fit, 1, move === 'left' ? -1 : 1, part).x;
  return { zoom: undefined, view: near, keys: { ...others, x: goEvenly(clip.duration, getX(0), getX(1)) } };
};

/** A zoom that was a start, an end and a length becomes points. */
export const pointZoom = (clip: Clip, picture: number, ratio: number): Partial<Clip> => {
  const { zoom, duration } = clip;
  if (!zoom) {
    return {};
  }
  const view = clip.view ?? USUAL_VIEW;
  const [from, to] = [view.size * zoom.from, view.size * zoom.to];
  const getX = (part: number) => moveAcross(view, picture, ratio, clip.fit, part === 0 ? zoom.from : zoom.to, zoom.across ?? 0, part).x;
  return {
    zoom: undefined,
    view: { ...view, size: from },
    keys: {
      ...clip.keys,
      ...(from !== to && { size: [{ at: 0, value: from, ease: zoom.over ? 'end' : 'even' }, { at: zoom.over ?? duration, value: to }] }),
      ...(zoom.across && { x: goEvenly(duration, getX(0), getX(1)) }),
    },
  };
};
