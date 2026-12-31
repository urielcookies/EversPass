import type { View } from './framing';
import type { Motion } from './steady';

/**
 * Times are whole ticks, so cuts never drift. This many per second divides evenly into
 * frames at 23.976, 24, 25, 29.97, 30, 50 and 60 a second, and into 48 kHz sound.
 */
export const TICKS_PER_SECOND = 240_000;

export const toTicks = (seconds: number): number => Math.round(seconds * TICKS_PER_SECOND);
export const toSeconds = (ticks: number): number => ticks / TICKS_PER_SECOND;

export const SHAPES = ['landscape', 'portrait', 'square'] as const;
export type Shape = (typeof SHAPES)[number];
/** Square isn't offered anymore, but older videos can still have it. */
export const OFFERED_SHAPES: readonly Shape[] = ['landscape', 'portrait'];

/** Width divided by height. */
export const SHAPE_RATIOS: Record<Shape, number> = { landscape: 16 / 9, portrait: 9 / 16, square: 1 };

/** Layers are pictures and videos on top of the main one. Effects only change the main one. */
export type TrackKind = 'video' | 'music' | 'layer' | 'text' | 'effect';

export interface Track {
  id: string;
  kind: TrackKind;
  isMuted?: boolean;
  isLocked?: boolean;
}

/** Where something on top of the video is. Everything is a part of the frame's size, so it fits every shape. */
export interface Place {
  /** The middle of it, from 0 to 1. */
  x: number;
  y: number;
  /** How much of the frame's width it takes. */
  size: number;
  /** In degrees. */
  turn: number;
  opacity: number;
}

export type TextAlign = 'left' | 'middle' | 'right';

/** The box behind words. */
export interface TextBackground {
  /** Like #ffffff. */
  color: string;
  opacity: number;
  /** How round its corners are, as a part of the frame's short side. */
  round: number;
}

export interface TextOutline {
  color: string;
  opacity: number;
  /** As a part of how large the letters are. */
  width: number;
}

export interface TextShadow {
  color: string;
  opacity: number;
  kind: 'soft' | 'hard' | 'glow';
}

/** What someone chose for their words. Whatever is missing is up to the design, and null means that there is none. */
export interface TextLook {
  background?: TextBackground | null;
  outline?: TextOutline | null;
  shadow?: TextShadow | null;
  isBold?: boolean;
  isItalic?: boolean;
  isUnderlined?: boolean;
  align?: TextAlign;
}

export interface TitleText extends TextLook {
  title: string;
  subtitle: string;
  design: string;
  /** Where it's not the one of the design. */
  font?: string;
  /** Like #ffffff. */
  color: string;
  /** For the second line and what is around the words, where it's not the one of a finished title. */
  accent?: string;
  /** How it comes in, where that's not how the design does it. */
  motion?: TitleMotion;
  /** How it goes away, where that's not how the design does it. */
  away?: TitleAway;
  /** How many seconds it takes to come in, where someone chose that. */
  comeTime?: number;
  /** How many seconds it takes to go away, where someone chose that. */
  awayTime?: number;
  /** What helps to read it on a bright or busy picture, where that's not what the design has. */
  backing?: TitleBacking;
  /** The one it was made from, by its id. */
  template?: string;
  /** A picture instead of words: one of the shapes, or an emoji. The title is only its name then. */
  sticker?: string;
  /** What a sticker does again and again. */
  loop?: StickerLoop;
}

export type StickerLoop = 'wiggle' | 'beat' | 'float' | 'spin';

export const TITLE_MOTIONS = ['rise', 'open', 'pop', 'slam', 'soft', 'slow', 'focus', 'slide', 'words', 'type', 'fast', 'letters', 'drift', 'none'] as const;
export type TitleMotion = (typeof TITLE_MOTIONS)[number];
export const TITLE_AWAYS = ['soft', 'cut', 'blur'] as const;
export type TitleAway = (typeof TITLE_AWAYS)[number];
export const TITLE_BACKINGS = ['shadow', 'outline', 'glow', 'box', 'none'] as const;
export type TitleBacking = (typeof TITLE_BACKINGS)[number];

export type TransitionId = 'blend' | 'black' | 'flash' | 'whip' | 'zoom' | 'slide' | 'lift' | 'blur' | 'wipe' | 'circle' | 'glitch';
export type EffectId = 'dream' | 'leak' | 'film' | 'vhs' | 'shake' | 'pulse' | 'glitch' | 'soft' | 'bars';

export interface Effect {
  id: EffectId;
  /** From 0 to 1. */
  strength: number;
}

/** How a video's colors change. The id is one of the ready-made looks, or a table someone added. */
export interface Look {
  id: string;
  /** From 0 to 1. */
  strength: number;
}

