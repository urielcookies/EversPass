import { getStages } from './colorSteps';
import type { ColorStage, ItemColor } from './compositor';
import type { Lut } from './cube';
import { getStandardLut } from './log';
import { findLut, STANDARD } from './luts';
import type { Clip, Look, LogKind, Timeline } from './types';

/** Everything a look can change. Zero leaves the colors as they are. */
export interface LookValues {
  /** Steps of light, like on a camera. */
  exposure: number;
  /** The rest go from -1 to 1. */
  contrast: number;
  saturation: number;
  warmth: number;
  /** Lifts the darkest parts, like old film. */
  fade: number;
  /** Makes the edges darker. */
  vignette: number;
  grain: number;
  /** What dark and bright parts lean to, as red, green and blue. */
  shadows: readonly [number, number, number];
  highlights: readonly [number, number, number];
}

const NEUTRAL: LookValues = { exposure: 0, contrast: 0, saturation: 0, warmth: 0, fade: 0, vignette: 0, grain: 0, shadows: [0, 0, 0], highlights: [0, 0, 0] };

export interface ReadyLook {
  id: string;
  name: string;
  values: LookValues;
}

export const LOOKS: ReadyLook[] = [
  { id: 'clean', name: 'Clean', values: { ...NEUTRAL, exposure: 0.06, contrast: 0.1, saturation: 0.06 } },
  { id: 'golden', name: 'Golden', values: { ...NEUTRAL, exposure: 0.04, contrast: 0.12, saturation: 0.04, warmth: 0.22, vignette: 0.15, shadows: [-0.02, 0.005, 0.03], highlights: [0.03, 0.012, -0.03] } },
  { id: 'soft', name: 'Soft', values: { ...NEUTRAL, exposure: 0.1, contrast: -0.12, saturation: -0.06, warmth: 0.12, fade: 0.18, highlights: [0.02, 0.01, 0] } },
  { id: 'bright', name: 'Bright', values: { ...NEUTRAL, exposure: 0.1, contrast: 0.18, saturation: 0.22 } },
  { id: 'night', name: 'Night', values: { ...NEUTRAL, contrast: 0.2, saturation: -0.08, warmth: -0.12, vignette: 0.3, shadows: [-0.03, 0, 0.045], highlights: [0.03, 0.015, -0.015] } },
  { id: 'film', name: 'Film', values: { ...NEUTRAL, contrast: 0.08, saturation: -0.14, warmth: 0.08, fade: 0.14, grain: 0.35, vignette: 0.2, shadows: [-0.01, 0.015, 0.02], highlights: [0.025, 0.015, -0.01] } },
  { id: 'mono', name: 'Black and white', values: { ...NEUTRAL, contrast: 0.2, saturation: -1, vignette: 0.15 } },
];

const mix = (values: LookValues, strength: number): LookValues => {
  const scale = (value: number) => value * strength;
  const { shadows, highlights, ...rest } = values;
  return {
    exposure: scale(rest.exposure),
    contrast: scale(rest.contrast),
    saturation: scale(rest.saturation),
    warmth: scale(rest.warmth),
    fade: scale(rest.fade),
    vignette: scale(rest.vignette),
    grain: scale(rest.grain),
    shadows: [scale(shadows[0]), scale(shadows[1]), scale(shadows[2])],
    highlights: [scale(highlights[0]), scale(highlights[1]), scale(highlights[2])],
  };
};

const known = new Map<string, LookValues>();

const toValues = ({ id, strength }: Look): LookValues | null => {
  const look = LOOKS.find((item) => item.id === id);
  if (!look || strength === 0) {
    return null;
  }
  const key = `${id}:${strength}`;
  const values = known.get(key) ?? mix(look.values, strength);
  known.set(key, values);
  return values;
};

/** How a clip looks before any color work, which is like the camera it was matched to. */
export const getLog = ({ match }: Clip, log: LogKind | null | undefined): LogKind | undefined => (match ? match.log : (log ?? undefined));

/** What develops a clip: its own choice, or the one for every log clip. */
export const getCamera = (timeline: Timeline, clip: Clip, log: LogKind | null | undefined): Look | undefined => clip.camera ?? (getLog(clip, log) ? timeline.camera : undefined);

export const getCameraLut = ({ id }: Look, log: LogKind | undefined): Lut | null => (id === STANDARD ? getStandardLut(log ?? 'slog3-cine') : findLut(id));

const readStages = (timeline: Timeline, clip: Clip, filmedLog: LogKind | null | undefined): ColorStage[] =>
  getStages(timeline, clip, { log: filmedLog ?? undefined, camera: getCamera(timeline, clip, filmedLog), getCameraLut, findLut, getValues: toValues });

/** What a ready-made look does at the very end, or null to leave the colors alone. */
export const getLookValues = (timeline: Timeline, clip: Clip): LookValues | null => readStages(timeline, clip, undefined).at(-1)?.look ?? null;

/** Everything that happens to a clip's colors before its look, or null when that's nothing. */
export const getItemColor = (timeline: Timeline, clip: Clip, filmedLog: LogKind | null | undefined): ItemColor | null => {
  const stages = readStages(timeline, clip, filmedLog);
  const { look: _, ...last } = stages.at(-1) ?? { isLog: getLog(clip, filmedLog) !== undefined };
  const clean = clip.grade?.clean;
  const before = stages.slice(0, -1);
  return Object.keys(last).length === 1 && before.length === 0 && !clean ? null : { ...last, clean, ...(before.length > 0 && { before }) };
};

/** The same video as the camera filmed it, to see what the colors do. */
export const withoutColors = (timeline: Timeline): Timeline => ({
  ...timeline,
  look: undefined,
  camera: undefined,
  steps: undefined,
  cameraSteps: undefined,
  clips: timeline.clips.map((clip) => (clip.look || clip.camera || clip.grade || clip.match || clip.steps ? { ...clip, look: undefined, camera: undefined, grade: undefined, match: undefined, steps: undefined } : clip)),
});
