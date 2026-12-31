import { minBy, omit, range, sortBy } from 'lodash-es';
import { findFont, type FontId } from './fonts';
import { isAudible } from './levels';
import { getLength, getSpan, getSpeed, getTrack, getVideoClips } from './timeline';
import { toSeconds, toTicks, type CaptionLook, type CaptionMoves, type Captions, type CaptionWord, type Clip, type Media, type TextShadow, type Timeline } from './types';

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
  box?: { color: string; opacity: number };
  /** How round the box is, as a part of the letters. */
  corners?: number;
  /** Around the letters, as a part of their size. */
  outline?: number;
  shadow?: TextShadow;
  /** From one row to the next, as a part of the letters. */
  leading?: number;
  moves?: CaptionMoves;
  /** The first version that knows it, where that isn't the first one with captions. */
  since?: number;
}

const DARK_BOX = { color: '#0c0e0c', opacity: 0.74 };

export const CAPTION_STYLES: CaptionStyle[] = [
  { id: 'lively', name: 'Word by word', font: 'montserrat', weight: 800, size: 0.072, isUpper: true, longest: 26, mostWords: 5, color: '#ffffff', active: 'color', activeColor: '#ffd84a', outline: 0.16 },
  { id: 'marked', name: 'Marker', font: 'montserrat', weight: 800, size: 0.056, longest: 36, mostWords: 6, color: '#ffffff', active: 'box', activeColor: '#ffffff', activeBox: '#c94b3b', box: { color: '#111411', opacity: 0.88 }, since: 8 },
  { id: 'shout', name: 'Shout', font: 'bangers', weight: 400, size: 0.15, isUpper: true, longest: 30, mostWords: 1, color: '#ffd84a', active: 'only', outline: 0.16, moves: 'pop', since: 8 },
  { id: 'typewriter', name: 'Typewriter', font: 'elite', weight: 400, size: 0.052, longest: 46, mostWords: 9, color: '#2b2a26', active: 'none', activeColor: '#c94b3b', box: { color: '#f4ead5', opacity: 1 }, corners: 0.06, moves: 'typed', since: 8 },
  { id: 'script', name: 'Handwritten', font: 'pacifico', weight: 400, size: 0.07, longest: 30, mostWords: 5, color: '#ffffff', active: 'color', activeColor: '#ffa794', outline: 0.12, shadow: { color: '#000000', opacity: 0.7, kind: 'soft' }, leading: 1.5, moves: 'words', since: 8 },
  { id: 'paper', name: 'White label', font: 'montserrat', weight: 800, size: 0.052, longest: 40, mostWords: 7, color: '#111411', active: 'none', activeColor: '#c94b3b', box: { color: '#ffffff', opacity: 1 }, corners: 0.08, since: 8 },
  { id: 'highlight', name: 'Highlighter', font: 'montserrat', weight: 800, size: 0.066, longest: 28, mostWords: 5, color: '#ffffff', active: 'box', activeColor: '#111411', activeBox: '#ffd84a', outline: 0.14 },
  { id: 'poster', name: 'Poster', font: 'bebas', weight: 400, size: 0.095, isUpper: true, longest: 30, mostWords: 5, color: '#ffffff', active: 'color', activeColor: '#ff8a5c', outline: 0.1 },
  { id: 'simple', name: 'Simple', font: 'montserrat', weight: 600, size: 0.046, longest: 64, mostWords: 14, color: '#ffffff', active: 'none', outline: 0.12 },
  { id: 'boxed', name: 'In a box', font: 'montserrat', weight: 600, size: 0.044, longest: 60, mostWords: 13, color: '#ffffff', active: 'none', box: DARK_BOX },
  { id: 'typed', name: 'Typed', font: 'mono', weight: 700, size: 0.04, longest: 52, mostWords: 11, color: '#ffffff', active: 'none', box: DARK_BOX },
  { id: 'single', name: 'One word', font: 'anton', weight: 400, size: 0.13, isUpper: true, longest: 30, mostWords: 1, color: '#ffffff', active: 'only', outline: 0.1 },
];

export const getCaptionStyle = (id: string): CaptionStyle => CAPTION_STYLES.find((style) => style.id === id) ?? CAPTION_STYLES[0];

/** The style of these captions, with the font someone chose instead of its own. */
export const getStyleOf = ({ style: id, font }: Pick<Captions, 'style' | 'font'>): CaptionStyle => {
  const style = getCaptionStyle(id);
  return { ...style, font: findFont(font) ?? style.font };
};

