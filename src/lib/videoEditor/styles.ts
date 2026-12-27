import { clamp, countBy, maxBy, mean, range } from 'lodash-es';
import { getBeatMarks, type BeatMark } from './beatCuts';
import { addTitle, getLength, getMediaLength, getSpeed, getTrack, getVideoClips, setVideos, updateTrack, VIDEO_TRACK_ID, type VideoPart } from './timeline';
import { isSongFile, PEAKS_PER_SECOND, toSeconds, toTicks, type Clip, type Media, type Place, type Shape, type Timeline, type TitleText } from './types';

type MediaById = Record<string, Media | undefined>;

const LEVELS = ['calm', 'middle', 'loud'] as const;
type Level = (typeof LEVELS)[number];

/** A recipe for a whole video. Everything in it is a plain value, so people can change it and save their own. */
export interface VideoStyle {
  id: string;
  name: string;
  hint: string;
  /** How many beats a shot lasts, in the calm, middle and loud parts of the song. */
  beats: Record<Level, number>;
  /** For the shots before the song really begins, or null to start like the rest. */
  openingBeats: number | null;
  lastBeats: number;
  /** Soft blends between shots in the calm parts, in seconds. */
  dissolve: number;
  /** How much closer calm shots get while they last. */
  slowZoom: number;
  /** A quick zoom on the beat in the loud parts. */
  punch: number;
  look: string | null;
  strength: number;
  title: string;
  /** Whether the title waits for the moment the song takes off. */
  waitsForSong: boolean;
  /** Begins the song just before it takes off, for videos that are too short for a slow start. */
  skipsIntro: boolean;
  /** In seconds. */
  fadeIn: number;
  fadeOut: number;
}

export const VIDEO_STYLES: VideoStyle[] = [
  {
    id: 'highlights',
    name: 'Highlight reel',
    hint: 'Quick cuts and lots of energy',
    beats: { calm: 2, middle: 2, loud: 1 },
    openingBeats: null, lastBeats: 4, dissolve: 0, slowZoom: 0.05, punch: 0.12,
    look: 'bright', strength: 0.8, title: 'bold', waitsForSong: false, skipsIntro: true, fadeIn: 0, fadeOut: 0.6,
  },
  {
    id: 'travel',
    name: 'Travel film',
    hint: 'Starts calm, takes off with the song',
    beats: { calm: 8, middle: 4, loud: 2 },
    openingBeats: 8, lastBeats: 12, dissolve: 0.5, slowZoom: 0.06, punch: 0.06,
    look: 'golden', strength: 0.7, title: 'wide', waitsForSong: true, skipsIntro: false, fadeIn: 1, fadeOut: 2,
  },
  {
    id: 'family',
    name: 'Family memories',
    hint: 'Warm, soft and unhurried',
    beats: { calm: 8, middle: 6, loud: 4 },
    openingBeats: 8, lastBeats: 12, dissolve: 0.6, slowZoom: 0.07, punch: 0,
    look: 'soft', strength: 0.75, title: 'handwritten', waitsForSong: false, skipsIntro: false, fadeIn: 1, fadeOut: 2.5,
  },
  {
    id: 'day',
    name: 'Day in my life',
    hint: 'A relaxed vlog with small labels',
    beats: { calm: 8, middle: 4, loud: 4 },
    openingBeats: null, lastBeats: 8, dissolve: 0, slowZoom: 0.04, punch: 0,
    look: 'clean', strength: 0.9, title: 'label', waitsForSong: false, skipsIntro: false, fadeIn: 0.3, fadeOut: 1,
  },
  {
    id: 'celebration',
    name: 'Celebration',
    hint: 'Birthdays, weddings and parties',
    beats: { calm: 8, middle: 4, loud: 2 },
    openingBeats: 8, lastBeats: 12, dissolve: 0.5, slowZoom: 0.06, punch: 0.05,
    look: 'clean', strength: 0.8, title: 'elegant', waitsForSong: false, skipsIntro: false, fadeIn: 0.8, fadeOut: 2,
  },
];

/** Without a clear song, shots still need a rhythm. In ticks. */
const QUIET_BEAT = toTicks(0.5);
const LONGEST_WITHOUT_SONG = toTicks(600);
const TITLE_SECONDS = 4;
const MOST_UNUSED_START = toTicks(0.4);

interface Song {
  marks: BeatMark[];
  gap: number;
  end: number;
  getLevel: (time: number) => Level;
  /** Where it takes off, or null when it never does. */
  start: number | null;
}

