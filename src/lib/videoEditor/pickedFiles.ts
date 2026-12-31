import { isAppleTouch } from './limits';
import type { Timeline } from './types';

export const TEMPORARY_FOLDER = 'video-exports';

/** Removes finished files from earlier, which can be gigabytes. */
export const clearExports = async (): Promise<void> => {
  try {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry(TEMPORARY_FOLDER, { recursive: true });
  } catch {
    // There was nothing to remove
  }
};

export const SOUND_ENDINGS = ['.mp3', '.m4a', '.wav', '.aac', '.flac', '.ogg'];
/** iPhones and iPads take "audio/*" for videos, so they gray out songs and offer the camera. */
export const SOUND_ACCEPT = isAppleTouch ? SOUND_ENDINGS.join() : 'audio/*';
export const MEDIA_ACCEPT = `video/*,audio/*,image/*,.mp4,.mov,.m4v,.mkv,.webm,${SOUND_ENDINGS.join()}`;

const isAndroid = navigator.userAgent.includes('Android');
/** Smaller files fit in the browser's buffer, and then it closes them right away. */
const SMALL_FILE = 3 * 2 ** 20;

export interface HeldFile {
  file: File;
  letGo: () => void;
}

/**
 * Android's photo picker can give a file a new date when nothing keeps it open, and browsers refuse
 * a file whose date changed. So it stays open until there's a copy, or for as long as it's used.
 */
export const holdFile = async (file: File): Promise<HeldFile> => {
  const plain = { file, letGo: () => undefined };
  if (!isAndroid) {
    return plain;
  }
  try {
    if (file.size <= SMALL_FILE) {
      return { ...plain, file: new File([await file.arrayBuffer()], file.name, { type: file.type, lastModified: file.lastModified }) };
    }
    const reader = file.stream().getReader();
    await reader.read();
    return { file, letGo: () => void reader.cancel().catch(() => undefined) };
  } catch {
    // Adding it says what is wrong
    return plain;
  }
};

export const getUsedCutouts = ({ clips }: Timeline): Set<string> => new Set(clips.flatMap(({ behind = [], steps = [] }) => [...behind, ...steps.flatMap(({ only }) => only?.cutouts ?? [])]));
