import { compact, isEmpty, isEqual, mapValues, omit, pick } from 'lodash-es';
import type { ColorStage } from './compositor';
import type { Lut, LutTable } from './cube';
import { getSwapTable, USUAL_SWAP } from './colorSwap';
import { cleanGrade } from './grade';
import { withoutKeys } from './keyPoints';
import type { LookValues } from './looks';
import { VIDEO_TRACK_ID } from './timeline';
import type { Clip, ColorStep, ColorStepKind, Curves, Grade, KeyName, LogKind, Look, Rgb, StepArea, Timeline, Wheel } from './types';

/** What a camera does with light, so it comes before the LUT of the camera. */
const LIGHTS = ['exposure', 'warmth', 'tint'] as const;
/** The second step that one grade can need. */
const OTHER = 'other';
const TONES = ['contrast', 'highlights', 'shadows', 'saturation'] as const;

/** This step uses what the clip has in its own fields, so every other tool changes it too. */
export const isOwn = ({ id, kind }: ColorStep): boolean => id === kind;
const hasPoints = ({ keys }: Clip, names: readonly KeyName[]): boolean => names.some((name) => keys?.[name]?.length);
const toOwn = (kind: ColorStepKind): ColorStep => ({ id: kind, kind });

const getLights = (grade: Grade | undefined): Grade | undefined => cleanGrade(pick(grade, LIGHTS));
const getTones = (grade: Grade | undefined): Grade | undefined => cleanGrade(omit(grade, LIGHTS));

/** The usual order: the camera's light, its LUT, everything else about light and color, and the look. One grade is on both sides of the LUT then, which takes two steps. */
const getUsualSteps = (clip: Clip, camera: Look | undefined): ColorStep[] => {
  const [lights, tones] = [getLights(clip.grade), getTones(clip.grade)];
  const hasTones = tones !== undefined || hasPoints(clip, TONES);
  const hasLights = lights !== undefined || hasPoints(clip, LIGHTS);
  const own = toOwn('adjust');
  const isSplit = Boolean(camera?.id && hasTones);
  // Points can only belong to the clip's own grade
  const [before, after] = !isSplit
    ? [(hasLights || hasTones) && own, undefined]
    : hasPoints(clip, TONES)
      ? [lights && { id: OTHER, kind: 'adjust' as const, grade: lights }, own]
      : [hasLights && own, { id: OTHER, kind: 'adjust' as const, grade: tones }];
  return compact([before, camera?.id && toOwn('camera'), after, clip.look?.id && toOwn('look')]);
};

/** The steps of a clip, with a place for what other tools gave it since. */
export const getClipSteps = (clip: Clip, camera: Look | undefined): ColorStep[] => {
  if (!clip.steps) {
    return getUsualSteps(clip, camera);
  }
  const missing = (kind: ColorStepKind, has: unknown) => (has && !clip.steps?.some(({ id }) => id === kind) ? [toOwn(kind)] : []);
  const beforeLook = clip.steps.findIndex(({ kind }) => kind === 'look');
  const [middle, last] = beforeLook < 0 ? [clip.steps, []] : [clip.steps.slice(0, beforeLook), clip.steps.slice(beforeLook)];
  return [
    ...missing('adjust', getLights(clip.grade) ?? getTones(clip.grade)),
    ...middle,
    ...missing('camera', camera?.id),
    ...last,
    ...missing('look', clip.look?.id),
  ];
};

/** The clip with its steps written down, before someone changes them for the first time. */
export const startSteps = (clip: Clip, camera: Look | undefined): Clip & { steps: ColorStep[] } => {
  const steps = getClipSteps(clip, camera);
  if (clip.steps || !steps.some(({ id }) => id === OTHER)) {
    return { ...clip, steps };
  }
  const hasTonePoints = hasPoints(clip, TONES);
  return { ...clip, steps, grade: hasTonePoints ? getTones(clip.grade) : getLights(clip.grade), keys: hasTonePoints ? withoutKeys(clip, LIGHTS) : clip.keys };
};

export const getWholeSteps = ({ steps, look }: Pick<Timeline, 'steps' | 'look'>): ColorStep[] => {
  const all = steps ?? [];
  return look?.id && !all.some(({ id }) => id === 'look') ? [toOwn('look'), ...all] : all;
};

export const getCameraSteps = ({ cameraSteps }: Timeline, mediaId: string): ColorStep[] => cameraSteps?.find(({ mediaIds }) => mediaIds.includes(mediaId))?.steps ?? [];

const scaleWheel = (wheel: Wheel | undefined, by: number): Wheel | undefined => wheel && [wheel[0] * by, wheel[1] * by, wheel[2] * by];
const scaleCurves = (curves: Curves | undefined, by: number): Curves | undefined =>
  curves && mapValues(curves, (points) => points?.map(([from, to]) => [from, from + (to - from) * by] as const));

