import { atom } from 'nanostores';
import { describeConfig } from './decoders';
import type { OpenMedia } from './media';

/** Light plays the small copies, and full the originals. Automatic changes only when this device can't keep up. */
export const PREVIEWS = ['auto', 'light', 'full'] as const;
export type Preview = (typeof PREVIEWS)[number];

const KEY = 'everspass-video-preview';
/** Clips from one camera are all as heavy, so one that was too much says enough about the rest. */
const heavyKinds = new Set<string>();

const read = (): Preview => {
  try {
    return PREVIEWS.find((item) => item === localStorage.getItem(KEY)) ?? 'auto';
  } catch {
    // Missing on the server, and blocked in some private windows
    return 'auto';
  }
};

export const $preview = atom<Preview>(read());

export const setPreview = (preview: Preview): void => {
  $preview.set(preview);
  try {
    localStorage.setItem(KEY, preview);
  } catch {
    // Still used until the page closes
  }
};

const kinds = new WeakMap<OpenMedia, string>();

/** Known a moment after a clip opens, which is before anyone can play it. */
export const learnKind = async (media: OpenMedia): Promise<void> => {
  const config = await (media.original?.track ?? media.video)?.getDecoderConfig().catch(() => null);
  if (config) {
    kinds.set(media, describeConfig(config));
  }
};

/** Whether two clips are from the same camera, filmed the same way. */
export const isSameKind = (media: OpenMedia, other: OpenMedia): boolean => kinds.has(media) && kinds.get(media) === kinds.get(other);

export const playsLight = (media: OpenMedia): boolean => {
  const preview = $preview.get();
  return preview === 'light' || (preview === 'auto' && heavyKinds.has(kinds.get(media) ?? ''));
};

/** Says whether that changes anything, so people are only told once. */
export const markHeavy = (media: OpenMedia): boolean => {
  const kind = kinds.get(media);
  if ($preview.get() !== 'auto' || !kind || heavyKinds.has(kind)) {
    return false;
  }
  heavyKinds.add(kind);
  return true;
};
