import { clamp, countBy, maxBy, mean, minBy, range, sum, sumBy } from 'lodash-es';
import { getBeatMarks, type BeatMark } from './beatCuts';
import { addTitle, getLength, getMediaLength, getSpan, getSpeed, getTrack, getVideoClips, removeClips, setVideos, updateTrack, VIDEO_TRACK_ID, type VideoPart } from './timeline';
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
  /** How captions and lyrics look. Styles people saved before there were any don't have it. */
  captions?: string;
  /** Whether the title waits for the moment the song takes off. */
  waitsForSong: boolean;
  /** Begins the song just before it takes off, for videos that are too short for a slow start. */
  skipsIntro: boolean;
  /** In seconds. */
  fadeIn: number;
  fadeOut: number;
  /** Every clip plays about as long, whatever the song does. */
  isEven?: boolean;
}

export const VIDEO_STYLES: VideoStyle[] = [
  {
    id: 'highlights',
    name: 'Highlight reel',
    hint: 'Quick cuts and lots of energy',
    beats: { calm: 2, middle: 2, loud: 1 },
    openingBeats: null, lastBeats: 4, dissolve: 0, slowZoom: 0.05, punch: 0.12,
    look: 'bright', strength: 0.8, title: 'bold', captions: 'lively', waitsForSong: false, skipsIntro: true, fadeIn: 0, fadeOut: 0.6,
  },
  {
    id: 'travel',
    name: 'Travel film',
    hint: 'Starts calm, takes off with the song',
    beats: { calm: 8, middle: 4, loud: 2 },
    openingBeats: 8, lastBeats: 12, dissolve: 0.5, slowZoom: 0.06, punch: 0.06,
    look: 'golden', strength: 0.7, title: 'wide', captions: 'simple', waitsForSong: true, skipsIntro: false, fadeIn: 1, fadeOut: 2,
  },
  {
    id: 'family',
    name: 'Family memories',
    hint: 'Warm, soft and unhurried',
    beats: { calm: 8, middle: 6, loud: 4 },
    openingBeats: 8, lastBeats: 12, dissolve: 0.6, slowZoom: 0.07, punch: 0,
    look: 'soft', strength: 0.75, title: 'handwritten', captions: 'simple', waitsForSong: false, skipsIntro: false, fadeIn: 1, fadeOut: 2.5,
  },
];

/** Only cuts, for people who don't want anything else done to their clips. */
export const BLANK_STYLE: VideoStyle = {
  id: 'blank',
  name: 'Blank',
  hint: 'No effects, all clips the same length',
  beats: { calm: 4, middle: 4, loud: 4 },
  openingBeats: null, lastBeats: 4, dissolve: 0, slowZoom: 0, punch: 0,
  look: null, strength: 1, title: 'wide', captions: 'simple', waitsForSong: false, skipsIntro: false, fadeIn: 0, fadeOut: 0, isEven: true,
};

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
  /** Whether there's a real beat to cut on. */
  hasBeat: boolean;
}

