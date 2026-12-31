import { omit, pick, uniq } from 'lodash-es';
import { READY_TITLES, type ReadyTitle } from './readyTitles';
import { getTrack, updateClip } from './timeline';
import { getDesignOf } from './titles';
import type { Clip, Timeline, TitleText } from './types';

/** Everything that makes a title look the way it does, without its words and how it moves. */
const STYLE_KEYS = ['design', 'font', 'color', 'accent', 'backing', 'background', 'outline', 'shadow', 'isBold', 'isItalic', 'isUnderlined', 'align'] as const satisfies readonly (keyof TitleText)[];

const isWritten = ({ text }: Clip): boolean => text !== undefined && !text.sticker;

type Words = Pick<TitleText, 'title' | 'subtitle'>;

/** A finished title with someone's own words. Its sample words only show where there are none, or where they are still those of another one. */
export const chooseReady = (words: Words, ready: ReadyTitle, getSample: (ready: ReadyTitle) => Words): TitleText => {
  const samples = READY_TITLES.map(getSample);
  const sample = getSample(ready);
  const isNew = !words.title.trim() || samples.some(({ title }) => title === words.title);
  const isNewSecond = words.subtitle.trim() ? samples.some(({ subtitle }) => subtitle === words.subtitle) : isNew;
  return { title: isNew ? sample.title : words.title, subtitle: isNewSecond ? sample.subtitle : words.subtitle, design: ready.id, color: ready.color };
};

/** What a finished title decides itself, so nothing of the look before stays. */
export const FRESH_LOOK = { font: undefined, accent: undefined, backing: undefined, background: undefined, outline: undefined, shadow: undefined, isBold: undefined, isItalic: undefined, isUnderlined: undefined, align: undefined, motion: undefined, away: undefined, comeTime: undefined, awayTime: undefined, template: undefined } satisfies Partial<TitleText>;

/** The titles that would change if all of them looked like this one. Locked rows stay the way they are. */
export const getOtherTitles = (timeline: Timeline, { id }: Clip): Clip[] => timeline.clips.filter((clip) => clip.id !== id && isWritten(clip) && !getTrack(timeline, clip.trackId)?.isLocked);

/** Gives all titles the look and size of one, and leaves their words, places and movement. */
export const applyToAll = (timeline: Timeline, from: Clip): Timeline => {
  const { text, place } = from;
  if (!text || !place) {
    return timeline;
  }
  return getOtherTitles(timeline, from).reduce(
    (current, clip) =>
      updateClip(current, clip.id, {
        text: { ...omit(clip.text!, STYLE_KEYS), ...pick(text, STYLE_KEYS) },
        // One that goes along points has its size there
        ...(clip.place && !clip.points?.length && { place: { ...clip.place, size: place.size } }),
      }),
    timeline,
  );
};

/** The fonts that show somewhere in this video. */
export const getUsedFonts = ({ clips, captions }: Timeline): string[] =>
  uniq([...clips.flatMap((clip) => (clip.text && isWritten(clip) ? [getDesignOf(clip.text).title.font] : [])), ...[captions, ...Object.values(captions?.words ?? {}).flatMap((words) => words.map(({ look }) => look))].flatMap((look) => (look?.font ? [look.font] : []))]);