/** How loud the song is, from one bar to the next. */
const readSong = (timeline: Timeline, byId: MediaById): Song => {
  const marks = getBeatMarks(timeline, byId);
  const songs = timeline.clips.filter(({ mediaId, trackId }) => isSongFile(byId[mediaId]) && !getTrack(timeline, trackId)?.isMuted);
  const end = Math.max(0, ...songs.map(({ start, duration }) => start + duration));
  if (marks.length < 9) {
    const count = Math.ceil((end || LONGEST_WITHOUT_SONG) / QUIET_BEAT);
    return { marks: range(1, count).map((index) => ({ time: index * QUIET_BEAT, count: index })), gap: QUIET_BEAT, end: end || LONGEST_WITHOUT_SONG, getLevel: () => 'middle', start: null };
  }
  const gap = (marks[marks.length - 1].time - marks[0].time) / (marks.length - 1);
  const loudAt = (from: number, to: number): number => {
    const song = songs.find(({ start, duration }) => from >= start && from < start + duration);
    const peaks = song && byId[song.mediaId]?.peaks;
    if (!song || !peaks) {
      return 0;
    }
    const first = Math.floor(toSeconds(from - song.start + song.offset) * PEAKS_PER_SECOND);
    return mean(Array.from(peaks.subarray(first, first + Math.max(1, Math.round(toSeconds(to - from) * PEAKS_PER_SECOND))))) || 0;
  };
  const bar = gap * 4;
  const bars = range(0, Math.ceil(end / bar)).map((index) => mean(range(-1, 3).map((near) => loudAt(Math.max(0, (index + near) * bar), Math.max(0, (index + near + 1) * bar)))));
  const sorted = [...bars].sort((a, b) => a - b);
  const [low, high] = [sorted[Math.floor(sorted.length * 0.35)] ?? 0, sorted[Math.floor(sorted.length * 0.6)] ?? 0];
  // A song that is about as loud from start to end has no calm part
  const isFlat = high - low < high * 0.08;
  const getLevel = (time: number): Level => {
    const loudness = bars[clamp(Math.floor(time / bar), 0, bars.length - 1)] ?? 0;
    return isFlat ? 'middle' : loudness <= low ? 'calm' : loudness >= high ? 'loud' : 'middle';
  };
  // The biggest step up near the beginning is where it takes off
  const steps = range(1, Math.min(bars.length - 1, Math.ceil(Math.min(end * 0.4, toTicks(45)) / bar))).map((index) => {
    const [before, after] = [loudAt((index - 1) * bar, index * bar), loudAt(index * bar, (index + 1) * bar)];
    return { time: index * bar, rise: after - before };
  });
  const top = maxBy(steps, 'rise');
  const start = top && top.rise > high * 0.12 ? (marks.reduce((near, mark) => (Math.abs(mark.time - top.time) < Math.abs(near.time - top.time) && mark.count % 4 === 0 ? mark : near)).time) : null;
  return { marks, gap, end, getLevel, start };
};

export interface StyleOptions {
  title: string;
  subtitle: string;
  /** 2 cuts twice as often, and 0.5 half as often. */
  pace: number;
  /** Where a title goes. It has to be measured, which only works on a page. */
  placeTitle?: (text: TitleText, shape: Shape) => Place;
}

export interface StyledVideo {
  timeline: Timeline;
  /** Clips the song was too short for. */
  unused: number;
}

/** How many beats a shot gets, always a number that fits in bars. */
const fitBeats = (beats: number, pace: number): number => {
  const wanted = beats / pace;
  return [1, 2, 4, 6, 8, 12, 16].reduce((near, item) => (Math.abs(item - wanted) < Math.abs(near - wanted) ? item : near));
};

