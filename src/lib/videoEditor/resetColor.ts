import { isEmpty, isEqual, isUndefined, omit, omitBy } from 'lodash-es';
import { GRADES } from './keyPoints';
import { getCamera, getLog } from './looks';
import type { Clip, LogKind, Look, Timeline } from './types';

/** Keeps the color of the whole video away from one clip. */
const NONE: Look = { id: '', strength: 0 };

/** Takes every color change and LUT off one clip. Steps for the whole video stay, because they belong to all clips. */
export const resetColor = (timeline: Timeline, id: string, log: LogKind | null | undefined): Timeline => {
  const clip = timeline.clips.find((current) => current.id === id);
  if (!clip || clip.text || clip.isSound) {
    return timeline;
  }
  const keys = omit(clip.keys, [...GRADES, 'look']);
  const next: Clip = {
    ...clip,
    look: timeline.look?.id ? NONE : undefined,
    camera: timeline.camera?.id && getLog({ ...clip, match: undefined }, log) ? NONE : undefined,
    match: undefined,
    grade: undefined,
    steps: undefined,
    keys: isEmpty(keys) ? undefined : keys,
  };
  if (isEqual(omitBy(next, isUndefined), omitBy(clip, isUndefined))) {
    return timeline;
  }
  return { ...timeline, clips: timeline.clips.map((current) => (current.id === id ? next : current)) };
};

/** Whether a LUT turns the camera's colors into normal ones. */
export const hasCameraLut = (timeline: Timeline, clip: Clip, log: LogKind | null | undefined): boolean =>
  Boolean(getCamera(timeline, clip, log)?.id) || clip.steps?.some((step) => step.kind === 'camera' && step.look?.id) === true;
