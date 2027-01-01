import { sumBy } from 'lodash-es';
import { shiftKeys } from './keyPoints';
import type { SongPlan } from './shortenSong';
import { createId } from './timeline';
import { toTicks, type Clip, type Timeline } from './types';

/** Both sides of a join play together for this long. In ticks. */
const BLEND = toTicks(0.05);
export const FADE_OUT = toTicks(2);

/** Every piece of one song, in order. A song that was made shorter has more than one. */
export const getSongPieces = (timeline: Timeline, songId: string): Clip[] => {
  const song = timeline.clips.find(({ id }) => id === songId);
  return song ? timeline.clips.filter(({ mediaId, trackId }) => mediaId === song.mediaId && trackId === song.trackId).sort((a, b) => a.start - b.start) : [];
};

const replacePieces = (timeline: Timeline, old: Clip[], pieces: Clip[]): Timeline => ({
  ...timeline,
  clips: [...timeline.clips.filter(({ id }) => !old.some((piece) => piece.id === id)), ...pieces],
});

/** Puts the song back together with the joins of a plan. */
export const joinSong = (timeline: Timeline, songId: string, songLength: number, { joins }: SongPlan): { timeline: Timeline; times: number[] } => {
  const old = getSongPieces(timeline, songId);
  const [first] = old;
  const edges = [0, ...joins.flatMap(({ from, to }) => [toTicks(from), toTicks(to)]), songLength];
  let start = first.start;
  const pieces = joins.concat({ from: 0, to: 0 }).map((_, index): Clip => {
    const [offset, end] = [edges[index * 2], edges[index * 2 + 1]];
    const isLast = index === joins.length;
    const piece: Clip = {
      ...first,
      id: index === 0 ? first.id : createId(),
      start,
      offset,
      duration: end - offset,
      tail: isLast ? undefined : BLEND,
      fadeIn: index === 0 ? undefined : BLEND,
      fadeOut: undefined,
    };
    start += piece.duration;
    return shiftKeys(piece, piece.start - first.start);
  });
  return { timeline: replacePieces(timeline, old, pieces), times: pieces.slice(1).map((piece) => piece.start) };
};

/** For songs without a clean place to cut: they end early and fade out. */
export const endSongEarly = (timeline: Timeline, songId: string, length: number): Timeline => {
  const old = getSongPieces(timeline, songId);
  const [first] = old;
  return replacePieces(timeline, old, [{ ...first, offset: 0, duration: length, tail: undefined, fadeIn: undefined, fadeOut: Math.min(FADE_OUT, length / 3) }]);
};

export const getSongLength = (pieces: Clip[]): number => sumBy(pieces, 'duration');
