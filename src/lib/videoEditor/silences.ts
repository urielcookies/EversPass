import { clamp, sortBy, sumBy } from 'lodash-es';
import { isAudible } from './levels';
import { shiftPoints } from './moves';
import { createId, getEnd, getLength, getMediaTime, getTrack, getVideoClips, isEffectBlock, MIN_DURATION, VIDEO_TRACK_ID, withDuration } from './timeline';
import { PEAKS_PER_SECOND, toTicks, type Clip, type Media, type Timeline } from './types';

/** A piece of time on the timeline, in ticks. */
export interface TimePart {
  from: number;
  to: number;
}

/** How soft something can be and still be more than silence, below the loudest parts of its own clip. In decibels. */
export const QUIET_LEVELS = { silence: 38, usual: 30, soft: 20 } as const;
export type QuietLevel = keyof typeof QUIET_LEVELS;

/** The sound of the video and the voices, or one file that plays next to it. */
export type SoundSource = 'video' | { mediaId: string };

interface SilenceOptions {
  source: SoundSource;
  /** Only in this part of the timeline. */
  within?: TimePart;
  level: QuietLevel;
  /** Shorter breaks belong to how someone talks. In seconds. */
  longerThan: number;
}

const STEP = toTicks(1 / PEAKS_PER_SECOND);
/** What stays before someone goes on and after someone stopped, so no word loses its edge. */
const BEFORE = toTicks(0.14);
const AFTER = toTicks(0.2);
/** A click or a bump this short is still silence. In steps. */
const CLICK = 2;
/** Background noise changes a little, so what counts as loud is always this much above it, and this much below the loudest. In decibels. */
const ABOVE_NOISE = 5;
const BELOW_LOUD = 9;
/** A clip that never gets louder than this has nothing to listen to. From 0 to 255. */
const SILENT = 3;

type Files = Record<string, Media | undefined>;

const toDecibels = (peak: number): number => 20 * Math.log10(Math.max(peak, 0.5) / 255);

const isSongFile = (timeline: Timeline, clip: Clip, byId: Files): boolean => getTrack(timeline, clip.trackId)?.kind === 'music' && !clip.isSound && !byId[clip.mediaId]?.isVoice;

/** Files next to the video that could be music or someone talking. Nobody can tell which without asking. */
export const getSoundFiles = (timeline: Timeline, byId: Files): string[] => [
  ...new Set(timeline.clips.filter((clip) => isSongFile(timeline, clip, byId) && isAudible(timeline, clip)).map(({ mediaId }) => mediaId)),
];

/** The clips that are listened to. */
const getHeard = (timeline: Timeline, source: SoundSource, byId: Files): Clip[] =>
  timeline.clips.filter(
    (clip) =>
      isAudible(timeline, clip) &&
      byId[clip.mediaId]?.hasSound === true &&
      (source === 'video' ? !isSongFile(timeline, clip, byId) : clip.mediaId === source.mediaId && isSongFile(timeline, clip, byId)),
  );

export const hasOwnSound = (timeline: Timeline, byId: Files): boolean => getHeard(timeline, 'video', byId).length > 0;

/** Whether everything that has to be listened to is ready for it. */
export const isHeardReady = (timeline: Timeline, source: SoundSource, byId: Files): boolean => getHeard(timeline, source, byId).every(({ mediaId }) => byId[mediaId]?.peaks !== undefined);

/** From how loud on a clip is more than quiet. It's 0 when it has no quiet parts, and null when it has no sound at all. */
const getEdge = (clip: Clip, peaks: Uint8Array, level: QuietLevel): number | null => {
  const [first, last] = [getMediaTime(clip, clip.start), getMediaTime(clip, getEnd(clip) - 1)].map((time) => Math.floor(time / STEP)).sort((a, b) => a - b);
  const sorted = peaks.slice(first, last + 1).sort();
  const at = (part: number): number => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * part))] ?? 0;
  const loud = at(0.95);
  if (loud <= SILENT) {
    return null;
  }
  const edge = Math.max(toDecibels(loud) - QUIET_LEVELS[level], toDecibels(at(0.05)) + ABOVE_NOISE);
  return edge > toDecibels(loud) - BELOW_LOUD ? 0 : 255 * 10 ** (edge / 20);
};

/** How loud the video is in small steps, for a picture of it. From 0 to 255. */
export const getLoudness = (timeline: Timeline, source: SoundSource, byId: Files): Uint8Array => {
  const result = new Uint8Array(Math.ceil(getLength(timeline) / STEP));
  for (const clip of getHeard(timeline, source, byId)) {
    const peaks = byId[clip.mediaId]?.peaks;
    for (let step = Math.ceil(clip.start / STEP); peaks && step < result.length && step * STEP < getEnd(clip); step += 1) {
      result[step] = Math.max(result[step], peaks[Math.floor(getMediaTime(clip, step * STEP) / STEP)] ?? 0);
    }
  }
  return result;
};

/** Cuts at the edge of a clip instead of leaving a tiny piece of it. */
const snap = (time: number, edges: number[]): number => edges.find((edge) => Math.abs(edge - time) < MIN_DURATION) ?? time;

