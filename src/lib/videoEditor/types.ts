/**
 * Times are whole ticks, so cuts never drift. This many per second divides evenly into
 * frames at 23.976, 24, 25, 29.97, 30, 50 and 60 a second, and into 48 kHz sound.
 */
export const TICKS_PER_SECOND = 240_000;

export const toTicks = (seconds: number): number => Math.round(seconds * TICKS_PER_SECOND);
export const toSeconds = (ticks: number): number => ticks / TICKS_PER_SECOND;

export const SHAPES = ['landscape', 'portrait', 'square'] as const;
export type Shape = (typeof SHAPES)[number];

/** Width divided by height. */
export const SHAPE_RATIOS: Record<Shape, number> = { landscape: 16 / 9, portrait: 9 / 16, square: 1 };

export type TrackKind = 'video' | 'music';

export interface Track {
  id: string;
  kind: TrackKind;
  isMuted?: boolean;
  isLocked?: boolean;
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
}

export interface Timeline {
  shape: Shape;
  /** From top to bottom. */
  tracks: Track[];
  clips: Clip[];
}

export interface VideoProject {
  id: string;
  name: string;
  timeline: Timeline;
  updatedAt: number;
  thumbnail?: Blob;
}

/** Why a file can't be used here. */
export type MediaProblem = 'format' | 'chroma' | 'device' | 'browser' | 'empty' | 'memory' | 'hevc';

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

/** What is known about a file someone added. The file itself is stored apart. */
export interface Media {
  id: string;
  projectId: string;
  name: string;
  kind: TrackKind;
  size: number;
  duration: number;
  width: number;
  height: number;
  hasSound: boolean;
  /** Small pictures side by side, evenly spread over the video. */
  strip?: Blob;
  stripCount?: number;
  /** How loud each moment is, from 0 to 255. */
  peaks?: Uint8Array;
  /** Only songs have these. */
  beats?: Beats;
  /** The same video, small and quick to read, to follow a finger. */
  copy?: Blob;
}

export const PEAKS_PER_SECOND = 50;