/** How a caption looks, with what it has of its own. A look with a style doesn't take letters, colors or movement from the others. */
export const getLookOf = <T extends CaptionLook>(captions: T, look: CaptionLook | undefined): T => {
  if (!look) {
    return captions;
  }
  return { ...(look.style === undefined ? captions : { ...captions, ...PLAIN_LOOK }), ...look, y: look.y ?? captions.y, size: look.size ?? captions.size };
};

/** What a style decides itself, until someone chooses something else. */
export const PLAIN_LOOK = { font: undefined, color: undefined, activeColor: undefined, background: undefined, outline: undefined, shadow: undefined, moves: undefined } satisfies CaptionLook;

/** Whether an EversPass from before version 8 would draw this differently. */
const isNewLook = ({ style, background, outline, shadow, moves }: CaptionLook): boolean =>
  [background, outline, shadow, moves].some((part) => part !== undefined) || (style !== undefined && getCaptionStyle(style).since !== undefined);
export const hasNewLook = ({ captions }: Timeline): boolean =>
  captions !== undefined && (isNewLook(captions) || Object.values(captions.words).some((words) => words.some(({ look }) => look !== undefined && isNewLook(look))));

/** A pause this long, in seconds, starts another caption. */
const PAUSE = 0.55;
/** A caption stays a little longer than its last word, so it doesn't flicker. */
const STAYS = 0.35;
/** Narrow videos have room for fewer letters, and phones cover their lower part with buttons. */
const SHAPES = { landscape: { room: 1, y: 0.86 }, square: { room: 0.72, y: 0.84 }, portrait: { room: 0.58, y: 0.72 } } as const;

export const getCaptionPlace = ({ shape, captions }: Timeline): number => captions?.y ?? SHAPES[shape].y;