/** The parts where nobody says anything, and nothing else that counts can be heard. In order. */
export const findSilences = (timeline: Timeline, byId: Files, { source, within, level, longerThan }: SilenceOptions): TimePart[] => {
  const length = getLength(timeline);
  const steps = Math.ceil(length / STEP);
  /** Nothing is there, it's quiet, or it isn't. */
  const states = new Uint8Array(steps);
  for (const clip of getHeard(timeline, source, byId)) {
    const peaks = byId[clip.mediaId]?.peaks;
    const edge = peaks ? getEdge(clip, peaks, level) : 0;
    if (edge === null) {
      continue;
    }
    for (let step = Math.ceil(clip.start / STEP); step < steps && step * STEP < getEnd(clip); step += 1) {
      const isLoud = !peaks || edge === 0 || (peaks[Math.floor(getMediaTime(clip, step * STEP) / STEP)] ?? 0) > edge;
      states[step] = Math.max(states[step], isLoud ? 2 : 1);
    }
  }
  for (let step = 0; step < steps; step += 1) {
    let end = step;
    while (states[end] === 2) {
      end += 1;
    }
    if (end > step && end - step <= CLICK && states[step - 1] === 1 && states[end] === 1) {
      states.fill(1, step, end);
    }
    step = Math.max(step, end - 1);
  }

  const edges = getVideoClips(timeline).flatMap((clip) => [clip.start, getEnd(clip)]);
  const whole = timeline.clips.filter((clip) => clip.trackId !== VIDEO_TRACK_ID && !isSongFile(timeline, clip, byId));
  const parts: TimePart[] = [];
  for (let step = 0; step < steps; step += 1) {
    if (states[step] !== 1) {
      continue;
    }
    let end = step;
    while (states[end] === 1) {
      end += 1;
    }
    const [from, to] = [step * STEP, Math.min(length, end * STEP)];
    if (to - from >= toTicks(longerThan)) {
      // At the very beginning and end there is nobody to leave room for
      const part = {
        from: snap(clamp(from === 0 ? 0 : from + AFTER, within?.from ?? 0, within?.to ?? length), edges),
        to: snap(clamp(to === length ? length : to - BEFORE, within?.from ?? 0, within?.to ?? length), edges),
      };
      // A title or a picture that is only there wouldn't be left at all
      const hasMore = whole.some((clip) => clip.start >= part.from - MIN_DURATION && getEnd(clip) <= part.to + MIN_DURATION);
      if (part.to - part.from >= MIN_DURATION && part.to - part.from < length && !hasMore) {
        parts.push(part);
      }
    }
    step = end;
  }
  return parts;
};

export const getPartsLength = (parts: TimePart[]): number => sumBy(parts, ({ from, to }) => to - from);

/** One piece of a clip, between two times. */
const takePiece = (clip: Clip, from: number, to: number): Clip => {
  const [isFirst, isLast] = [from <= clip.start, to >= getEnd(clip)];
  const { zoom } = clip;
  const zoomAt = (time: number): number => (zoom ? zoom.from + ((zoom.to - zoom.from) * (time - clip.start)) / clip.duration : 1);
  const later: Clip = isFirst
    ? clip
    : {
        ...shiftPoints(clip, from - clip.start),
        id: createId(),
        start: from,
        duration: getEnd(clip) - from,
        offset: clip.isReversed ? clip.offset : getMediaTime(clip, from),
        dissolve: undefined,
        transition: undefined,
        fadeIn: undefined,
      };
  return {
    ...withDuration(later, to - later.start),
    ...(!isLast && { fadeOut: undefined, tail: undefined }),
    ...(zoom && (!isFirst || !isLast) && { zoom: zoom.over ? (isFirst ? zoom : undefined) : { ...zoom, from: zoomAt(from), to: zoomAt(to) } }),
  };
};

/**
 * Takes parts out of the video. What belongs to it, like titles, voices and pictures on top, moves with it.
 * Songs go on as if nothing happened, except for the one that was listened to.
 */
export const cutParts = (timeline: Timeline, parts: TimePart[], source: SoundSource, byId: Files): Timeline => {
  const cuts = sortBy(parts, 'from');
  if (cuts.length === 0) {
    return timeline;
  }
  const move = (time: number): number => time - sumBy(cuts, ({ from, to }) => clamp(time, from, to) - from);
  const clips = timeline.clips.flatMap((clip) => {
    const stays = getTrack(timeline, clip.trackId)?.isLocked === true || (isSongFile(timeline, clip, byId) && (source === 'video' || clip.mediaId !== source.mediaId));
    if (stays) {
      return [clip];
    }
    if (clip.text || isEffectBlock(clip)) {
      // It comes in and goes away only once, so it stays in one piece
      return [{ ...clip, start: move(clip.start), duration: Math.max(MIN_DURATION, move(getEnd(clip)) - move(clip.start)) }];
    }
    const inside = cuts.filter(({ from, to }) => to > clip.start && from < getEnd(clip));
    const starts = [clip.start, ...inside.map(({ to }) => to)];
    const ends = [...inside.map(({ from }) => from), getEnd(clip)];
    return starts.flatMap((from, index) => (ends[index] - from >= MIN_DURATION ? [takePiece(clip, from, ends[index])] : [])).map((piece) => ({ ...piece, start: move(piece.start) }));
  });
  return { ...timeline, clips };
};
