import { clamp, range, sortedUniq } from 'lodash-es';
import { followValue } from './keyPoints';
import { canSoundAt } from './stretch';
import { changesSound, getLength, getSpeed, getTrack, isEffectBlock, getVideoClips, VIDEO_TRACK_ID } from './timeline';
import { toSeconds, toTicks, type Clip, type Timeline } from './types';

/** How loud the song stays while someone wants to hear a clip. */
export const UNDER_VOICE = 0.22;
/** How long the song takes to get quieter and to come back, in ticks. */
const DUCK = toTicks(0.35);

/** How many straight lines stand for the curve between two points. */
const BENDS = 10;

export interface LevelPoint {
  /** In ticks, on the timeline. */
  time: number;
  level: number;
}

/** Whether a clip makes any sound. Clips at another speed only do when someone wants that, and never when the speed keeps changing. */
export const isAudible = (timeline: Timeline, clip: Clip): boolean =>
  !clip.text && !isEffectBlock(clip) && !clip.isFrozen && !clip.ramp && (!changesSound(clip) || (clip.hasSpeedSound === true && canSoundAt(getSpeed(clip)))) && ((clip.volume ?? 1) > 0 || clip.keys?.volume?.some(({ value }) => value > 0) === true) && (clip.isHeard === true || !getTrack(timeline, clip.trackId)?.isMuted);

/** Songs and other sounds that were added, but not the sound of a clip. */
const isSong = (timeline: Timeline, clip: Clip): boolean => getTrack(timeline, clip.trackId)?.kind === 'music' && !clip.isSound;

/** Where the song has to be quiet. */
const getHeardParts = (timeline: Timeline): { from: number; to: number }[] =>
  timeline.clips.filter((clip) => clip.isHeard && !isSong(timeline, clip) && isAudible(timeline, clip)).map(({ start, duration }) => ({ from: start, to: start + duration }));

const ramp = (time: number, from: number, to: number): number => (to === from ? (time < from ? 0 : 1) : clamp((time - from) / (to - from), 0, 1));

/** How loud a clip is over time, as points with straight lines between them. */
export const getLevelPoints = (timeline: Timeline, clip: Clip): LevelPoint[] => {
  const { start, duration, volume = 1, fadeIn = 0, fadeOut = 0, tail = 0 } = clip;
  const end = start + duration;
  const length = getLength(timeline);
  const under = timeline.songUnder ?? UNDER_VOICE;
  const parts = isSong(timeline, clip) ? getHeardParts(timeline) : [];
  const [opening, ending] = [timeline.fadeIn ?? 0, timeline.fadeOut ?? 0];

  const louder = clip.keys?.volume;
  /** A curve, as short straight lines. */
  const bends = (louder ?? []).flatMap(({ at, ease }, index, all) => {
    const next = all[index + 1];
    const steps = !next ? [] : ease === 'even' ? [] : ease === 'hold' ? [next.at - 1] : range(1, BENDS).map((step) => at + ((next.at - at) * step) / BENDS);
    return [at, ...steps].map((point) => start + point);
  });

  const getLevel = (time: number): number => {
    const quiet = Math.max(0, ...parts.map(({ from, to }) => Math.min(ramp(time, from - DUCK, from), 1 - ramp(time, to, to + DUCK))));
    return (
      (louder?.length ? Math.max(0, followValue(louder, time - start, ({ value }) => value)) : volume) *
      (1 - quiet * (1 - under)) *
      (fadeIn > 0 ? ramp(time, start, start + fadeIn) : 1) *
      (fadeOut > 0 ? 1 - ramp(time, end - fadeOut, end) : 1) *
      (tail > 0 ? 1 - ramp(time, end, end + tail) : 1) *
      (opening > 0 ? ramp(time, 0, opening) : 1) *
      (ending > 0 ? 1 - ramp(time, length - ending, length) : 1)
    );
  };
  const corners = [
    start,
    end + tail,
    ...bends,
    ...(fadeIn > 0 ? [start + fadeIn] : []),
    ...(fadeOut > 0 ? [end - fadeOut] : []),
    ...(tail > 0 ? [end] : []),
    ...(opening > 0 ? [0, opening] : []),
    ...(ending > 0 ? [length - ending, length] : []),
    ...parts.flatMap(({ from, to }) => [from - DUCK, from, to, to + DUCK]),
  ].filter((time) => time >= start && time <= end + tail);
  return sortedUniq(corners.sort((a, b) => a - b)).map((time) => ({ time, level: getLevel(time) }));
};

export const isPlainLevel = (points: LevelPoint[]): boolean => points.every(({ level }) => level === 1);

/** Follows the points on a sound's clock. ToClock turns a time on the timeline, in seconds, into one there. */
export const followLevels = (gain: AudioParam, points: LevelPoint[], from: number, toClock: (seconds: number) => number): void => {
  const first = points.findLastIndex(({ time }) => time <= from);
  const [before, after] = [points[Math.max(0, first)], points[first + 1]];
  if (!before) {
    return;
  }
  const part = after && after.time > before.time ? clamp((from - before.time) / (after.time - before.time), 0, 1) : 0;
  gain.setValueAtTime(before.level + ((after?.level ?? before.level) - before.level) * part, Math.max(0, toClock(toSeconds(from))));
  points.slice(Math.max(0, first + 1)).forEach(({ time, level }) => gain.linearRampToValueAtTime(level, Math.max(0, toClock(toSeconds(time)))));
};

/** How bright the whole picture is, for coming in from black and going away. */
export const getLight = (timeline: Timeline, time: number): number => {
  const length = getLength(timeline);
  const [opening, ending] = [timeline.fadeIn ?? 0, timeline.fadeOut ?? 0];
  const clip = getVideoClips(timeline).find((item) => time >= item.start && time < item.start + item.duration);
  const own = clip ? (clip.fadeIn ? ramp(time, clip.start, clip.start + clip.fadeIn) : 1) * (clip.fadeOut ? 1 - ramp(time, clip.start + clip.duration - clip.fadeOut, clip.start + clip.duration) : 1) : 1;
  return own * (opening > 0 ? ramp(time, 0, opening) : 1) * (ending > 0 ? 1 - ramp(time, length - ending, length) : 1);
};

export const isMainClip = ({ trackId }: Clip): boolean => trackId === VIDEO_TRACK_ID;