/** Makes what one camera filmed look like it came from another one. It comes before everything else. */
export interface CameraMatch {
  /** The other camera's name, or null when its files don't say it. */
  to: string | null;
  /** How strong each part of the change is, for red, green and blue. */
  factors: readonly (readonly number[])[];
  /** How the other camera films, because that's how these clips look now. */
  log?: LogKind;
}

/** How much of a color is added to the dark, middle or bright parts, as red, green and blue from -1 to 1. */
export type Wheel = readonly [number, number, number];

export const CURVES = ['all', 'red', 'green', 'blue'] as const;
/** Points from dark to bright, as what goes in and what comes out, from 0 to 1. */
export type Curves = Partial<Record<(typeof CURVES)[number], (readonly [number, number])[]>>;

/** Color work on one clip. What isn't there stays as it is. */
export interface Grade {
  /** Steps of light, like on a camera. */
  exposure?: number;
  /** The rest go from -1 to 1. */
  contrast?: number;
  highlights?: number;
  shadows?: number;
  warmth?: number;
  tint?: number;
  saturation?: number;
  dark?: Wheel;
  middle?: Wheel;
  bright?: Wheel;
  curves?: Curves;
  /** Takes away grain, from 0 to 1. */
  clean?: number;
}

/** Red, green and blue from 0 to 1. */
export type Rgb = readonly [number, number, number];

/** One color that turns into another, like a wall with new paint. */
export interface ColorSwap {
  from: Rgb;
  /** Nothing changes until someone chose it. */
  to?: Rgb;
  /** How different a color can be and still change too, from 0 to 1. */
  reach: number;
  /** How softly that ends, from 0 to 1. */
  softness: number;
}

export type ColorStepKind = 'match' | 'camera' | 'adjust' | 'look' | 'swap';

/** One step of color work. They happen in their order, and each one gets what the one before it made. */
export interface ColorStep {
  /** The kind itself for the step that uses the clip's own match, camera, grade or look, or the look of the whole video. */
  id: string;
  kind: ColorStepKind;
  /** What someone called it. */
  name?: string;
  isOff?: boolean;
  /** Only for steps that don't use what the clip has. */
  look?: Look;
  grade?: Grade;
  swap?: ColorSwap;
  /** How much of an adjust or swap step is there. LUTs and looks know that themselves. */
  strength?: number;
  /** It waits for the steps of its camera, where the LUT for all of its clips is. */
  isAfter?: boolean;
  /** Changes a part of the picture and not all of it. */
  only?: StepArea;
}

/** A person or a thing that was followed, or everything around it. */
export interface StepArea {
  /** The ids of its cutouts. */
  cutouts: string[];
  isAround?: boolean;
  /** How soft its edge is, from 0 to 1. */
  softness: number;
}

/** Something that stays at the same place of the frame while the clip plays. */
export interface KeepInPlace {
  /** Where it is in the picture, in seconds into the file, so it stays right through every cut. */
  path: { times: number[]; xs: number[]; ys: number[] };
  /** Where it goes in the frame, from 0 to 1. */
  x: number;
  y: number;
  /** How much closer the picture is, so there is room to move it. */
  zoom: number;
  /** How slowly the picture follows, in seconds. */
  softness: number;
}

/** Color work for every clip of one camera. */
export interface CameraSteps {
  /** The camera, and how it filmed. */
  key: string;
  mediaIds: string[];
  steps: ColorStep[];
}

/** Where a clip is at one moment. Between two of them it moves. Clips of the video itself use the numbers of a view. */
export interface MovePoint extends Place {
  /** From the start of the clip, in ticks. It can be outside of the clip after a cut, so the move goes on like before. */
  at: number;
  ease?: KeyEase;
}

/** What can change while a clip plays, besides how fast it is. */
export const KEY_NAMES = [
  'x', 'y', 'size', 'turn', 'opacity', 'blur', 'volume', 'look', 'effect', 'cropLeft', 'cropRight', 'cropTop', 'cropBottom',
  'exposure', 'contrast', 'highlights', 'shadows', 'warmth', 'tint', 'saturation',
] as const;
export type KeyName = (typeof KEY_NAMES)[number];

/** How a value gets to its next point: always equally fast, with a slow start, with a slow end, or not until it's there. Missing means soft on both sides. */
export const KEY_EASES = ['even', 'start', 'end', 'hold'] as const;
export type KeyEase = (typeof KEY_EASES)[number];

/** A value at one moment, in ticks from the start of the clip, like a move point. */
export interface KeyPoint {
  at: number;
  value: number;
  ease?: KeyEase;
}

