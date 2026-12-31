import { omit, pick, uniq } from 'lodash-es';
import { getTrack, updateClip } from './timeline';
import { getDesignOf } from './titles';
import type { Clip, Timeline, TitleText } from './types';

/** Everything that makes a title look the way it does, without its words and how it moves. */
const STYLE_KEYS = ['design', 'font', 'color', 'backing', 'background', 'outline', 'shadow', 'isBold', 'isItalic', 'isUnderlined', 'align'] as const satisfies readonly (keyof TitleText)[];

const isWritten = ({ text }: Clip): boolean => text !== undefined && !text.sticker;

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
  uniq([...clips.flatMap((clip) => (clip.text && isWritten(clip) ? [getDesignOf(clip.text).title.font] : [])), ...(captions?.font ? [captions.font] : [])]);