const scaleGrade = (grade: Grade, by: number): Grade => {
  if (by === 1) {
    return grade;
  }
  const { dark, middle, bright, curves, ...values } = grade;
  return { ...mapValues(values, (value) => (value ?? 0) * by), dark: scaleWheel(dark, by), middle: scaleWheel(middle, by), bright: scaleWheel(bright, by), curves: scaleCurves(curves, by) };
};

type Work = { only?: StepArea } & ({ kind: 'lut'; lut: LutTable; strength: number } | { kind: 'light'; grade: Grade; isLog: boolean } | { kind: 'tone'; grade: Grade } | { kind: 'look'; values: LookValues });

/** The painter does these in one go, in this order. */
const LUT_PLACES = [
  { place: 1, name: 'camera' },
  { place: 3, name: 'table' },
] as const;
const [LIGHT_PLACE, TONE_PLACE, LOOK_PLACE] = [0, 2, 4];

/** Fits the work into as few goes as possible. Most videos need only one. */
export const toStages = (works: Work[], isLog: boolean): ColorStage[] => {
  const stages: ColorStage[] = [];
  let last = LOOK_PLACE;
  works.forEach((work) => {
    const isElsewhere = work.only !== stages[stages.length - 1]?.only;
    last = isElsewhere ? LOOK_PLACE : last;
    const next = work.kind === 'lut' ? LUT_PLACES.find(({ place }) => place > last) : undefined;
    const place = work.kind === 'light' ? LIGHT_PLACE : work.kind === 'tone' ? TONE_PLACE : work.kind === 'look' ? LOOK_PLACE : (next ?? LUT_PLACES[0]).place;
    if (place <= last || (work.kind === 'lut' && !next)) {
      stages.push({ isLog, ...(work.only && { only: work.only }) });
    }
    const stage = stages[stages.length - 1];
    last = place;
    switch (work.kind) {
      case 'lut':
        stage[(next ?? LUT_PLACES[0]).name] = { lut: work.lut, strength: work.strength };
        break;
      case 'light':
        stage.isLog = work.isLog;
        stage.grade = work.grade;
        break;
      case 'tone':
        stage.grade = { ...stage.grade, ...work.grade };
        break;
      default:
        stage.look = work.values;
    }
  });
  return stages[stages.length - 1]?.only ? [...stages, { isLog }] : stages;
};

interface Tables {
  /** How the file was filmed. */
  log: LogKind | undefined;
  camera: Look | undefined;
  getCameraLut: (look: Look, log: LogKind | undefined) => Lut | null;
  findLut: (id: string) => Lut | null;
  getValues: (look: Look) => LookValues | null;
}

/** Everything that happens to a clip's colors, from its own steps to the ones of the whole video. */
export const getStages = (timeline: Timeline, source: Clip, { log: filmed, camera, getCameraLut, findLut, getValues }: Tables): ColorStage[] => {
  let log = filmed;
  const clip = startSteps(source, camera);
  const own = clip.steps;
  const [after, before] = [own.filter(({ isAfter }) => isAfter), own.filter(({ isAfter }) => !isAfter)];
  // A clip with a look of its own doesn't want the one of the whole video
  const whole = getWholeSteps(timeline).filter((step) => !isOwn(step) || !clip.look);
  const readStep = (step: ColorStep, isWhole: boolean): Work[] => {
    if (step.isOff) {
      return [];
    }
    if (step.kind === 'adjust') {
      const grade = scaleGrade((isOwn(step) ? clip.grade : step.grade) ?? {}, step.strength ?? 1);
      const [lights, tones] = [getLights(grade), getTones(grade)];
      return [...(lights ? [{ kind: 'light' as const, grade: lights, isLog: log !== undefined }] : []), ...(tones ? [{ kind: 'tone' as const, grade: tones }] : [])];
    }
    if (step.kind === 'swap') {
      const strength = step.strength ?? 1;
      return step.swap?.to && strength > 0 ? [{ kind: 'lut', lut: getSwapTable(step.swap), strength }] : [];
    }
    const look = !isOwn(step) ? step.look : step.kind === 'camera' ? camera : isWhole ? timeline.look : clip.look;
    if (!look?.id || look.strength === 0) {
      return [];
    }
    const lut = step.kind === 'camera' ? getCameraLut(look, log) : findLut(look.id);
    if (lut) {
      log = step.kind === 'camera' ? undefined : log;
      return [{ kind: 'lut', lut, strength: look.strength }];
    }
    const values = getValues(look);
    return values ? [{ kind: 'look', values }] : [];
  };
  const works = [...before, ...getCameraSteps(timeline, clip.mediaId), ...after].flatMap((step) => readStep(step, false).map((work) => (step.only ? { ...work, only: step.only } : work))).concat(whole.flatMap((step) => readStep(step, true)));
  return toStages(works, log !== undefined);
};

