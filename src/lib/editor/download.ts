import { atom } from 'nanostores';

const SIZES = ['full', 'large', 'social'] as const;
const TYPES = ['jpeg', 'png'] as const;
const QUALITIES = ['high', 'small'] as const;

export type DownloadSize = (typeof SIZES)[number];
export type DownloadType = (typeof TYPES)[number];
export type DownloadQuality = (typeof QUALITIES)[number];

export interface DownloadSettings {
  size: DownloadSize;
  type: DownloadType;
  /** Only for JPEG. A PNG loses nothing. */
  quality: DownloadQuality;
}

const SETTINGS_KEY = 'everspass-download';
export const DEFAULT_DOWNLOAD: DownloadSettings = { size: 'full', type: 'jpeg', quality: 'high' };

const readSettings = (): DownloadSettings => {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}');
    return {
      size: SIZES.find((size) => size === saved?.size) ?? DEFAULT_DOWNLOAD.size,
      type: TYPES.find((type) => type === saved?.type) ?? DEFAULT_DOWNLOAD.type,
      quality: QUALITIES.find((quality) => quality === saved?.quality) ?? DEFAULT_DOWNLOAD.quality,
    };
  } catch {
    // Missing on the server, and blocked in some private windows.
    return DEFAULT_DOWNLOAD;
  }
};

/** The last choice, so the next download takes one tap. */
export const $downloadSettings = atom<DownloadSettings>(readSettings());

export const changeDownloadSettings = (change: Partial<DownloadSettings>): void => {
  const settings = { ...$downloadSettings.get(), ...change };
  $downloadSettings.set(settings);
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Still used until the page closes.
  }
};

export const downloadBlob = (blob: Blob, filename: string): void => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  // Safari starts the download after the click returns, so the URL has to outlive it.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
};

export const getEditedName = (name: string, type: DownloadType = 'jpeg'): string =>
  `${name.replace(/\.[^.]+$/, '')}-edited.${type === 'png' ? 'png' : 'jpg'}`;
