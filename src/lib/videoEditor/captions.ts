import { sortBy } from 'lodash-es';
import { findFont, type FontId } from './fonts';
import { isAudible } from './levels';
import { getLength, getSpan, getSpeed, getTrack, getVideoClips } from './timeline';
import { toSeconds, toTicks, type Captions, type CaptionWord, type Clip, type Media, type Timeline } from './types';

export interface CaptionStyle {
  id: string;
  name: string;
  font: FontId;
  weight: number;
  /** As a part of the frame's short side. */
  size: number;
  isUpper?: boolean;
  /** The most letters in a caption on a wide video. Others are narrower. */
  longest: number;
  mostWords: number;
  color: string;
  /** What happens to the word that is being said. */
  active: 'none' | 'color' | 'only' | 'box';
  activeColor?: string;
  /** Behind the word that is being said. */
  activeBox?: string;
  /** Behind all of it. */
  box?: string;
  /** Around the letters, as a part of their size. */
  outline?: number;
}

export const CAPTION_STYLES: CaptionStyle[] = [
  { id: 'lively', name: 'Word by word', font: 'montserrat', weight: 800, size: 0.072, isUpper: true, longest: 26, mostWords: 5, color: '#ffffff', active: 'color', activeColor: '#ffd84a', outline: 0.16 },
  { id: 'simple', name: 'Simple', font: 'montserrat', weight: 600, size: 0.046, longest: 64, mostWords: 14, color: '#ffffff', active: 'none', outline: 0.12 },
  { id: 'boxed', name: 'In a box', font: 'montserrat', weight: 600, size: 0.044, longest: 60, mostWords: 13, color: '#ffffff', active: 'none', box: 'rgb(12 14 12 / 0.74)' },
  { id: 'highlight', name: 'Highlighter', font: 'montserrat', weight: 800, size: 0.066, longest: 28, mostWords: 5, color: '#ffffff', active: 'box', activeColor: '#111411', activeBox: '#ffd84a', outline: 0.14 },
  { id: 'poster', name: 'Poster', font: 'bebas', weight: 400, size: 0.095, isUpper: true, longest: 30, mostWords: 5, color: '#ffffff', active: 'color', activeColor: '#ff8a5c', outline: 0.1 },
  { id: 'typed', name: 'Typed', font: 'mono', weight: 700, size: 0.04, longest: 52, mostWords: 11, color: '#ffffff', active: 'none', box: 'rgb(12 14 12 / 0.74)' },
  { id: 'single', name: 'One word', font: 'anton', weight: 400, size: 0.13, isUpper: true, longest: 30, mostWords: 1, color: '#ffffff', active: 'only', outline: 0.1 },
];

export const getCaptionStyle = (id: string): CaptionStyle => CAPTION_STYLES.find((style) => style.id === id) ?? CAPTION_STYLES[0];

/** The style of these captions, with the font someone chose instead of its own. */
export const getStyleOf = ({ style: id, font }: Pick<Captions, 'style' | 'font'>): CaptionStyle => {
  const style = getCaptionStyle(id);
  return { ...style, font: findFont(font) ?? style.font };
};

/** A pause this long, in seconds, starts another caption. */
const PAUSE = 0.55;
/** A caption stays a little longer than its last word, so it doesn't flicker. */
const STAYS = 0.35;
/** Narrow videos have room for fewer letters, and phones cover their lower part with buttons. */
const SHAPES = { landscape: { room: 1, y: 0.86 }, square: { room: 0.72, y: 0.84 }, portrait: { room: 0.58, y: 0.72 } } as const;

export const getCaptionPlace = ({ shape, captions }: Timeline): number => captions?.y ?? SHAPES[shape].y;

export interface CaptionLine {
  id: string;
  mediaId: string;
  /** Its words' places in what was heard in the file. */
  first: number;
  last: number;
  /** On the timeline, in ticks. */
  start: number;
  end: number;
  words: { text: string; start: number; end: number }[];
}

/** Whether what is said in a clip can be heard, and written. */
const isSpoken = (timeline: Timeline, clip: Clip): boolean => isAudible(timeline, clip) && !clip.isReversed;

/** Songs, but not the sound that was taken out of a clip. A song can go on after the video, where nobody hears it. */
const getSongClips = (timeline: Timeline): Clip[] => {
  const length = getLength(timeline);
  return timeline.clips
    .filter((clip) => getTrack(timeline, clip.trackId)?.kind === 'music' && !clip.isSound && clip.start < length)
    .map((clip) => ({ ...clip, duration: Math.min(clip.duration, length - clip.start) }));
};

