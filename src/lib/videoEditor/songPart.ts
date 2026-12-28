import { clamp, maxBy, mean, minBy, range } from 'lodash-es';
import { getSongPieces } from './songCuts';
import { getLength, getVideoClips } from './timeline';
import { PEAKS_PER_SECOND, toSeconds, toTicks, type Clip, type Media, type Timeline } from './types';

const FADE_OUT = toTicks(2);
/** An end this close to the song's own end needs no fade. */
const NEARLY_ALL = toTicks(0.5);
/** A part is only calm when it's this much quieter than the whole song. */
const CALM_PART = 0.8;
/** And only loud, or a real jump, when it stands out by this much of how loud the whole song is. */
const LOUD_PART = 0.05;
const REAL_JUMP = 0.12;

/** Where bars begin, in seconds into the song. */
export const getBars = ({ beats }: Media): number[] => (beats?.isClear ? beats.times.filter((_, index) => index >= beats.firstBar && (index - beats.firstBar) % 4 === 0) : []);

/** How long the part can be, from the song's first moment on the timeline to the end of the video. */
export const getPartLength = (timeline: Timeline, songId: string, song: Media): number => {
  const pieces = getSongPieces(timeline, songId);
  const [first] = pieces;
  const next = Math.min(Infinity, ...timeline.clips.filter(({ trackId, id, start }) => trackId === first?.trackId && !pieces.some((piece) => piece.id === id) && start > first.start).map(({ start }) => start));
  const room = getVideoClips(timeline).length > 0 ? getLength(timeline) - (first?.start ?? 0) : song.duration;
  return Math.min(song.duration, Math.max(toTicks(1), Math.min(room, next - (first?.start ?? 0))));
};

/** Plays another part of a song at the same place, as one piece. */
export const setSongPart = (timeline: Timeline, songId: string, song: Media, offset: number): Timeline => {
  const pieces = getSongPieces(timeline, songId);
  const [first] = pieces;
  if (!first) {
    return timeline;
  }
  const from = Math.round(clamp(offset, 0, song.duration - toTicks(1)));
  const duration = Math.min(song.duration - from, getPartLength(timeline, songId, song));
  const isCut = from + duration < song.duration - NEARLY_ALL;
  const piece: Clip = { ...first, offset: from, duration, tail: undefined, fadeIn: undefined, fadeOut: pieces[pieces.length - 1].fadeOut ?? (isCut ? Math.min(FADE_OUT, duration / 3) : undefined) };
  return { ...timeline, clips: [...timeline.clips.filter(({ id }) => !pieces.some((old) => old.id === id)), piece] };
};

export interface SongSpots {
  /** Where it suddenly gets louder, like a chorus. */
  rise: number | null;
  /** The loudest part of this length. */
  loudest: number | null;
  /** The quietest part of this length, away from how it begins and ends. */
  calm: number | null;
}

/** Good places to begin, in seconds, as far as how loud it is can say that. */
export const findSpots = (song: Media, length: number): SongSpots => {
  const { peaks } = song;
  const bars = getBars(song);
  const last = toSeconds(song.duration) - Math.min(length, toSeconds(song.duration) * 0.5);
  if (!peaks || bars.length < 8) {
    return { rise: null, loudest: null, calm: null };
  }
  const loud = (from: number, to: number) => mean(Array.from(peaks.subarray(Math.max(0, Math.floor(from * PEAKS_PER_SECOND)), Math.max(1, Math.floor(to * PEAKS_PER_SECOND))))) || 0;
  const gap = (bars[bars.length - 1] - bars[0]) / (bars.length - 1);
  const starts = bars.filter((time) => time <= last);
  const usual = loud(0, toSeconds(song.duration));
  const getJump = (time: number) => loud(time, time + gap * 4) - loud(time - gap * 2, time);
  const rise = maxBy(starts.filter((time) => time > gap * 2), getJump);
  const hasRise = rise !== undefined && getJump(rise) > usual * REAL_JUMP;
  // Songs often fade in and out, and nobody means that
  const heard = Math.min(length, 30);
  const calm = minBy(
    starts.filter((time) => time >= heard / 2 && time <= toSeconds(song.duration) - length - heard / 2),
    (time) => loud(time, time + heard),
  );
  const isCalm = calm !== undefined && loud(calm, calm + heard) < usual * CALM_PART;
  const loudest = maxBy(starts, (time) => loud(time, time + heard));
  const isLoud = loudest !== undefined && loud(loudest, loudest + heard) > usual * (1 + LOUD_PART);
  return { rise: hasRise ? rise : null, loudest: isLoud ? loudest : null, calm: isCalm ? calm : null };
};

export const snapToBar = (seconds: number, bars: number[], reach: number): number => {
  const near = minBy(bars, (time) => Math.abs(time - seconds));
  return near !== undefined && Math.abs(near - seconds) <= reach ? near : seconds;
};

/** How loud a song is in this many even steps, from 0 to 1. Its loudest step is always 1, so quiet parts are easy to see. */
export const getOutline = (peaks: Uint8Array | undefined, steps: number): number[] => {
  const levels = range(steps).map((step) => {
    const part = peaks?.subarray(Math.floor((step / steps) * peaks.length), Math.max(1, Math.floor(((step + 1) / steps) * peaks.length)));
    return part?.length ? (part.reduce((sum, value) => sum + value, 0) / part.length) ** 1.6 : 0;
  });
  const most = Math.max(1, ...levels);
  return levels.map((level) => level / most);
};