/** How much of the picture is gone at every side, from 0 to 1. */
export interface Crop {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export type MoveId = 'slide' | 'grow' | 'shrink' | 'path';

/** How fast a clip is at a place in its file. Between two of them, the speed changes smoothly. */
export interface RampPoint {
  /** In ticks from the start of the file, so it stays with its picture through every cut. */
  at: number;
  speed: number;
}

export interface Clip {
  id: string;
  trackId: string;
  mediaId: string;
  /** Where it begins on the timeline. */
  start: number;
  duration: number;
  /** How far into the file it begins. */
  offset: number;
  /** Whether the picture covers the whole frame, or all of it shows. */
  fit: 'fill' | 'fit';
  /** Where the picture was moved to, and how large it is. */
  view?: View;
  /** How many times faster than it was filmed. Missing means 1, like everything below that isn't there. */
  speed?: number;
  /** In order. They decide how fast it is while there are any, and it has no sound then. */
  ramp?: RampPoint[];
  /** Plays from its end to its start. Offset is still where the earliest picture is. */
  isReversed?: boolean;
  /** Only the picture at its offset shows, for as long as the clip is. */
  isFrozen?: boolean;
  /** From 0 to 2. */
  volume?: number;
  /** Someone wants to hear this clip, so the song gets quieter while it plays. */
  isHeard?: boolean;
  /** Only the sound of a video, which was taken out of it, or a voice that was recorded here. */
  isSound?: boolean;
  /** It keeps its sound at another speed. */
  hasSpeedSound?: boolean;
  /** How close it is at the start and at the end, where 1 is normal. Over is for quick ones, in ticks. */
  zoom?: { from: number; to: number; over?: number; /** Also goes slowly to the right with 1, or to the left with -1. */ across?: number };
  /** Blends with the clip before it for this long, in ticks. */
  dissolve?: number;
  /** How it does that. Missing means a plain blend. */
  transition?: TransitionId;
  effect?: Effect;
  /** What shows around a picture that doesn't fill the frame. Missing means black. */
  backdrop?: 'blur';
  /** Goes on this long after its end while it gets quiet, in ticks, to hide a join in a song. */
  tail?: number;
  /** Comes in and goes away softly, in ticks. */
  fadeIn?: number;
  fadeOut?: number;
  /** Only on top of the video. */
  place?: Place;
  /** In order. They decide where it is while there are any. */
  points?: MovePoint[];
  /** Values that change while it plays, each with points of its own, in order. */
  keys?: Partial<Record<KeyName, KeyPoint[]>>;
  /** How much of a clip of the video itself is there. What is on top has that in its place. */
  opacity?: number;
  /** From 0 to 1. */
  blur?: number;
  crop?: Crop;
  /** The points come from a ready-made move. */
  move?: MoveId;
  text?: TitleText;
  /** What a title is behind, as the ids of cutouts. A title over several clips can have one for each. */
  behind?: string[];
  look?: Look;
  match?: CameraMatch;
  /** Turns what the camera filmed into normal colors. It comes before all other color work. */
  camera?: Look;
  grade?: Grade;
  /** The order of its color work, with more steps in between. Missing means the usual order. */
  steps?: ColorStep[];
  /** How much shaking is taken away, from 0 to 1. */
  steady?: number;
  /** Only for clips of the video itself. */
  keep?: KeepInPlace;
  /** Plays the sound with less noise, once that was made for its file. */
  hasCleanVoice?: boolean;
  /** Another style can replace it. */
  isFromStyle?: boolean;
}

/** One word someone says, in seconds into the file, so it stays with its clip through every cut. */
export interface CaptionWord {
  text: string;
  from: number;
  to: number;
  /** Someone wrote this caption, so it always begins here. */
  startsLine?: boolean;
  /** Someone gave it the color for highlighted words. */
  isLit?: boolean;
  /** Where someone put the caption that begins here, in seconds into the file, and how much later than they were said its words show. It goes on until the next word that starts a line. */
  block?: { from: number; to: number; by: number };
  /** What the caption that begins here has of its own, instead of what all of them have. */
  look?: CaptionLook;
}

export type CaptionLook = Partial<Pick<Captions, 'style' | 'y' | 'size' | 'font' | 'color' | 'activeColor' | 'background' | 'outline' | 'shadow' | 'moves'>>;

/** How the words of a caption come: all at once, each when it's said, letter by letter, or popping up. */
export type CaptionMoves = 'whole' | 'words' | 'typed' | 'pop';

/** What people say in a video, written on it. */
export interface Captions extends Pick<TextLook, 'background' | 'outline' | 'shadow'> {
  style: string;
  /** For every file that was listened to, also when nobody talks in it. */
  words: Record<string, CaptionWord[]>;
  /** Which parts of a file were listened to, in seconds. A file with words that isn't in here was listened to completely. */
  heard?: Record<string, { from: number; to: number }[]>;
  /** Where the middle of it goes, from the top of the frame. Missing means where the style has it. */
  y?: number;
  /** How many times larger than the style has it. */
  size?: number;
  /** Where it's not the one of the style. */
  font?: string;
  color?: string;
  /** For the word that is being said, when the style lights it up. */
  activeColor?: string;
  /** Where that's not how the style does it. */
  moves?: CaptionMoves;
}

/** Where a person or a thing is in every picture of a part of a file, so a title can go behind it. */
export interface Cutout {
  id: string;
  mediaId: string;
  width: number;
  height: number;
  /** In seconds into the file, in order. Photos have none, because they are one picture for as long as they show. */
  times: number[];
  /** Where each picture begins in the masks. */
  starts: number[];
  /**
   * From 0, which isn't part of it, to 255, and in between for soft edges. After a 0 or a 255 comes how often it repeats,
   * seven bits at a time with the smallest first, where the eighth bit says that more follow.
   */
  masks: Uint8Array;
}

export interface Timeline {
  shape: Shape;
  /** From top to bottom. */
  tracks: Track[];
  clips: Clip[];
  /** For every clip that has none of its own. */
  look?: Look;
  /** For every clip that was filmed in log. */
  camera?: Look;
  /** Color work after everything that clips have of their own: first for the clips of a camera, then for the whole video. */
  cameraSteps?: CameraSteps[];
  steps?: ColorStep[];
  captions?: Captions;
  /** How loud the song stays while a clip is heard, from 0 to 1. */
  songUnder?: number;
  /** How long the video takes to come in from black and to go away, in ticks. */
  fadeIn?: number;
  fadeOut?: number;
  /** The clips before a style changed them, so another one can start from the same place. */
  styledFrom?: Omit<Clip, 'id' | 'trackId' | 'start'>[];
  /** The song before a style moved it. */
  styledSong?: Pick<Clip, 'id' | 'offset' | 'duration'>;
}

/** Why a saved video can't be opened by this version of the page. */
export type ProjectProblem = 'newer' | 'broken';

export interface VideoProject {
  id: string;
  /** Of the format, see convertProject. Without one it is the first. */
  version?: number;
  name: string;
  timeline: Timeline;
  updatedAt: number;
  thumbnail?: Blob;
  /** Only in the list, and never saved. Its timeline is empty there. */
  problem?: ProjectProblem;
}

/** Why a file can't be used here. */
export type MediaProblem = 'format' | 'chroma' | 'device' | 'browser' | 'empty' | 'memory' | 'hevc' | 'picture' | 'unread';

/** Where a song's beats are. */
export interface Beats {
  /** In seconds into the file. */
  times: number[];
  /** The first beat that starts a bar. Every fourth one after it does too. */
  firstBar: number;
  perMinute: number;
  /** Slow or soft music can have beats nobody could find. */
  isClear: boolean;
}

export type MediaKind = 'video' | 'music' | 'picture';

/** Ways of filming that keep more light, and look gray until they're developed. */
export type LogKind = 'slog3-cine' | 'slog3';

/** What is known about a file someone added. The file itself is stored apart. */
export interface Media {
  id: string;
  projectId: string;
  name: string;
  kind: MediaKind;
  size: number;
  duration: number;
  width: number;
  height: number;
  hasSound: boolean;
  /** Someone recorded it here, so it isn't a song. */
  isVoice?: boolean;
  /** Small pictures side by side, evenly spread over the video. */
  strip?: Blob;
  stripCount?: number;
  /** How loud each moment is, from 0 to 255. */
  peaks?: Uint8Array;
  /** Only songs have these. */
  beats?: Beats;
  /** How it was filmed, when the camera says it was in log. Null means someone looked and it wasn't. */
  log?: LogKind | null;
  /** What filmed it. Null means someone looked and the file doesn't say. */
  camera?: string | null;
  /** When it was filmed, in milliseconds. Null means someone looked and nothing says it. */
  filmedAt?: number | null;
  /** How the camera moved, once someone wanted a clip of it steady. */
  motion?: Motion;
  /** Its sound with less noise. */
  cleanSound?: Blob;
  /** The same video, small and quick to read, to follow a finger. */
  copy?: Blob;
  /** This device can't read it, so our own decoder makes its copy, and only that one plays. */
  isUnreadable?: boolean;
  /** The folders it was added from, like "Trip/Day 1". */
  folder?: string;
  /** The first of those folders, when it isn't copied. Browsers can ask for all of its files at once. */
  folderLink?: FileSystemDirectoryHandle;
  /** It came in a project file, and this device hasn't tried to read it yet. */
  isFromElsewhere?: boolean;
}

/** A voice that was recorded here is a sound too, but no style or beat comes from it. */
export const isSongFile = (media: Pick<Media, 'kind' | 'isVoice'> | undefined): boolean => media?.kind === 'music' && !media.isVoice;

export const PEAKS_PER_SECOND = 50;