/** Puts the shots in the time there is. Later tries go faster, so more of them fit. */
const placeShots = (sources: VideoPart[], byId: MediaById, style: VideoStyle, song: Song, pace: number): VideoPart[] => {
  const parts: VideoPart[] = [];
  let start = 0;
  for (const [index, source] of sources.entries()) {
    const isLast = index === sources.length - 1;
    const isOpening = style.openingBeats !== null && song.start !== null && start < song.start - song.gap;
    const level = song.getLevel(start);
    const beats = isLast ? style.lastBeats : fitBeats(isOpening ? (style.openingBeats ?? 4) : style.beats[level], pace);
    const isPhoto = byId[source.mediaId]?.kind === 'picture' || source.isFrozen === true;
    const speed = getSpeed(source);
    const room = isPhoto ? Infinity : source.duration;
    const wanted = start + beats * song.gap;
    const limit = Math.min(start + room, song.end);
    // On a bar when there's time for one, and never past the moment the song takes off
    const stop = isOpening && song.start !== null && wanted > song.start - song.gap ? song.start : null;
    const every = Math.min(4, beats);
    const fitting = song.marks.filter(({ time }) => time > start + song.gap * 0.6 && time <= limit);
    const onBar = fitting.filter(({ count }) => count % every === 0);
    const nearest = (marks: BeatMark[]) => marks.reduce<BeatMark | undefined>((near, mark) => (!near || Math.abs(mark.time - wanted) < Math.abs(near.time - wanted) ? mark : near), undefined);
    const end = stop !== null && stop <= limit ? stop : (nearest(onBar) ?? nearest(fitting))?.time ?? limit;
    const duration = end - start;
    if (duration < song.gap * 0.5) {
      break;
    }
    // People start and stop the camera with a shake, so whole clips begin a little later when there's room
    const spare = isPhoto ? 0 : Math.min(MOST_UNUSED_START, Math.max(0, source.duration - duration) / 2);
    const isCalm = level === 'calm' || isOpening || isPhoto || isLast;
    const zoom =
      isCalm && style.slowZoom > 0
        ? index % 2 === 0
          ? { from: 1, to: 1 + style.slowZoom }
          : { from: 1 + style.slowZoom, to: 1 }
        : level === 'loud' && style.punch > 0 && index % 2 === 0
          ? { from: 1 + style.punch, to: 1, over: toTicks(0.35) }
          : undefined;
    parts.push({
      ...source,
      offset: source.offset + Math.round(spare * speed),
      duration,
      zoom,
      points: undefined,
      move: undefined,
      dissolve: index > 0 && style.dissolve > 0 && isCalm && !(song.start !== null && Math.abs(start - song.start) < song.gap) ? toTicks(style.dissolve) : undefined,
    });
    start = end;
    if (start >= song.end - song.gap) {
      break;
    }
  }
  return parts;
};

/** Puts the song back where it was, and then maybe right before it takes off. */
const moveSong = (timeline: Timeline, byId: MediaById, skipsIntro: boolean): Timeline => {
  const { styledSong, ...rest } = timeline;
  const restored: Timeline = { ...rest, clips: timeline.clips.map((clip) => (clip.id === styledSong?.id ? { ...clip, ...styledSong } : clip)) };
  const song = restored.clips.filter(({ mediaId }) => isSongFile(byId[mediaId])).sort((a, b) => a.start - b.start)[0];
  if (!skipsIntro || !song || song.start > 0) {
    return restored;
  }
  const { start, gap } = readSong(restored, byId);
  const skipped = start === null ? 0 : Math.round(start - gap * 4);
  if (skipped <= 0) {
    return restored;
  }
  return {
    ...restored,
    styledSong: { id: song.id, offset: song.offset, duration: song.duration },
    clips: restored.clips.map((clip) => (clip.id === song.id ? { ...clip, offset: clip.offset + skipped, duration: clip.duration - skipped } : clip)),
  };
};

/** Makes a first version of the whole video. Clips keep their order, because only people know what's in them. */
export const applyStyle = (before: Timeline, sources: VideoPart[], byId: MediaById, style: VideoStyle, { title, subtitle, pace, placeTitle }: StyleOptions): StyledVideo => {
  const timeline = moveSong(before, byId, style.skipsIntro);
  const song = readSong(timeline, byId);
  const tries = [pace, pace * 2, pace * 4].map((speed) => placeShots(sources, byId, style, song, speed));
  const parts = tries.find(({ length }) => length === sources.length) ?? maxBy(tries, 'length') ?? [];
  const hasSong = timeline.clips.some(({ mediaId }) => isSongFile(byId[mediaId]));
  const clean: Timeline = { ...timeline, clips: timeline.clips.filter(({ isFromStyle }) => !isFromStyle) };
  let next = setVideos(clean, parts);
  next = {
    ...next,
    styledFrom: sources,
    look: style.look ? { id: style.look, strength: style.strength } : undefined,
    fadeIn: toTicks(style.fadeIn) || undefined,
    fadeOut: toTicks(style.fadeOut) || undefined,
  };
  if (hasSong) {
    next = updateTrack(next, VIDEO_TRACK_ID, { isMuted: true });
  }
  if (title.trim() || subtitle.trim()) {
    const canWait = song.start !== null && song.start + toTicks(2) < getLength(next);
    const start = style.waitsForSong && song.start !== null && canWait ? song.start : Math.min(toTicks(0.4), getLength(next) / 4);
    const duration = Math.min(toTicks(TITLE_SECONDS), getLength(next) - start);
    const text: TitleText = { title: title.trim(), subtitle: subtitle.trim(), design: style.title, color: '#ffffff' };
    const added = addTitle(next, text, start, duration, placeTitle?.(text, next.shape));
    next = { ...added.timeline, clips: added.timeline.clips.map((clip) => (clip.id === added.newId ? { ...clip, isFromStyle: true } : clip)) };
  }
  return { timeline: next, unused: sources.length - parts.length };
};

