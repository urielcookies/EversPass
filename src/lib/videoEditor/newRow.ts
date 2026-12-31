import { getTrack, liftClip } from './timeline';
import type { Place, Timeline, TrackKind } from './types';

/** Kinds of clips that can get a row of their own while they are dragged. */
export type RowKind = 'layer' | 'text' | 'music';

/** Where an empty row would be among the others: over all of its kind, or under them. */
export const getRowIndex = (tracks: { kind: TrackKind }[], kind: RowKind, isBelow: boolean): number => {
  const last = tracks.findLastIndex((track) => track.kind === kind);
  if (isBelow && last >= 0) {
    return last + 1;
  }
  const first = tracks.findIndex((track) => track.kind === kind);
  const own = first < 0 ? tracks.findIndex((track) => track.kind !== 'text') : first;
  return kind === 'text' || own < 0 ? 0 : own;
};

/** Moves a clip to a new track under the others of its kind. */
export const liftBelow = (timeline: Timeline, id: string, start: number, place: Place): Timeline => {
  const next = liftClip(timeline, id, start, null, place);
  const track = getTrack(next, next.clips.find((clip) => clip.id === id)?.trackId ?? '');
  if (!track) {
    return next;
  }
  const others = next.tracks.filter((item) => item !== track);
  const last = others.findLastIndex(({ kind }) => kind === track.kind);
  return last < 0 ? next : { ...next, tracks: [...others.slice(0, last + 1), track, ...others.slice(last + 1)] };
};
