import { cleanGrade } from './grade';
import { getWholeSteps, isOwn } from './colorSteps';
import { changeAt, holdAt } from './moves';
import { createId } from './timeline';
import type { Clip, ColorStep, Grade, Timeline } from './types';

type GradeName = keyof Grade;

/** A step for only an object isn't about the whole picture. */
const isPlain = ({ kind, only, isOff }: ColorStep): boolean => kind === 'adjust' && !only && !isOff;

const merge = (grades: (Grade | undefined)[]): Grade => grades.reduceRight<Grade>((result, grade) => ({ ...result, ...grade }), {});

/** The light and color of a clip as one, also when several steps share them. */
export const readClipGrade = ({ steps, grade }: Clip): Grade => (steps ? merge([...steps.filter((step) => isPlain(step) && !isOwn(step)).map((step) => step.grade), grade]) : (grade ?? {}));

/** Every value changes in the step that has it already, so nothing happens twice. */
export const changeClipGrade = (clip: Clip, time: number, change: Partial<Grade>): Partial<Clip> => {
  const names = Object.keys(change) as GradeName[];
  const findOther = (name: GradeName) => clip.steps?.find((step) => isPlain(step) && !isOwn(step) && step.grade?.[name] !== undefined);
  const own = names.filter((name) => !findOther(name));
  const steps = clip.steps?.map((step) => {
    const mine = names.filter((name) => findOther(name) === step);
    if (mine.length > 0) {
      return { ...step, grade: cleanGrade({ ...step.grade, ...Object.fromEntries(mine.map((name) => [name, change[name]])) }) };
    }
    // Nobody would see a change in a step that is off
    return own.length > 0 && step.kind === 'adjust' && isOwn(step) && step.isOff ? { ...step, isOff: undefined } : step;
  });
  const grade = own.length > 0 && cleanGrade({ ...holdAt(clip, time).grade, ...Object.fromEntries(own.map((name) => [name, change[name]])) });
  return { ...(grade !== false && changeAt(clip, time, { grade })), ...(steps && { steps }) };
};

export const readWholeGrade = (timeline: Timeline): Grade => merge(getWholeSteps(timeline).filter(isPlain).map(({ grade }) => grade));

export const changeWholeGrade = (timeline: Timeline, change: Partial<Grade>): Timeline => {
  const all = timeline.steps ?? [];
  const names = Object.keys(change) as GradeName[];
  const step = all.find((item) => isPlain(item) && names.some((name) => item.grade?.[name] !== undefined)) ?? all.find(isPlain);
  const next: ColorStep = { id: createId(), kind: 'adjust', ...step, grade: cleanGrade({ ...step?.grade, ...change }) };
  const steps = step ? all.map((item) => (item === step ? next : item)) : [...all, next];
  return { ...timeline, steps };
};

/** Without the look and the color steps that are for every clip. What clips have of their own stays. */
export const resetWholeColor = (timeline: Timeline): Timeline => (timeline.look?.id || timeline.steps?.length ? { ...timeline, look: undefined, steps: undefined } : timeline);