/** The video as the step finds it, or as a new one would, so a color in the picture is the one that will change. Titles and effects are out of the way. */
export const showBefore = (timeline: Timeline, id: string, stepId: string | null, camera: Look | undefined): Timeline => {
  const clip = timeline.clips.find((item) => item.id === id);
  if (!clip) {
    return timeline;
  }
  const started = startSteps(clip, camera);
  const [own, ofCamera, whole] = [started.steps, getCameraSteps(timeline, clip.mediaId), getWholeSteps(timeline)];
  const order = [...own.filter(({ isAfter }) => !isAfter), ...ofCamera, ...own.filter(({ isAfter }) => isAfter), ...whole];
  const late = new Set(stepId === null ? whole : order.slice(order.findIndex((step) => step.id === stepId)));
  const cut = (steps: ColorStep[]) => steps.map((step) => (late.has(step) ? { ...step, isOff: true } : step));
  return {
    ...timeline,
    steps: cut(whole),
    cameraSteps: timeline.cameraSteps?.map((item) => (item.mediaIds.includes(clip.mediaId) ? { ...item, steps: cut(ofCamera) } : item)),
    clips: timeline.clips.filter(({ trackId }) => trackId === VIDEO_TRACK_ID || trackId === clip.trackId).map((item) => (item.id === id ? { ...started, steps: cut(own), effect: undefined } : item)),
  };
};

/** Gives a clip one more step, for a color that was chosen in the picture. It comes last, when the picture has its real colors. */
export const addSwap = (timeline: Timeline, id: string, stepId: string, from: Rgb, camera: Look | undefined): Timeline => ({
  ...timeline,
  clips: timeline.clips.map((clip) => {
    if (clip.id !== id) {
      return clip;
    }
    const started = startSteps(clip, camera);
    const isAfter = getCameraSteps(timeline, clip.mediaId).length > 0 || undefined;
    return { ...started, steps: [...started.steps, { id: stepId, kind: 'swap', isAfter, swap: { from, ...USUAL_SWAP } }] };
  }),
});

export const isSameThing = (first: StepArea | undefined, second: StepArea | undefined): boolean =>
  first !== undefined && second !== undefined && !first.isAround === !second.isAround && isEqual(first.cutouts, second.cutouts);

/** Changes the step of a kind that a thing has, or gives it one. */
export const changeThingStep = (timeline: Timeline, id: string, only: StepArea, step: Pick<ColorStep, 'id' | 'kind'>, change: Partial<ColorStep>): Timeline => ({
  ...timeline,
  clips: timeline.clips.map((clip) => {
    if (clip.id !== id) {
      return clip;
    }
    const steps = clip.steps ?? [];
    const old = steps.find((item) => item.kind === step.kind && isSameThing(item.only, only));
    if (old) {
      return { ...clip, steps: steps.map((item) => (item === old ? { ...item, ...change } : item)) };
    }
    const isAfter = (step.kind === 'swap' && getCameraSteps(timeline, clip.mediaId).length > 0) || undefined;
    return { ...clip, steps: [...steps, { ...step, only, ...(isAfter && { isAfter }), ...change }] };
  }),
});

export const changeSteps = (timeline: Timeline, id: string, getSteps: (steps: ColorStep[]) => ColorStep[]): Timeline => ({
  ...timeline,
  clips: timeline.clips.map((clip) => (clip.id === id ? { ...clip, steps: getSteps(clip.steps ?? []) } : clip)),
});

export const mapStepLooks = (steps: ColorStep[], change: (look: Look) => Look): ColorStep[] => steps.map((step) => (step.look ? { ...step, look: change(step.look) } : step));

/** What a step does, wherever that is kept. */
export const readStep = (step: ColorStep, clip: Clip | undefined, timeline: Timeline, camera: Look | undefined): Pick<ColorStep, 'look' | 'grade'> => {
  if (!isOwn(step)) {
    return pick(step, ['look', 'grade']);
  }
  return step.kind === 'adjust' ? { grade: cleanGrade(clip?.grade) } : step.kind === 'camera' ? { look: camera } : { look: clip ? clip.look : timeline.look };
};

/** The first step of a kind is the clip's own, so the rest of the editor knows it too. */
export const placeSteps = (steps: ColorStep[], clip: Clip): Pick<Clip, 'steps' | 'grade' | 'camera' | 'look'> => {
  const own = (['adjust', 'camera', 'look'] as const).flatMap((kind) => steps.find((step) => step.kind === kind) ?? []);
  const find = (kind: ColorStepKind) => own.find((step) => step.kind === kind);
  return {
    steps: steps.map((step) => (own.includes(step) ? { ...omit(step, ['look', 'grade']), id: step.kind } : step)),
    grade: cleanGrade(find('adjust')?.grade),
    camera: find('camera')?.look ?? clip.camera,
    look: find('look')?.look ?? clip.look,
  };
};