/** How loud the song is, from one bar to the next. */
const readSong = (timeline: Timeline, byId: MediaById): Song => {
  const marks = getBeatMarks(timeline, byId);
  const songs = timeline.clips.filter(({ mediaId, trackId }) => isSongFile(byId[mediaId]) && !getTrack(timeline, trackId)?.isMuted);
  const end = Math.max(0, ...songs.map(({ start, duration }) => start + duration));
  if (marks.length < 9) {
    const count = Math.ceil((end || LONGEST_WITHOUT_SONG) / QUIET_BEAT);
    return { marks: range(1, count).map((index) => ({ time: index * QUIET_BEAT, count: index })), gap: QUIET_BEAT, end: end || LONGEST_WITHOUT_SONG, getLevel: () => 'middle', start: null, hasBeat: false };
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
  return { marks, gap, end, getLevel, start, hasBeat: true };
};

export interface StyleOptions {
  title: string;
  subtitle: string;
  /** 2 cuts twice as often, and 0.5 half as often. */
  pace: number;
  /** Where a title goes. It has to be measured, which only works on a page. */
  placeTitle?: (text: TitleText, shape: Shape) => Place;
  /** How long the video should be, in ticks, or all of every clip. Without it, the style and the song decide. */
  length?: number | 'all';
  /** Whether people hear the clips too when there's a song, which is quieter then. Without it, only clips that were chosen for that. */
  keepsSound?: boolean;
  /** Where in the song it begins, when someone chose that. Otherwise the style decides. */
  songOffset?: number;
  /** Where in their files clips begin, when someone chose that. */
  moments?: Record<string, number>;
  /** How long clips are, in ticks, when someone chose that. The last one was chosen last, and the others share what's left. */
  lengths?: Record<string, number>;
  /** Every clip plays about as long, before the chosen lengths count. */
  isEven?: boolean;
  /** Clips that someone wants in the video, so the others make room for them. */
  mustUse?: string[];
}

export interface StyledVideo {
  timeline: Timeline;
  /** Clips the song was too short for. */
  unused: number;
  /** The time from one possible cut to the next. */
  beat: number;
}

/** How many beats a shot gets, always a number that fits in bars. */
const fitBeats = (beats: number, pace: number): number => {
  const wanted = beats / pace;
  return [1, 2, 4, 6, 8, 12, 16].reduce((near, item) => (Math.abs(item - wanted) < Math.abs(near - wanted) ? item : near));
};

type GetBeats = (beats: number, isLast: boolean) => number;

/** Later tries go faster, so more shots fit. */
const atPace = (pace: number): GetBeats => (beats, isLast) => (isLast ? beats : fitBeats(beats, pace));

/** Shots that are this many times as long. Many clips never turn them into flashes, unless the style has those. */
const stretchedBy = (times: number, gap: number): GetBeats => (beats) => {
  const wanted = beats * times;
  const fitting = wanted > 16 ? Math.round(wanted / 4) * 4 : fitBeats(wanted, 1);
  return Math.max(fitting, Math.min(beats, Math.ceil(SHORTEST_SHOT / gap)));
};
const SHORTEST_SHOT = toTicks(0.9);
const STRETCHES = [0.35, 0.5, 0.7, 0.85, 1, 1.2, 1.4, 1.7, 2, 2.4, 2.8, 3.4, 4, 5, 6, 7, 8, 10, 12, 16, 23, 32, 64];

/** The same song for a video that ends at this time. Its rhythm goes on when the song is over before that. */
const endSongAt = (song: Song, end: number): Song => {
  const last = song.marks.at(-1) ?? { time: 0, count: 0 };
  const more = range(1, Math.max(1, Math.ceil((end - last.time) / song.gap))).map((index) => ({ time: last.time + index * song.gap, count: last.count + index }));
  return { ...song, end, marks: [...[...song.marks, ...more].filter(({ time }) => time < end - song.gap / 2), { time: end, count: 0 }] };
};

/** Fills the time with as many of the clips as fit, and only makes shots longer when there's time left. */
const fillTime = (sources: VideoPart[], byId: MediaById, style: VideoStyle, song: Song): VideoPart[] => {
  const tries = STRETCHES.map((times) => {
    const parts = placeShots(sources, byId, style, song, stretchedBy(times, song.gap));
    return { parts, length: sumBy(parts, 'duration') };
  });
  const longest = Math.max(...tries.map(({ length }) => length));
  // The first of the best ones has the most even shots
  return maxBy(tries.filter(({ length }) => length >= longest * 0.95), ({ parts }) => parts.length)?.parts ?? [];
};

/** When not every clip fits, they come from all of what was filmed, and not only from the beginning. */
const fillLength = (sources: VideoPart[], byId: MediaById, style: VideoStyle, song: Song): VideoPart[] => {
  const parts = fillTime(sources, byId, style, song);
  const { length: count } = parts;
  if (count < 2 || count >= sources.length) {
    return parts;
  }
  const spread = range(count).map((index) => sources[Math.round((index * (sources.length - 1)) / (count - 1))]);
  const spreadParts = fillTime(spread, byId, style, song);
  return sumBy(spreadParts, 'duration') >= sumBy(parts, 'duration') * 0.95 ? spreadParts : parts;
};

/** All of every clip, only with the style's blends and slow zooms on photos. */
const keepWhole = (sources: VideoPart[], byId: MediaById, { dissolve, slowZoom }: VideoStyle): VideoPart[] =>
  sources.map((source, index) => ({
    ...source,
    zoom: source.zoom ?? (byId[source.mediaId]?.kind === 'picture' && slowZoom > 0 ? { from: 1, to: 1 + slowZoom } : undefined),
    dissolve: source.dissolve ?? (index > 0 && dissolve > 0 ? toTicks(dissolve) : undefined),
  }));

/** Puts the shots in the time there is. */
const placeShots = (sources: VideoPart[], byId: MediaById, style: VideoStyle, song: Song, getBeats: GetBeats): VideoPart[] => {
  const parts: VideoPart[] = [];
  let start = 0;
  for (const [index, source] of sources.entries()) {
    const isLast = index === sources.length - 1;
    const isOpening = style.openingBeats !== null && song.start !== null && start < song.start - song.gap;
    const level = song.getLevel(start);
    const beats = getBeats(isLast ? style.lastBeats : isOpening ? (style.openingBeats ?? 4) : style.beats[level], isLast);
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

/** The shortest a clip gets to make room for another one. */
export const getShortest = (duration: number, beat: number): number => Math.min(duration, beat);

/** How much of its file a clip could show. */
const getRoom = (part: VideoPart, sources: VideoPart[], byId: MediaById): number =>
  byId[part.mediaId]?.kind === 'picture' || part.isFrozen ? Infinity : (sources.find(({ mediaId, offset }) => mediaId === part.mediaId && offset <= part.offset) ?? part).duration;

type CutPlaces = Pick<Song, 'marks' | 'gap'>;

/** Gives some clips the length someone chose. The others keep their share of the rest, so the video stays as long as it was. */
const shareTime = (parts: VideoPart[], sources: VideoPart[], byId: MediaById, lengths: [string, number][], song: CutPlaces, total = sumBy(parts, 'duration')): VideoPart[] => {
  const { marks, gap } = song;
  const wanted = new Map(lengths);
  const items = parts.map((part) => {
    const source = sources.find(({ mediaId, offset }) => mediaId === part.mediaId && offset <= part.offset) ?? part;
    const room = getRoom(part, sources, byId);
    const chosen = wanted.get(part.mediaId);
    const fixed = chosen === undefined ? null : clamp(chosen, getShortest(part.duration, gap), room);
    return { source, room, shortest: fixed ?? getShortest(part.duration, gap), longest: fixed ?? room };
  });
  const getDurations = (scale: number) => parts.map(({ duration }, index) => clamp(duration * scale, items[index].shortest, items[index].longest));
  if (sumBy(items, 'shortest') > total + 1 || sumBy(items, 'longest') < total - 1) {
    // The one that was chosen first gives way
    return lengths.length > 0 ? shareTime(parts, sources, byId, lengths.slice(1), song, total) : parts;
  }
  let [low, high] = [0, total / Math.min(...parts.map(({ duration }) => duration))];
  range(40).forEach(() => {
    const middle = (low + high) / 2;
    if (sum(getDurations(middle)) < total) {
      low = middle;
    } else {
      high = middle;
    }
  });
  const durations = getDurations(high);
  let [planned, start] = [0, 0];
  return parts.map((part, index) => {
    const { source, room } = items[index];
    planned += durations[index];
    const near = minBy(marks, ({ time }) => Math.abs(time - planned))?.time ?? planned;
    const isInside = Math.abs(near - planned) <= gap * 0.6 && near > start && near < total;
    // What the clips after this one can't fill has to be in here
    const roomAfter = sumBy(items.slice(index + 1), 'room');
    const end = Math.round(Math.min(Math.max(index === parts.length - 1 ? total : isInside ? near : planned, total - roomAfter), start + room));
    const duration = end - start;
    start = end;
    const last = room === Infinity ? part.offset : source.offset + Math.max(0, room - duration) * getSpeed(part);
    return { ...part, duration, offset: Math.round(clamp(part.offset, source.offset, Math.max(source.offset, last))) };
  });
};

/** No clip should play longer than this many times another one. */
const MOST_UNEVEN = 3;
/** Cuts go to a beat afterward, which can make lengths a little more uneven again. */
const UNEVEN_TRIES = [3, 2.6, 2.2, 1.8, 1.4];
const MOST_OF_IT = 0.7;
/** How many more or fewer clips than the style wanted can come before the song takes off. */
const TAKE_OFF_REACH = 3;

/** How many times as long as the shortest clip the longest one is. Clips that play most of what they have can't get much longer. */
const getUneven = (parts: VideoPart[], rooms: number[]): number => {
  const couldGrow = parts.filter(({ duration }, index) => duration < rooms[index] * MOST_OF_IT);
  return couldGrow.length > 0 ? Math.max(...parts.map(({ duration }) => duration)) / Math.min(...couldGrow.map(({ duration }) => duration)) : 1;
};

/** Takes time from the longest clips and gives it to the shortest, until they fill this much time. */
const shareEvenly = (parts: VideoPart[], sources: VideoPart[], byId: MediaById, cuts: CutPlaces, total: number): VideoPart[] => {
  const rooms = parts.map((part) => getRoom(part, sources, byId));
  const scale = total / sumBy(parts, 'duration');
  const tries = UNEVEN_TRIES.map((times) => {
    const getDurations = (shortest: number) => parts.map(({ duration }, index) => Math.min(clamp(duration * scale, shortest, shortest * times), rooms[index]));
    let [low, high] = [0, total];
    range(40).forEach(() => {
      const middle = (low + high) / 2;
      if (sum(getDurations(middle)) < total) {
        low = middle;
      } else {
        high = middle;
      }
    });
    const durations = getDurations(high);
    const evened = shareTime(parts.map((part, index) => ({ ...part, duration: durations[index] })), sources, byId, [], cuts, total);
    return { evened, uneven: getUneven(evened, rooms) };
  });
  return (tries.find(({ uneven }) => uneven <= MOST_UNEVEN) ?? minBy(tries, 'uneven'))?.evened ?? parts;
};

/** No clip is a flash next to a very long one, and one begins where the song takes off when the clips are long enough for that. */
const evenOut = (parts: VideoPart[], sources: VideoPart[], byId: MediaById, { marks, gap, start }: Song): VideoPart[] => {
  const total = sumBy(parts, 'duration');
  const rooms = parts.map((part) => getRoom(part, sources, byId));
  const isEven = getUneven(parts, rooms) <= MOST_UNEVEN;
  const starts = parts.map((_, index) => sumBy(parts.slice(0, index), 'duration'));
  const isInside = start !== null && start > gap && start < total - gap;
  if (isEven && (!isInside || starts.some((time) => Math.abs(time - start) < gap / 2))) {
    return parts;
  }
  if (!isInside) {
    return shareEvenly(parts, sources, byId, { marks, gap }, total);
  }
  const before = starts.filter((time) => time < start).length;
  const later = marks.map(({ time, count }) => ({ time: time - start, count })).filter(({ time }) => time > 0);
  const ways = range(Math.max(1, before - TAKE_OFF_REACH), Math.min(parts.length, before + TAKE_OFF_REACH + 1))
    .filter((count) => sum(rooms.slice(0, count)) >= start && sum(rooms.slice(count)) >= total - start)
    .map((count) => {
      const [first, ...others] = shareEvenly(parts.slice(count), sources, byId, { marks: later, gap }, total - start);
      const evened = [...shareEvenly(parts.slice(0, count), sources, byId, { marks, gap }, start), { ...first, dissolve: undefined }, ...others];
      return { evened, uneven: getUneven(evened, rooms) };
    });
  const best = minBy(ways, 'uneven');
  if (best && best.uneven <= MOST_UNEVEN) {
    return best.evened;
  }
  return isEven ? parts : shareEvenly(parts, sources, byId, { marks, gap }, total);
};

/** Shots as long as the style wants them can leave clips out that would fit, or only a flash of the last one. */
const useMore = (parts: VideoPart[], sources: VideoPart[], byId: MediaById, mustUse: string[], song: Song): VideoPart[] => {
  const findPart = (source: VideoPart) => parts.find(({ mediaId, offset }) => mediaId === source.mediaId && offset >= source.offset && offset <= source.offset + source.duration * getSpeed(source));
  const isPhoto = ({ mediaId, isFrozen }: VideoPart) => byId[mediaId]?.kind === 'picture' || isFrozen === true;
  const room = sumBy(sources, (source) => (isPhoto(source) ? Infinity : source.duration));
  const total = Math.min(song.end, room);
  const share = (chosen: VideoPart[], getDuration: (source: VideoPart) => number) =>
    shareTime(
      chosen.map((source) => ({ ...(findPart(source) ?? source), duration: Math.max(song.gap, getDuration(source)) })),
      sources,
      byId,
      [],
      song,
      Math.min(total, sumBy(chosen, (source) => (isPhoto(source) ? Infinity : source.duration))),
    );
  const even = total / sources.length;
  const last = parts.at(-1);
  const isLastTooShort = last !== undefined && last.duration < Math.min(SHORTEST_SHOT, sources.at(-1)?.duration ?? 0);
  const isTooShort = sumBy(parts, 'duration') < total - 1;
  if (even >= SHORTEST_SHOT && (parts.length < sources.length || isLastTooShort || isTooShort)) {
    return share(sources, () => even);
  }
  const chosen = sources.filter((source) => findPart(source) || mustUse.includes(source.mediaId));
  return chosen.length > parts.length && chosen.length * song.gap <= total ? share(chosen, (source) => findPart(source)?.duration ?? total / chosen.length) : parts;
};

/** Puts the song back where it was, and then maybe right before it takes off. */
const moveSong = (timeline: Timeline, byId: MediaById, skipsIntro: boolean, chosen?: number): Timeline => {
  const { styledSong, ...rest } = timeline;
  const restored: Timeline = { ...rest, clips: timeline.clips.map((clip) => (clip.id === styledSong?.id ? { ...clip, ...styledSong } : clip)) };
  const song = restored.clips.filter(({ mediaId }) => isSongFile(byId[mediaId])).sort((a, b) => a.start - b.start)[0];
  if (song && chosen !== undefined) {
    const fileLength = getMediaLength(byId[song.mediaId]);
    const offset = Math.round(clamp(chosen, 0, Math.max(0, fileLength - toTicks(1))));
    return { ...restored, clips: restored.clips.map((clip) => (clip.id === song.id ? { ...clip, offset, duration: fileLength - offset } : clip)) };
  }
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

/** Puts the title where the style wants it, which can be the moment the song takes off. */
export const addStyleTitle = (timeline: Timeline, byId: MediaById, style: VideoStyle, text: TitleText, place?: Place): Timeline => {
  const song = readSong(timeline, byId);
  const length = getLength(timeline);
  const canWait = song.start !== null && song.start + toTicks(2) < length;
  const start = style.waitsForSong && song.start !== null && canWait ? song.start : Math.min(toTicks(0.4), length / 4);
  const added = addTitle(timeline, text, start, Math.min(toTicks(TITLE_SECONDS), length - start), place);
  return { ...added.timeline, clips: added.timeline.clips.map((clip) => (clip.id === added.newId ? { ...clip, isFromStyle: true } : clip)) };
};

/** The style a video has, as long as nobody changed how it comes in and goes away. */
export const findUsedStyle = ({ styledFrom, fadeIn, fadeOut }: Timeline, styles: VideoStyle[]): VideoStyle | undefined =>
  styledFrom && styles.find((style) => toTicks(style.fadeIn) === (fadeIn ?? 0) && toTicks(style.fadeOut) === (fadeOut ?? 0));

/** Makes a first version of the whole video. Clips keep their order, because only people know what's in them. */
export const applyStyle = (before: Timeline, given: VideoPart[], byId: MediaById, style: VideoStyle, { title, subtitle, pace, placeTitle, length, keepsSound, songOffset, moments, lengths, isEven, mustUse }: StyleOptions): StyledVideo => {
  const timeline = moveSong(before, byId, style.skipsIntro, songOffset);
  // The style decides the pace, and every part can move to another place in its file
  const sources = given.map(({ ramp, ...part }): VideoPart => (ramp ? { ...part, duration: getSpan({ ...part, ramp }) } : part));
  const song = readSong(timeline, byId);
  const getParts = (): VideoPart[] => {
    if (length === 'all') {
      return keepWhole(sources, byId, style);
    }
    if (length !== undefined) {
      const ending = endSongAt(song, length);
      const styled = useMore(fillLength(sources, byId, style, ending), sources, byId, mustUse ?? [], ending);
      const total = sumBy(styled, 'duration');
      const splitsEvenly = isEven || style.isEven;
      // Without a beat, the same length can be exactly the same
      const cuts = splitsEvenly && !song.hasBeat ? { marks: [], gap: song.gap } : ending;
      const parts = splitsEvenly && styled.length > 1 ? shareTime(styled.map((part) => ({ ...part, duration: total / styled.length })), sources, byId, [], cuts, total) : evenOut(styled, sources, byId, ending);
      const chosen = Object.entries(lengths ?? {}).filter(([id]) => parts.some(({ mediaId }) => mediaId === id));
      return chosen.length > 0 ? shareTime(parts, sources, byId, chosen, cuts) : parts;
    }
    const tries = [pace, pace * 2, pace * 4].map((speed) => placeShots(sources, byId, style, song, atPace(speed)));
    return tries.find((parts) => parts.length === sources.length) ?? maxBy(tries, 'length') ?? [];
  };
  const parts = getParts().map((part) => {
    const moment = moments?.[part.mediaId];
    return moment === undefined ? part : { ...part, offset: Math.round(clamp(moment, 0, Math.max(0, getMediaLength(byId[part.mediaId]) - part.duration * getSpeed(part)))) };
  });
  const hasSong = timeline.clips.some(({ mediaId }) => isSongFile(byId[mediaId]));
  const clean = removeClips(timeline, timeline.clips.filter(({ isFromStyle }) => isFromStyle).map(({ id }) => id));
  let next = setVideos(clean, parts);
  next = {
    ...next,
    styledFrom: given,
    look: style.look ? { id: style.look, strength: style.strength } : undefined,
    fadeIn: toTicks(style.fadeIn) || undefined,
    fadeOut: toTicks(style.fadeOut) || undefined,
  };
  if (hasSong) {
    // Not updateTrack, because clips that were chosen to be heard still are
    next = { ...next, tracks: next.tracks.map((track) => (track.id === VIDEO_TRACK_ID ? { ...track, isMuted: !keepsSound } : track)) };
    if (keepsSound !== undefined) {
      next = { ...next, clips: next.clips.map((clip) => (clip.trackId === VIDEO_TRACK_ID ? { ...clip, isHeard: (keepsSound && byId[clip.mediaId]?.hasSound) || undefined } : clip)) };
    }
  } else if (before.styledFrom) {
    // The style before this one could have turned the clips off for a song that is gone now
    next = updateTrack(next, VIDEO_TRACK_ID, { isMuted: false });
  }
  if (title.trim() || subtitle.trim()) {
    const text: TitleText = { title: title.trim(), subtitle: subtitle.trim(), design: style.title, color: '#ffffff' };
    next = addStyleTitle(next, byId, style, text, placeTitle?.(text, next.shape));
  }
  return { timeline: next, unused: sources.length - parts.length, beat: song.gap };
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
    captions: timeline.captions?.style,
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
