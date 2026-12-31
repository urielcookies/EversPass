import { omit } from 'lodash-es';
import { hasNewLook } from './captions';
import { replaceMatches } from './oldSteps';
import { isReadyTitle } from './readyTitles';
import type { ColorStep, ProjectProblem, TextLook, Timeline, VideoProject } from './types';

type ConvertStep = (timeline: Timeline) => Timeline;

const withoutMatches = <T extends { steps?: ColorStep[] }>(item: T): T => (item.steps ? { ...item, steps: replaceMatches(item.steps) } : item);

/**
 * One for each change of the format, from version 1 to 2, from 2 to 3, and so on. Saved videos and project files both go through them.
 * They never change or leave the list, because people can come back with a video of any age.
 *
 * The first step has to raise DATABASE_VERSION in storage.ts in the same release. Pages from before December 30, 2026 don't know about versions,
 * and would save an old edit over a converted one. With a higher number, they can't open the storage at all.
 */
export const STEPS: ConvertStep[] = [
  // Effects got rows of their own. Nothing in older videos changes
  (timeline) => timeline,
  // One color can turn into another. Nothing in older videos changes
  (timeline) => timeline,
  // Titles can have an outline, a shadow and more of their own. Nothing in older videos changes
  (timeline) => timeline,
  // How long a title takes to come and go can be chosen. Nothing in older videos changes
  (timeline) => timeline,
  // Captions can be moved, and have highlighted words and looks of their own. Nothing in older videos changes
  (timeline) => timeline,
  // There are finished titles. Nothing in older videos changes
  (timeline) => timeline,
  // Captions can have a background, an outline, a shadow and movement of their own, and there are more styles. Nothing in older videos changes
  (timeline) => timeline,
  // Cameras can't be matched anymore
  (timeline) => ({
    ...withoutMatches(timeline),
    clips: timeline.clips.map((clip) => withoutMatches(omit(clip, 'match') as typeof clip)),
    ...(timeline.styledFrom && { styledFrom: timeline.styledFrom.map((clip) => withoutMatches(omit(clip, 'match') as typeof clip)) }),
    ...(timeline.cameraSteps && { cameraSteps: timeline.cameraSteps.map(withoutMatches) }),
  }),
];

const hasSwap = ({ steps }: { steps?: ColorStep[] }): boolean => steps?.some(({ kind }) => kind === 'swap') === true;

const LOOK_KEYS: Record<keyof TextLook, true> = { background: true, outline: true, shadow: true, isBold: true, isItalic: true, isUnderlined: true, align: true };
const hasOwnLook = ({ text }: { text?: TextLook }): boolean => text !== undefined && (Object.keys(LOOK_KEYS) as (keyof TextLook)[]).some((key) => text[key] !== undefined);

/** For versions that only added something: whether a video has it. One without it is saved the way it was before, so an older EversPass still opens it. */
const ADDED: Partial<Record<number, (timeline: Timeline) => boolean>> = {
  2: ({ tracks }) => tracks.some(({ kind }) => kind === 'effect'),
  3: (timeline) => [timeline, ...timeline.clips, ...(timeline.cameraSteps ?? []), ...(timeline.styledFrom ?? [])].some(hasSwap),
  4: ({ clips, styledFrom = [] }) => [...clips, ...styledFrom].some(hasOwnLook),
  5: ({ clips, styledFrom = [] }) => [...clips, ...styledFrom].some(({ text }) => text?.comeTime !== undefined || text?.awayTime !== undefined),
  6: ({ captions }) => Object.values(captions?.words ?? {}).some((words) => words.some(({ isLit, block, look }) => isLit || block || look)),
  7: ({ clips, styledFrom = [] }) => [...clips, ...styledFrom].some(({ text }) => text !== undefined && (text.accent !== undefined || isReadyTitle(text.design))),
  // Captions need fonts, which need this file, so it can't be read before it's used
  8: (timeline) => hasNewLook(timeline),
  // It only took something away, so an older EversPass opens every video without it
  9: () => false,
};

/** Goes up when an older EversPass couldn't open the video or file anymore. */
export const getVersion = (): number => STEPS.length + 1;

/** The oldest version that has everything in this video. */
export const getVersionFor = (timeline: Timeline): number => {
  let version = getVersion();
  while (ADDED[version]?.(timeline) === false) {
    version -= 1;
  }
  return version;
};

export class ProjectError extends Error {
  constructor(
    readonly problem: ProjectProblem,
    options?: ErrorOptions,
  ) {
    super(problem, options);
    this.name = 'ProjectError';
  }
}

type Saved = Pick<VideoProject, 'version' | 'timeline'>;

/** Videos from before there were versions have none. */
const getSavedVersion = ({ version = 1 }: Pick<Saved, 'version'>): number => version;

export const isNewer = (saved: Pick<Saved, 'version'>): boolean => getSavedVersion(saved) > getVersion();

/** The same video in the format of today. What is passed in stays as it was. */
export const convertProject = <T extends Saved>(saved: T): T => {
  const version = getSavedVersion(saved);
  if (isNewer(saved)) {
    throw new ProjectError('newer');
  }
  if (!Number.isInteger(version) || version < 1) {
    throw new ProjectError('broken');
  }
  if (version === getVersion()) {
    return { ...saved, version };
  }
  try {
    const timeline = STEPS.slice(version - 1).reduce((current, convert) => convert(current), structuredClone(saved.timeline));
    if (!Array.isArray(timeline.tracks) || !Array.isArray(timeline.clips)) {
      throw new TypeError('A step lost the tracks or clips');
    }
    return { ...saved, timeline, version: getVersion() };
  } catch (cause) {
    throw new ProjectError('broken', { cause });
  }
};