export interface CaptionLine {
  id: string;
  clipId: string;
  mediaId: string;
  /** Its words' places in what was heard in the file. */
  first: number;
  last: number;
  /** On the timeline, in ticks. */
  start: number;
  end: number;
  words: { text: string; start: number; end: number; isLit?: boolean }[];
  /** Someone moved or trimmed it, so it wins over the others. */
  isPlaced?: boolean;
  look?: CaptionLook;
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

/** For every word, the place of the first one of its caption when that caption was moved or looks different. Such a caption always stays in one piece. */
const getOwners = (words: readonly CaptionWord[]): (number | undefined)[] => {
  let owner: number | undefined;
  return words.map(({ block, look, startsLine }, index) => {
    if (block || look) {
      owner = index;
    } else if (startsLine) {
      owner = undefined;
    }
    return owner;
  });
};

/** The shortest a caption can be made, in ticks. */
const SHORTEST = toTicks(0.2);

const readClip = (clip: Clip, words: readonly CaptionWord[], style: CaptionStyle, room: number): CaptionLine[] => {
  const from = toSeconds(clip.offset);
  const to = toSeconds(clip.offset + getSpan(clip));
  const toTimeline = (seconds: number) => clip.start + toTicks((Math.min(to, Math.max(from, seconds)) - from) / getSpeed(clip));
  // What is said without a pause, up to the end of a sentence
  const phrases: { word: CaptionWord; index: number }[][] = [];
  const owners = getOwners(words);
  words.forEach((word, index) => {
    // A word that a cut goes through belongs to the side with more of it
    const middle = (word.from + word.to) / 2;
    if (middle < from || middle >= to) {
      return;
    }
    const phrase = phrases.at(-1);
    const before = phrase?.at(-1);
    const isSame = before !== undefined && owners[index] === owners[before.index];
    const isKept = isSame && owners[index] !== undefined;
    if (!phrase || !before || !isSame || (!isKept && (word.startsLine || word.from - before.word.to > PAUSE || /[.!?…]$/.test(before.word.text)))) {
      phrases.push([{ word, index }]);
    } else {
      phrase.push({ word, index });
    }
  });
  const end = clip.start + clip.duration;
  const lines = phrases.flatMap((phrase) => {
    const owner = owners[phrase[0].index];
    const { block, look } = owner === undefined ? {} : words[owner];
    const parts = owner === undefined ? divide(phrase, ({ word }) => word.text.length + 1, style.longest * room, style.mostWords) : [phrase];
    return parts.map((part): CaptionLine => {
      const [first, last] = [part[0], part[part.length - 1]];
      const spoken = part.map(({ word }) => ({ text: word.text, start: toTimeline(word.from), end: toTimeline(word.to), ...(word.isLit && { isLit: true }) }));
      const line: CaptionLine = { id: `${clip.id}-${first.index}`, clipId: clip.id, mediaId: clip.mediaId, first: first.index, last: last.index, start: spoken[0].start, end: spoken[spoken.length - 1].end, words: spoken, ...(look && { look }) };
      if (!block) {
        return line;
      }
      const toPlace = (seconds: number) => clip.start + toTicks((seconds - from) / getSpeed(clip));
      // Where a cut goes through it, each side stays on its own side
      const start = first.index === owner ? toPlace(block.from) : Math.max(clip.start, toPlace(block.from));
      const stop = owners[last.index + 1] === owner ? Math.min(end, toPlace(block.to)) : toPlace(block.to);
      const hold = (time: number) => Math.min(stop, Math.max(start, time));
      return { ...line, isPlaced: true, start, end: stop, words: part.map(({ word }, index) => ({ ...spoken[index], start: hold(toPlace(word.from + block.by)), end: hold(toPlace(word.to + block.by)) })) };
    });
  });
  lines.forEach((line, index) => {
    if (!line.isPlaced) {
      line.end = Math.min(lines[index + 1]?.isPlaced ? end : (lines[index + 1]?.start ?? end), line.end + toTicks(STAYS), end);
    }
  });
  return lines;
};

/** What someone moved stays where it is, and the others make room for it. */
const makeRoom = (lines: CaptionLine[], length: number): CaptionLine[] => {
  const placed = sortBy(
    lines.filter(({ isPlaced }) => isPlaced),
    'start',
  )
    .map((line, index, all) => ({ ...line, start: Math.max(0, line.start), end: Math.min(length, line.end, all[index + 1]?.start ?? length) }))
    .filter(({ start, end }) => end > start);
  const others = lines.flatMap((line) => {
    if (line.isPlaced) {
      return [];
    }
    const [start, end] = placed.reduce(
      ([from, to], other) => (other.start >= to || other.end <= from ? [from, to] : other.start <= from ? [other.end, to] : [from, other.start]),
      [line.start, line.end],
    );
    return end - start >= Math.min(SHORTEST, line.end - line.start) ? [{ ...line, start, end }] : [];
  });
  return sortBy([...placed, ...others], 'start');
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
  const all = sung.length > 0 ? sortBy([...spoken, ...sung], 'start') : spoken;
  const lines = all.some(({ isPlaced }) => isPlaced) ? makeRoom(all, getLength(timeline)) : all;
  known.set(timeline, lines);
  return lines;
};

/** The caption that shows at a time, and which of its words is being said. */
export const getCaptionAt = (timeline: Timeline, time: number): { line: CaptionLine; active: number } | null => {
  const line = getCaptionLines(timeline).find(({ start, end }) => time >= start && time < end);
  return line ? { line, active: Math.max(0, line.words.findLastIndex(({ start }) => time >= start)) } : null;
};

interface Span {
  from: number;
  to: number;
}

/** Less than this, in seconds, is too short to have a word in it. */
const NOTHING = 0.25;

/** What is left of a part without the others. */
const leaveOut = (part: Span, others: readonly Span[]): Span[] =>
  others.reduce((left, { from, to }) => left.flatMap((item) => (from >= item.to || to <= item.from ? [item] : [{ from: item.from, to: from }, { from: to, to: item.to }].filter((rest) => rest.to > rest.from))), [part]);

const join = (parts: readonly Span[]): Span[] =>
  sortBy(parts, 'from').reduce<Span[]>((all, part) => {
    const last = all.at(-1);
    return last && part.from <= last.to ? [...all.slice(0, -1), { from: last.from, to: Math.max(last.to, part.to) }] : [...all, part];
  }, []);

const getUnheardParts = ({ captions }: Timeline, clip: Clip): Span[] => {
  const part = { from: toSeconds(clip.offset), to: toSeconds(clip.offset + getSpan(clip)) };
  if (!captions?.words[clip.mediaId]) {
    return [part];
  }
  const heard = captions.heard?.[clip.mediaId];
  return heard ? leaveOut(part, heard).filter(({ from, to }) => to - from > NOTHING) : [];
};

/** The files with sound that nobody has listened to yet, with the part of them that is used, in seconds. With a clip, only what is used in that one. */
export const getUnheard = (timeline: Timeline, getMedia: (id: string) => Media | undefined, isSong = false, clipId?: string): { mediaId: string; from: number; to: number }[] => {
  const parts = new Map<string, Span>();
  (isSong ? getSongClips(timeline) : getVideoClips(timeline))
    .filter((clip) => (clipId === undefined || clip.id === clipId) && isSpoken(timeline, clip) && getMedia(clip.mediaId)?.hasSound)
    .forEach((clip) =>
      getUnheardParts(timeline, clip).forEach(({ from, to }) => {
        const part = parts.get(clip.mediaId);
        parts.set(clip.mediaId, { from: Math.min(part?.from ?? from, from), to: Math.max(part?.to ?? to, to) });
      }),
    );
  return [...parts].map(([mediaId, part]) => ({ mediaId, ...part }));
};

const changeWords = (timeline: Timeline, mediaId: string, change: (words: CaptionWord[]) => CaptionWord[]): Timeline =>
  timeline.captions
    ? { ...timeline, captions: { ...timeline.captions, words: { ...timeline.captions.words, [mediaId]: change(timeline.captions.words[mediaId] ?? []) } } }
    : timeline;

/** Makes sure that a caption begins and ends exactly here, also when it's a piece of a longer one. */
const detach = (words: CaptionWord[], first: number, last: number): CaptionWord[] => {
  const owners = getOwners(words);
  const begin = (word: CaptionWord, owner: number | undefined): CaptionWord => {
    const { block, look } = owner === undefined ? {} : words[owner];
    return { ...word, startsLine: true, ...(block && { block }), ...(look && { look }) };
  };
  return words.map((word, index) => (index === first || index === last + 1 ? begin(word, owners[index]) : word));
};

/** Gives one caption a look of its own, or takes it away. */
export const setCaptionLook = (timeline: Timeline, { mediaId, first, last }: CaptionLine, look: CaptionLook | undefined): Timeline =>
  changeWords(timeline, mediaId, (all) => detach(all, first, last).map((word, index) => (index === first ? { ...word, look } : word)));

/** Gives all captions the same look, also the ones that had one of their own. */
export const setLookOfAll = (timeline: Timeline, look: CaptionLook): Timeline => {
  const { captions } = timeline;
  if (!captions) {
    return timeline;
  }
  const words = Object.fromEntries(Object.entries(captions.words).map(([id, all]) => [id, all.some((word) => word.look) ? all.map((word) => (word.look ? omit(word, 'look') : word)) : all]));
  return { ...timeline, captions: { ...captions, ...look, words } };
};

const getLetters = (text: string): string => text.toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** Writes something else in a caption. Without any words, it goes away. */
export const editCaption = (timeline: Timeline, { mediaId, first, last }: CaptionLine, text: string): Timeline =>
  changeWords(timeline, mediaId, (all) => {
    const words = detach(all, first, last);
    const before = words.slice(first, last + 1);
    const next = text.trim().split(/\s+/).filter(Boolean);
    if (before.length === 0) {
      return all;
    }
    const { block, look } = before[0];
    const lit = new Set(before.filter(({ isLit }) => isLit).map((word) => getLetters(word.text)));
    const [from, to] = [before[0].from, before[before.length - 1].to];
    const letters = next.reduce((sum, word) => sum + word.length + 1, 0);
    let passed = 0;
    const written = next.map((word, index) => {
      // The same number of words keeps the time of each one. Otherwise longer words take longer
      const start = from + ((to - from) * passed) / letters;
      passed += word.length + 1;
      const timed = next.length === before.length ? { ...before[index], text: word } : { text: word, from: start, to: from + ((to - from) * passed) / letters, ...(lit.has(getLetters(word)) && { isLit: true }) };
      return { ...timed, startsLine: index === 0 || undefined, ...(index === 0 && block && { block }), ...(index === 0 && look && { look }) };
    });
    // What was after it stays after it
    return [...words.slice(0, first), ...written, ...words.slice(last + 1)];
  });

/** The parts of the video where no other caption has words. */
const getFreeParts = (timeline: Timeline, line: CaptionLine): { start: number; end: number }[] => {
  const taken = sortBy(
    getCaptionLines(timeline)
      .filter(({ id }) => id !== line.id)
      // The last word of a caption can stay shorter, but someone made this one end there
      .map((other) => ({ start: other.start, end: other.isPlaced ? other.end : Math.min(other.end, getSpokenEnd(other)) })),
    'start',
  );
  let from = 0;
  const free = taken.map(({ start, end }) => {
    const part = { start: from, end: start };
    from = Math.max(from, end);
    return part;
  });
  return [...free, { start: from, end: getLength(timeline) }].filter(({ start, end }) => end > start);
};

/** Puts a caption somewhere else, or makes it shorter or longer. It never goes over another one. */
export const placeCaption = (timeline: Timeline, line: CaptionLine, time: number, part: 'whole' | 'start' | 'end'): Timeline => {
  const clip = timeline.clips.find(({ id }) => id === line.clipId);
  if (!clip) {
    return timeline;
  }
  const free = getFreeParts(timeline, line);
  const length = line.end - line.start;
  let { start, end } = line;
  if (part === 'whole') {
    const places = free.filter((item) => item.end - item.start >= length).map((item) => Math.min(item.end - length, Math.max(item.start, time)));
    start = minBy(places, (place) => Math.abs(place - time)) ?? line.start;
    end = start + length;
  } else if (part === 'start') {
    const from = free.findLast((item) => item.start < line.end)?.start ?? line.start;
    start = Math.min(line.end - SHORTEST, Math.max(Math.min(from, line.start), time));
  } else {
    const to = free.find((item) => item.end > line.start)?.end ?? line.end;
    end = Math.max(line.start + SHORTEST, Math.min(Math.max(to, line.end), time));
  }
  if (start === line.start && end === line.end) {
    return timeline;
  }
  const toFile = (place: number) => toSeconds(clip.offset) + toSeconds(place - clip.start) * getSpeed(clip);
  return changeWords(timeline, line.mediaId, (all) => {
    const words = detach(all, line.first, line.last);
    const moved = part === 'whole' ? toFile(start) - toFile(line.start) : 0;
    words[line.first] = { ...words[line.first], block: { from: toFile(start), to: toFile(end), by: (words[line.first].block?.by ?? 0) + moved } };
    return words;
  });
};

/** Makes two captions out of one, at the word that begins closest to a time. */
export const splitCaption = (timeline: Timeline, line: CaptionLine, time: number): Timeline => {
  const clip = timeline.clips.find(({ id }) => id === line.clipId);
  const second = minBy(range(1, line.words.length), (index) => Math.abs(line.words[index].start - time));
  if (!clip || second === undefined) {
    return timeline;
  }
  return changeWords(timeline, line.mediaId, (all) => {
    const words = detach(all, line.first, line.last);
    const { block, look } = words[line.first];
    // A caption that was moved is cut where its words are now
    const cut = toSeconds(clip.offset) + toSeconds(line.words[second].start - clip.start) * getSpeed(clip);
    words[line.first + second] = { ...words[line.first + second], startsLine: true, ...(look && { look }), ...(block && { block: { ...block, from: cut } }) };
    if (block) {
      words[line.first] = { ...words[line.first], block: { ...block, to: cut } };
    }
    return words;
  });
};

/** Gives a word the color for highlighted words, or takes it away. The place is the one in its caption. */
export const toggleLit = (timeline: Timeline, { mediaId, first }: CaptionLine, place: number): Timeline =>
  changeWords(timeline, mediaId, (words) => words.map((word, index) => (index === first + place ? { ...word, isLit: word.isLit ? undefined : true } : word)));

/** Moves a caption earlier or later, in seconds, without going over the ones beside it. */
export const moveCaption = (timeline: Timeline, line: CaptionLine, seconds: number): Timeline => {
  const { mediaId, first, last } = line;
  if (line.isPlaced) {
    return placeCaption(timeline, line, line.start + toTicks(seconds), 'whole');
  }
  return changeWords(timeline, mediaId, (words) => {
    const least = (words[first - 1]?.to ?? 0) - words[first].from;
    const most = (words[last + 1]?.from ?? Infinity) - words[last].to;
    const change = Math.min(Math.max(seconds, Math.min(0, least)), Math.max(0, most));
    return words.map((word, index) => (index >= first && index <= last ? { ...word, from: word.from + change, to: word.to + change } : word));
  });
};

/** Only what wasn't listened to before is new, so nothing that someone changed is written over. */
const addWords = (before: CaptionWord[], heard: readonly Span[], found: CaptionWord[]): CaptionWord[] => {
  const added = new Set(found.filter(({ from, to }) => !heard.some((part) => (from + to) / 2 >= part.from && (from + to) / 2 < part.to)));
  const all = sortBy([...before, ...added], 'from');
  // It isn't a part of the caption before it
  return all.map((word, index) => (index > 0 && added.has(word) && !added.has(all[index - 1]) ? { ...word, startsLine: true } : word));
};

export const addHeard = (captions: Captions | undefined, found: Record<string, CaptionWord[]>, parts: readonly (Span & { mediaId: string })[]): Captions => {
  const words = { ...captions?.words };
  const heard = { ...captions?.heard };
  Object.entries(found).forEach(([mediaId, next]) => {
    const spans = parts.filter((part) => part.mediaId === mediaId).map(({ from, to }) => ({ from, to }));
    words[mediaId] = words[mediaId] ? addWords(words[mediaId], heard[mediaId] ?? [], next) : next;
    heard[mediaId] = join([...(heard[mediaId] ?? []), ...spans]);
  });
  return { style: CAPTION_STYLES[0].id, ...captions, words, heard };
};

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