const getMiddle = (values: number[]): number | undefined => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const getMostUsed = (values: string[]): string | undefined => maxBy(Object.entries(countBy(values)), ([, count]) => count)?.[0];

/** Learns the rhythm, title, fades and look of a video, so another one can have them too. */
export const learnStyle = (timeline: Timeline, byId: MediaById, name: string, id: string): VideoStyle => {
  const song = readSong(timeline, byId);
  const clips = getVideoClips(timeline);
  const toBeats = (clip: Clip) => clip.duration / song.gap;
  const usual = getMiddle(clips.map(toBeats)) ?? 4;
  const inner = clips.slice(0, -1);
  const forLevel = (level: Level) => fitBeats(getMiddle(inner.filter(({ start }) => song.getLevel(start) === level).map(toBeats)) ?? usual, 1);
  const before = inner.filter(({ start }) => song.start !== null && start < song.start - song.gap);
  const slow = clips.flatMap(({ zoom }) => (zoom && !zoom.over ? [Math.abs(zoom.to - zoom.from)] : []));
  const quick = clips.flatMap(({ zoom }) => (zoom?.over ? [Math.abs(zoom.to - zoom.from)] : []));
  const blends = clips.flatMap(({ dissolve }) => (dissolve ? [toSeconds(dissolve)] : []));
  const titles = timeline.clips.filter(({ text }) => text);
  const lookIds = clips.flatMap(({ look }) => (look ? [look.id] : []));
  return {
    id,
    name,
    hint: '',
    beats: { calm: forLevel('calm'), middle: forLevel('middle'), loud: forLevel('loud') },
    openingBeats: before.length > 0 ? fitBeats(getMiddle(before.map(toBeats)) ?? usual, 1) : null,
    lastBeats: fitBeats(toBeats(clips[clips.length - 1]), 1),
    // Only when it's a habit, and not one single blend
    dissolve: blends.length > clips.length / 6 ? (getMiddle(blends) ?? 0) : 0,
    slowZoom: slow.length > clips.length / 6 ? (getMiddle(slow) ?? 0) : 0,
    punch: quick.length > clips.length / 8 ? (getMiddle(quick) ?? 0) : 0,
    look: timeline.look?.id ?? getMostUsed(lookIds) ?? null,
    strength: timeline.look?.strength ?? 1,
    title: titles[0]?.text?.design ?? 'wide',
    waitsForSong: song.start !== null && titles.some(({ start }) => Math.abs(start - (song.start ?? 0)) < song.gap * 2),
    skipsIntro: timeline.styledSong !== undefined,
    fadeIn: toSeconds(timeline.fadeIn ?? 0),
    fadeOut: toSeconds(timeline.fadeOut ?? 0),
  };
};

const STYLES_KEY = 'everspass-video-styles';

export const readMyStyles = (): VideoStyle[] => {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STYLES_KEY) ?? '[]');
    return Array.isArray(saved) ? (saved as VideoStyle[]) : [];
  } catch {
    return [];
  }
};

/** Says whether this browser kept them. */
export const saveMyStyles = (styles: VideoStyle[]): boolean => {
  try {
    localStorage.setItem(STYLES_KEY, JSON.stringify(styles));
    return true;
  } catch {
    return false;
  }
};

/** What a style works with: the clips as they were before the last one, or as they are now. */
export const getStyleSources = (timeline: Timeline, byId: MediaById): VideoPart[] => {
  const now = getVideoClips(timeline).map(({ id: _id, trackId: _trackId, start: _start, ...part }) => part);
  const isSame = timeline.styledFrom !== undefined && now.every(({ mediaId }) => timeline.styledFrom?.some((part) => part.mediaId === mediaId));
  return (isSame && timeline.styledFrom ? timeline.styledFrom : now).filter(({ mediaId, offset }) => getMediaLength(byId[mediaId]) > offset);
};
