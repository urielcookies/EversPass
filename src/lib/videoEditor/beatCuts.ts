import { findLast, maxBy, minBy, pick, range } from 'lodash-es';
import { shiftPoints } from './moves';
import { getLongest, getMediaLength, getSpan, getTrack, getVideoClips, MIN_DURATION, setVideos, withDuration, type VideoPart } from './timeline';
import { toTicks, type Media, type Timeline } from './types';

type MediaById = Record<string, Media | undefined>;

/** A beat on the timeline. */
export interface BeatMark {
  time: number;
  /** Counts from the start of a bar, so every fourth one is another start. */
  count: number;
}

const BEATS_PER_BAR = 4;
export const startsBar = ({ count }: BeatMark): boolean => count % BEATS_PER_BAR === 0;

/** Keep moves the cuts there are. The others give every clip the same number of beats. */
export const PACES = ['keep', 'slow', 'medium', 'fast'] as const;
export type Pace = (typeof PACES)[number];
const BEATS_PER_CLIP: Record<Exclude<Pace, 'keep'>, number> = { slow: 8, medium: 4, fast: 2 };

/** Shorter than this, a clip is only a flash. */
const SHORTEST_CLIP = Math.max(MIN_DURATION, toTicks(0.25));
/** Taps this close to a beat were meant for it. */
const TAP_REACH = toTicks(0.12);

/** Where the song's beats are. When songs overlap, the first one counts. */
export const getBeatMarks = (timeline: Timeline, byId: MediaById): BeatMark[] => {
  const songs = timeline.clips
    .filter(({ mediaId, trackId }) => byId[mediaId]?.kind === 'music' && byId[mediaId]?.beats?.isClear && !getTrack(timeline, trackId)?.isMuted)
    .sort((a, b) => a.start - b.start);
  let from = 0;
  return songs.flatMap(({ mediaId, start, offset, duration }) => {
    const { times = [], firstBar = 0 } = byId[mediaId]?.beats ?? {};
    const marks = times
      .map((seconds, index) => ({ time: start + toTicks(seconds) - offset, count: index - firstBar }))
      .filter(({ time }) => time >= Math.max(from, start) && time < start + duration);
    from = Math.max(from, start + duration);
    return marks;
  });
};

/** Moves every cut to a beat. Clips keep their order and where they begin, and never get longer than their file. */
export const matchCuts = (timeline: Timeline, marks: BeatMark[], byId: MediaById, pace: Pace): Timeline => {
  const beats = pace === 'keep' ? 1 : BEATS_PER_CLIP[pace];
  const wanted = marks.filter(({ count }) => count % beats === 0);
  let start = 0;
  let previous = 0;
  const parts = getVideoClips(timeline).map((clip): VideoPart => {
    const longest = getLongest(clip, getMediaLength(byId[clip.mediaId])) || clip.duration;
    const fits = ({ time }: BeatMark) => time >= start + SHORTEST_CLIP && time <= start + longest;
    const usual = start + (pace === 'keep' ? clip.duration : previous || clip.duration);
    const end =
      pace === 'keep'
        ? minBy(wanted.filter(fits), ({ time }) => Math.abs(time - (clip.start + clip.duration)))
        : // The next one can come right away when a clip begins just before it
          (wanted.find((mark) => fits(mark) && mark.time - start >= getTypicalGap(marks) * beats * 0.6) ?? findLast(marks, fits));
    const duration = end ? end.time - start : Math.min(longest, usual - start);
    start += duration;
    previous = duration;
    return withDuration(clip, duration);
  });
  return setVideos(timeline, parts);
};

const getTypicalGap = (marks: BeatMark[]): number => {
  const gaps = range(1, Math.min(marks.length, 9)).map((index) => marks[index].time - marks[index - 1].time);
  return gaps.sort((a, b) => a - b)[Math.floor(gaps.length / 2)] ?? 0;
};

/** Moves taps to the beats they were meant for. */
export const snapTaps = (taps: number[], marks: BeatMark[]): number[] =>
  taps.map((tap) => {
    const nearest = minBy(marks, ({ time }) => Math.abs(time - tap));
    return nearest && Math.abs(nearest.time - tap) <= TAP_REACH ? nearest.time : tap;
  });

/**
 * Fills the time between cuts with clips, one after another. When they run out, it goes on with
 * the parts that weren't used yet. It ends early when nothing is left.
 */
export const fillCuts = (timeline: Timeline, sources: VideoPart[], cuts: number[]): Timeline => {
  const left = sources.map((part) => ({ ...part }));
  const parts: VideoPart[] = [];
  let next = 0;
  let start = 0;
  for (const cut of cuts) {
    const length = cut - start;
    if (length < SHORTEST_CLIP) {
      continue;
    }
    const inOrder = range(left.length).map((step) => left[(next + step) % left.length]);
    const source = inOrder.find(({ duration }) => duration >= length) ?? maxBy(inOrder, 'duration');
    if (!source || source.duration < SHORTEST_CLIP) {
      break;
    }
    const duration = Math.min(length, source.duration);
    parts.push(withDuration(source, duration));
    source.offset += source.isReversed ? 0 : getSpan({ ...source, duration });
    Object.assign(source, pick(shiftPoints(source, duration), ['points', 'keys']));
    source.duration -= duration;
    next = left.indexOf(source) + 1;
    start += duration;
  }
  return parts.length > 0 ? setVideos(timeline, parts) : timeline;
};
