import { atom } from 'nanostores';
import { canEncodeVideo } from 'mediabunny';
import { SHAPE_RATIOS, toSeconds, type Shape } from './types';

/** The short side of the video, in pixels. */
export const RESOLUTIONS = [720, 1080, 1440, 2160] as const;
export const FRAME_RATES = ['match', 24, 25, 30, 50, 60] as const;
export const QUALITIES = ['small', 'balanced', 'best'] as const;

export type Resolution = (typeof RESOLUTIONS)[number];
export type FrameRate = (typeof FRAME_RATES)[number];
export type Quality = (typeof QUALITIES)[number];

export interface ExportSettings {
  resolution: Resolution;
  frameRate: FrameRate;
  quality: Quality;
}

export const AUDIO_BITRATE = 192_000;
const BITRATES: Record<Resolution, number> = { 720: 6e6, 1080: 12e6, 1440: 24e6, 2160: 50e6 };
const QUALITY_FACTORS: Record<Quality, number> = { small: 0.6, balanced: 1, best: 1.6 };
const FAST_FACTOR = 1.6;

const SETTINGS_KEY = 'everspass-video-export';
const SPEED_KEY = 'everspass-video-export-speed';
const DEFAULT_SETTINGS: ExportSettings = { resolution: 1080, frameRate: 'match', quality: 'balanced' };

const readJson = (key: string): Record<string, unknown> => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? '{}') ?? {};
  } catch {
    // Missing on the server, and blocked in some private windows
    return {};
  }
};

const writeJson = (key: string, value: object): void => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Still used until the page closes
  }
};

const readSettings = (): ExportSettings => {
  const saved = readJson(SETTINGS_KEY);
  return {
    resolution: RESOLUTIONS.find((item) => item === saved.resolution) ?? DEFAULT_SETTINGS.resolution,
    frameRate: FRAME_RATES.find((item) => item === saved.frameRate) ?? DEFAULT_SETTINGS.frameRate,
    quality: QUALITIES.find((item) => item === saved.quality) ?? DEFAULT_SETTINGS.quality,
  };
};

/** The last choice, so the next export takes one tap. */
export const $exportSettings = atom<ExportSettings>(readSettings());

export const changeExportSettings = (change: Partial<ExportSettings>): void => {
  const settings = { ...$exportSettings.get(), ...change };
  $exportSettings.set(settings);
  writeJson(SETTINGS_KEY, settings);
};

/** Encoders only take even numbers. */
const toEven = (value: number): number => Math.round(value / 2) * 2;

export const getExportSize = (shape: Shape, resolution: Resolution): { width: number; height: number } => {
  const ratio = SHAPE_RATIOS[shape];
  return ratio >= 1
    ? { width: toEven(resolution * ratio), height: resolution }
    : { width: resolution, height: toEven(resolution / ratio) };
};

export const getVideoBitrate = ({ resolution, quality }: ExportSettings, framesPerSecond: number): number =>
  Math.round(BITRATES[resolution] * QUALITY_FACTORS[quality] * (framesPerSecond > 31 ? FAST_FACTOR : 1));

export const estimateBytes = (settings: ExportSettings, framesPerSecond: number, length: number): number =>
  ((getVideoBitrate(settings, framesPerSecond) + AUDIO_BITRATE) / 8) * toSeconds(length);

/** The sizes this device says it can make. */
export const findResolutions = async (shape: Shape): Promise<Resolution[]> => {
  const checks = await Promise.all(
    RESOLUTIONS.map((resolution) =>
      canEncodeVideo('avc', { ...getExportSize(shape, resolution), bitrate: BITRATES[resolution] }).catch(() => false),
    ),
  );
  return RESOLUTIONS.filter((_, index) => checks[index]);
};

/** Remembers how fast this device was, to say how long the next one takes. */
export const saveSpeed = (resolution: Resolution, framesPerSecond: number): void =>
  writeJson(SPEED_KEY, { ...readJson(SPEED_KEY), [resolution]: framesPerSecond });

export const readSpeed = (resolution: Resolution): number | null => {
  const speed = readJson(SPEED_KEY)[resolution];
  return typeof speed === 'number' && speed > 0 ? speed : null;
};

/** As sharp as the clips are, but never below the usual size, unless this device can't make it. */
export const findBestSettings = (canMake: readonly Resolution[], sharpest: number): ExportSettings => {
  const useful = canMake.filter((resolution) => resolution <= Math.max(sharpest, DEFAULT_SETTINGS.resolution));
  return { ...DEFAULT_SETTINGS, resolution: useful.at(-1) ?? canMake[0] ?? DEFAULT_SETTINGS.resolution };
};
