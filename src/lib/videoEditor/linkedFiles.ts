import { compact } from 'lodash-es';
import { isComputer } from './limits';

/** A file someone added. With a link, the browser can read the original again later, so it isn't copied. */
export interface AddedFile {
  file: File;
  link?: FileSystemFileHandle;
}

/** What browsers with links have, which TypeScript doesn't know yet. */
type LinkWithAccess = FileSystemFileHandle & {
  queryPermission?: (options: { mode: 'read' }) => Promise<PermissionState>;
  requestPermission?: (options: { mode: 'read' }) => Promise<PermissionState>;
};
type ItemWithLink = DataTransferItem & { getAsFileSystemHandle?: () => Promise<FileSystemHandle | null> };
interface PickerOptions {
  id: string;
  multiple: boolean;
  types: { description: string; accept: Record<string, string[]> }[];
}
type WindowWithPicker = Window & { showOpenFilePicker?: (options: PickerOptions) => Promise<FileSystemFileHandle[]> };

export type FileKind = 'video' | 'audio' | 'image';

const ENDINGS: Record<FileKind, string[]> = {
  video: ['.mp4', '.mov', '.m4v', '.mkv', '.webm'],
  audio: ['.mp3', '.m4a', '.wav', '.aac', '.flac', '.ogg'],
  image: ['.jpg', '.jpeg', '.png', '.webp', '.heic', '.avif'],
};

const { showOpenFilePicker } = typeof window === 'undefined' ? {} : (window as WindowWithPicker);

/** Chrome and Edge on computers. Phones and other browsers need a copy. */
export const canLink = isComputer && showOpenFilePicker !== undefined;

/**
 * Chrome on Android asks for the camera or the microphone when a file input takes sound, to offer a recording too.
 * Its newer window only opens files, so it never asks. For videos and photos the input is better, because it shows the gallery.
 */
export const opensWithoutAsking = (kinds: FileKind[]): boolean => canLink || (showOpenFilePicker !== undefined && kinds.includes('audio'));

/** Browsers forget that they may read a file when nothing on the page holds its link anymore. */
const held = new Set<FileSystemFileHandle>();
export const holdLink = (link: FileSystemFileHandle): void => {
  held.add(link);
};

/** Lets someone choose files, or gives back null when this browser won't open its window. */
export const pickLinkedFiles = async (kinds: FileKind[], description: string): Promise<AddedFile[] | null> => {
  const accept = Object.fromEntries(kinds.map((kind) => [`${kind}/*`, ENDINGS[kind]]));
  try {
    const links = await showOpenFilePicker?.call(window, { id: 'video-editor', multiple: true, types: [{ description, accept }] });
    return links ? await Promise.all(links.map(async (link) => ({ file: await link.getFile(), link: canLink ? link : undefined }))) : null;
  } catch (error) {
    // They closed the window without choosing
    return error instanceof DOMException && error.name === 'AbortError' ? [] : null;
  }
};

/** Has to run right when the files are dropped, because the browser forgets them after. */
export const readDroppedFiles = async (transfer: DataTransfer): Promise<AddedFile[]> => {
  const dropped = [...transfer.items]
    .filter(({ kind }) => kind === 'file')
    .map((item: ItemWithLink) => ({ file: item.getAsFile(), linking: canLink ? item.getAsFileSystemHandle?.().catch(() => null) : undefined }));
  return compact(
    await Promise.all(
      dropped.map(async ({ file, linking }) => {
        const link = await linking;
        return file && link?.kind !== 'directory' ? { file, link: link ? (link as FileSystemFileHandle) : undefined } : null;
      }),
    ),
  );
};

/** Why a clip's file can't be read. The browser can want to ask first, or the file is somewhere else now. */
export type MissingReason = 'access' | 'gone';

export const readLink = async (link: FileSystemFileHandle, size: number): Promise<File | MissingReason> => {
  try {
    if ((await (link as LinkWithAccess).queryPermission?.({ mode: 'read' })) !== 'granted') {
      return 'access';
    }
    const file = await link.getFile();
    // Another file can have the same name and place by now
    return file.size === size ? file : 'gone';
  } catch {
    return 'gone';
  }
};

/** Asks to read the originals again. Browsers only allow it right after a click. */
export const askForAccess = async (links: FileSystemFileHandle[]): Promise<void> => {
  for (const link of links) {
    holdLink(link);
    const answer = await (link as LinkWithAccess).requestPermission?.({ mode: 'read' }).catch(() => 'denied');
    if (answer !== 'granted') {
      return;
    }
  }
};