const getSpokenEnd = ({ words }: CaptionLine): number => words[words.length - 1].end;

/** What someone says is more important than what is sung at the same time. */
const fitLyrics = (spoken: CaptionLine[], sung: CaptionLine[]): CaptionLine[] =>
  sung
    .filter((line) => !spoken.some((other) => other.start < getSpokenEnd(line) && getSpokenEnd(other) > line.start))
    .map((line) => ({ ...line, end: Math.min(line.end, ...spoken.filter(({ start }) => start >= getSpokenEnd(line)).map(({ start }) => start)) }));

/** Splits something into parts of about the same length, so no word is left alone at the end. */
const divide = <T>(items: readonly T[], getLength: (item: T) => number, longest: number, most: number): T[][] => {
  const total = items.reduce((sum, item) => sum + getLength(item), 0);
  const count = Math.min(items.length, Math.max(Math.ceil(total / longest), Math.ceil(items.length / most)));
  const parts: T[][] = [[]];
  let passed = 0;
  items.forEach((item, index) => {
    const length = getLength(item);
    const part = parts[parts.length - 1];
    const left = items.length - index;
    // The next part begins where this one's share of the letters ends, or when only one word for each is left
    const isFull = passed + length / 2 > (total * parts.length) / count || part.length >= most || left <= count - parts.length;
    if (part.length > 0 && parts.length < count && isFull) {
      parts.push([item]);
    } else {
      part.push(item);
    }
    passed += length;
  });
  return parts;
};

const readClip = (clip: Clip, words: readonly CaptionWord[], style: CaptionStyle, room: number): CaptionLine[] => {
  const from = toSeconds(clip.offset);
  const to = toSeconds(clip.offset + getSpan(clip));
  const toTimeline = (seconds: number) => clip.start + toTicks((Math.min(to, Math.max(from, seconds)) - from) / getSpeed(clip));
  // What is said without a pause, up to the end of a sentence
  const phrases: { word: CaptionWord; index: number }[][] = [];
  words.forEach((word, index) => {
    // A word that a cut goes through belongs to the side with more of it
    const middle = (word.from + word.to) / 2;
    if (middle < from || middle >= to) {
      return;
    }
    const phrase = phrases.at(-1);
    const before = phrase?.at(-1);
    if (!phrase || !before || word.startsLine || word.from - before.word.to > PAUSE || /[.!?…]$/.test(before.word.text)) {
      phrases.push([{ word, index }]);
    } else {
      phrase.push({ word, index });
    }
  });
  const lines = phrases.flatMap((phrase) =>
    divide(phrase, ({ word }) => word.text.length + 1, style.longest * room, style.mostWords).map((part): CaptionLine => {
      const [first, last] = [part[0], part[part.length - 1]];
      const spoken = part.map(({ word }) => ({ text: word.text, start: toTimeline(word.from), end: toTimeline(word.to) }));
      return { id: `${clip.id}-${first.index}`, mediaId: clip.mediaId, first: first.index, last: last.index, start: spoken[0].start, end: spoken[spoken.length - 1].end, words: spoken };
    }),
  );
  const end = clip.start + clip.duration;
  lines.forEach((line, index) => {
    line.end = Math.min(lines[index + 1]?.start ?? end, line.end + toTicks(STAYS), end);
  });
  return lines;
};

const known = new WeakMap<Timeline, CaptionLine[]>();

/** Every caption, in order. They come from what is said, so they follow every cut by themselves. */
export const getCaptionLines = (timeline: Timeline): CaptionLine[] => {
  const { captions, shape } = timeline;
  if (!captions) {
    return [];
  }
  const ready = known.get(timeline);
  if (ready) {
    return ready;
  }
  const style = getCaptionStyle(captions.style);
  const read = (clips: Clip[]) =>
    clips.filter((clip) => isSpoken(timeline, clip)).flatMap((clip) => readClip(clip, captions.words[clip.mediaId] ?? [], style, SHAPES[shape].room / (captions.size ?? 1)));
  const spoken = read(getVideoClips(timeline));
  const sung = fitLyrics(spoken, read(getSongClips(timeline)));
  const lines = sung.length > 0 ? sortBy([...spoken, ...sung], 'start') : spoken;
  known.set(timeline, lines);
  return lines;
};

