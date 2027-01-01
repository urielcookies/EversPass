import { isEqual } from 'lodash-es';
import { isEffectBlock } from './timeline';
import type { Clip, ColorStep, Grade, Timeline } from './types';

const GRADE_NAMES: Partial<Record<keyof Grade, string>> = {
  exposure: 'Exposure',
  contrast: 'Contrast',
  highlights: 'Highlights',
  shadows: 'Shadows',
  warmth: 'Warmth',
  tint: 'Tint',
  saturation: 'Saturation',
  dark: 'Color wheels',
  middle: 'Color wheels',
  bright: 'Color wheels',
  curves: 'Curves',
};
const STEP_NAMES: Record<ColorStep['kind'], string> = { camera: 'Base LUT', adjust: 'Adjust', look: 'Creative LUT', swap: 'Color change' };

/** What a change of a clip is called. The first one that fits counts, because many tools also move the clip or change its length. */
const CLIP_NAMES: [name: string, keys: (keyof Clip)[]][] = [
  ['Text', ['text']],
  ['Transition', ['transition', 'dissolve', 'tail']],
  ['Effect', ['effect']],
  ['Freeze', ['isFrozen']],
  ['Backwards', ['isReversed']],
  ['Speed', ['speed', 'ramp', 'hasSpeedSound']],
  ['Stabilize', ['steady']],
  ['Keep in place', ['keep']],
  ['Behind something', ['behind']],
  ['Base LUT', ['camera']],
  ['Creative LUT', ['look']],
  ['Hear this clip', ['isHeard']],
  ['Clean voice', ['hasCleanVoice']],
  ['Volume', ['volume']],
  ['Zoom', ['zoom']],
  ['Movement', ['move', 'points']],
  ['Keyframes', ['keys']],
  ['Crop', ['crop']],
  ['Position', ['place', 'view', 'fit', 'backdrop']],
  ['Opacity', ['opacity']],
  ['Blur', ['blur']],
  ['Fades', ['fadeIn', 'fadeOut']],
  ['Clip replaced', ['mediaId']],
  ['Length', ['duration', 'offset']],
  ['Clip moved', ['start', 'trackId']],
];

const nameGrade = (before: Grade = {}, after: Grade = {}): string => {
  const keys = Object.keys({ ...before, ...after }) as (keyof Grade)[];
  const names = new Set(keys.filter((key) => !isEqual(before[key], after[key])).map((key) => GRADE_NAMES[key]));
  const [first] = names;
  return names.size === 1 && first ? first : 'Adjust';
};

const nameSteps = (before: ColorStep[] = [], after: ColorStep[] = []): string => {
  const changed = [...after, ...before].find((step) => !isEqual(before.find(({ id }) => id === step.id), after.find(({ id }) => id === step.id)));
  if (!changed) {
    return 'Color steps';
  }
  const [was, is] = [before, after].map((steps) => steps.find(({ id }) => id === changed.id));
  return changed.kind === 'adjust' && was && is && !isEqual(was.grade, is.grade) ? nameGrade(was.grade, is.grade) : STEP_NAMES[changed.kind];
};

const nameNew = (clip: Clip, { tracks }: Timeline, isThere: boolean): string => {
  if (clip.text) {
    return isThere ? 'Title added' : 'Title deleted';
  }
  if (isEffectBlock(clip)) {
    return isThere ? 'Effect added' : 'Effect deleted';
  }
  if (tracks.find(({ id }) => id === clip.trackId)?.kind === 'music') {
    return isThere ? 'Sound added' : 'Sound deleted';
  }
  return isThere ? 'Clip added' : 'Clip deleted';
};

/** What someone did between two states of a video, in a few words, for undo and redo. */
export const describeChange = (before: Timeline, after: Timeline): string => {
  const was = new Map(before.clips.map((clip) => [clip.id, clip]));
  const is = new Map(after.clips.map((clip) => [clip.id, clip]));
  const added = after.clips.filter(({ id }) => !was.has(id));
  const gone = before.clips.filter(({ id }) => !is.has(id));
  const isStyled = !isEqual(before.styledFrom, after.styledFrom);
  if (isStyled && added.length > 0) {
    return 'Style';
  }
  if (added.length > 0 && gone.length === 0) {
    const [first] = added;
    const isCut = before.clips.some(({ id, mediaId, start, duration }) => {
      const now = is.get(id);
      return mediaId === first.mediaId && now !== undefined && now.duration < duration && now.start === start && first.start === now.start + now.duration;
    });
    return isCut ? 'Split' : nameNew(first, after, true);
  }
  if (gone.length > 0 && added.length === 0) {
    return nameNew(gone[0], before, false);
  }
  if (added.length > 0) {
    return 'Clips changed';
  }

  const pairs = after.clips.flatMap((clip) => {
    const old = was.get(clip.id);
    return old && old !== clip ? [[old, clip] as const] : [];
  });
  const stepped = pairs.find(([old, now]) => !isEqual(old.steps, now.steps));
  if (stepped) {
    return nameSteps(stepped[0].steps, stepped[1].steps);
  }
  const graded = pairs.find(([old, now]) => !isEqual(old.grade, now.grade));
  if (graded) {
    return nameGrade(graded[0].grade, graded[1].grade);
  }
  if (before.captions !== after.captions && !isEqual(before.captions, after.captions)) {
    return 'Captions';
  }
  const named = CLIP_NAMES.find(([, keys]) => pairs.some(([old, now]) => keys.some((key) => !isEqual(old[key], now[key]))));
  if (named) {
    return named[0];
  }
  if (!isEqual(before.steps, after.steps)) {
    return nameSteps(before.steps, after.steps);
  }
  const whole: [name: string, isChanged: boolean][] = [
    ['Color steps', !isEqual(before.cameraSteps, after.cameraSteps)],
    ['Base LUT', !isEqual(before.camera, after.camera)],
    ['Creative LUT', !isEqual(before.look, after.look)],
    ['Song volume', before.songUnder !== after.songUnder],
    ['Fades', before.fadeIn !== after.fadeIn || before.fadeOut !== after.fadeOut],
    ['Shape', before.shape !== after.shape],
    ['Frames per second', before.frameRate !== after.frameRate],
    ['Style', isStyled],
  ];
  return whole.find(([, isChanged]) => isChanged)?.[0] ?? 'Tracks';
};