/** The caption that shows at a time, and which of its words is being said. */
export const getCaptionAt = (timeline: Timeline, time: number): { line: CaptionLine; active: number } | null => {
  const line = getCaptionLines(timeline).find(({ start, end }) => time >= start && time < end);
  return line ? { line, active: Math.max(0, line.words.findLastIndex(({ start }) => time >= start)) } : null;
};

/** The files with sound that nobody has listened to yet, with the part of them that is used, in seconds. */
export const getUnheard = (timeline: Timeline, getMedia: (id: string) => Media | undefined, isSong = false): { mediaId: string; from: number; to: number }[] => {
  const parts = new Map<string, { from: number; to: number }>();
  (isSong ? getSongClips(timeline) : getVideoClips(timeline))
    .filter((clip) => isSpoken(timeline, clip) && getMedia(clip.mediaId)?.hasSound && !timeline.captions?.words[clip.mediaId])
    .forEach((clip) => {
      const { mediaId, offset } = clip;
      const [from, to] = [toSeconds(offset), toSeconds(offset + getSpan(clip))];
      const part = parts.get(mediaId);
      parts.set(mediaId, { from: Math.min(part?.from ?? from, from), to: Math.max(part?.to ?? to, to) });
    });
  return [...parts].map(([mediaId, part]) => ({ mediaId, ...part }));
};

const changeWords = (timeline: Timeline, mediaId: string, change: (words: CaptionWord[]) => CaptionWord[]): Timeline =>
  timeline.captions
    ? { ...timeline, captions: { ...timeline.captions, words: { ...timeline.captions.words, [mediaId]: change(timeline.captions.words[mediaId] ?? []) } } }
    : timeline;

/** Writes something else in a caption. Without any words, it goes away. */
export const editCaption = (timeline: Timeline, { mediaId, first, last }: CaptionLine, text: string): Timeline =>
  changeWords(timeline, mediaId, (words) => {
    const before = words.slice(first, last + 1);
    const next = text.trim().split(/\s+/).filter(Boolean);
    if (before.length === 0) {
      return words;
    }
    const [from, to] = [before[0].from, before[before.length - 1].to];
    const letters = next.reduce((sum, word) => sum + word.length + 1, 0);
    let passed = 0;
    const written = next.map((word, index) => {
      // The same number of words keeps the time of each one. Otherwise longer words take longer
      const start = from + ((to - from) * passed) / letters;
      passed += word.length + 1;
      const timed = next.length === before.length ? { ...before[index], text: word } : { text: word, from: start, to: from + ((to - from) * passed) / letters };
      return { ...timed, startsLine: index === 0 || undefined };
    });
    // What was after it stays after it
    const after = words.slice(last + 1).map((word, index) => (index === 0 ? { ...word, startsLine: true } : word));
    return [...words.slice(0, first), ...written, ...after];
  });

/** Moves a caption earlier or later, in seconds, without going over the ones beside it. */
export const moveCaption = (timeline: Timeline, { mediaId, first, last }: CaptionLine, seconds: number): Timeline =>
  changeWords(timeline, mediaId, (words) => {
    const least = (words[first - 1]?.to ?? 0) - words[first].from;
    const most = (words[last + 1]?.from ?? Infinity) - words[last].to;
    const change = Math.min(Math.max(seconds, Math.min(0, least)), Math.max(0, most));
    return words.map((word, index) => (index >= first && index <= last ? { ...word, from: word.from + change, to: word.to + change } : word));
  });

export const addHeard = (captions: Captions | undefined, heard: Record<string, CaptionWord[]>): Captions => ({
  style: CAPTION_STYLES[0].id,
  ...captions,
  words: { ...captions?.words, ...heard },
});

const toStamp = (ticks: number): string => {
  const all = Math.round(toSeconds(ticks) * 1000);
  const pad = (value: number, length = 2) => String(value).padStart(length, '0');
  return `${pad(Math.floor(all / 3_600_000))}:${pad(Math.floor(all / 60_000) % 60)}:${pad(Math.floor(all / 1000) % 60)},${pad(all % 1000, 3)}`;
};

/** A subtitle file, which YouTube and other editors can read. */
export const writeSrt = (timeline: Timeline): string =>
  sortBy(getCaptionLines(timeline), 'start')
    .map(({ start, end, words }, index) => `${index + 1}\n${toStamp(start)} --> ${toStamp(end)}\n${words.map(({ text }) => text).join(' ')}\n`)
    .join('\n');
