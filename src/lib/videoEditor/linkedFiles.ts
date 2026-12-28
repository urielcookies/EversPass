import { isComputer } from './limits';
import { loadFile } from './storage';
import type { Media } from './types';

/** A file someone added. With a link, the browser can read the original again later, so it isn't copied. */
export interface AddedFile {
  file: File;
  link?: FileSystemFileHandle;
  /** The folders it was in, when someone added a whole folder. */
  folder?: string;
  folderLink?: FileSystemDirectoryHandle;
}

/** What browsers with links have, which TypeScript doesn't know yet. */
type LinkWithAccess = FileSystemHandle & {
  queryPermission?: (options: { mode: 'read' }) => Promise<PermissionState>;
  requestPermission?: (options: { mode: 'read' }) => Promise<PermissionState>;
};
type ItemWithLink = DataTransferItem & { getAsFileSystemHandle?: () => Promise<FileSystemHandle | null> };
interface PickerOptions {
  id: string;
  multiple: boolean;
  types?: { description: string; accept: Record<string, string[]> }[];
}
type WindowWithPicker = Window & {
  showOpenFilePicker?: (options: PickerOptions) => Promise<FileSystemFileHandle[]>;
  showDirectoryPicker?: (options: { id: string }) => Promise<FileSystemDirectoryHandle>;
};

export type FileKind = 'video' | 'audio' | 'image';

const ENDINGS: Record<FileKind, string[]> = {
  video: ['.mp4', '.mov', '.m4v', '.mkv', '.webm'],
  audio: ['.mp3', '.m4a', '.wav', '.aac', '.flac', '.ogg'],
  image: ['.jpg', '.jpeg', '.png', '.webp', '.heic', '.avif'],
};

const { showOpenFilePicker, showDirectoryPicker }: Partial<WindowWithPicker> = typeof window === 'undefined' ? {} : (window as WindowWithPicker);

/** Chrome and Edge on computers. Phones and other browsers need a copy. */
export const canLink = isComputer && showOpenFilePicker !== undefined;

/**
 * Chrome on Android asks for the camera or the microphone when a file input takes sound, to offer a recording too.
 * Its newer window only opens files, so it never asks. For videos and photos the input is better, because it shows the gallery.
 */
export const opensWithoutAsking = (kinds: FileKind[]): boolean => canLink || (showOpenFilePicker !== undefined && kinds.includes('audio'));

/** Browsers forget that they may read a file when nothing on the page holds its link anymore. */
const held = new Set<FileSystemHandle>();
export const holdLink = (link: FileSystemHandle): void => {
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

/** One file with this ending. Null means they chose none, and undefined that this browser needs a file input. */
export const pickProjectFile = async (ending: string, description: string): Promise<File | null | undefined> => {
  // Phones don't know this kind of file, and would gray it out
  const types = isComputer ? [{ description, accept: { 'application/octet-stream': [ending] } }] : undefined;
  try {
    const links = await showOpenFilePicker?.call(window, { id: 'video-project', multiple: false, ...(types && { types }) });
    return links && (await links[0].getFile());
  } catch (error) {
    return error instanceof DOMException && error.name === 'AbortError' ? null : undefined;
  }
};

export const canAddFolders = (canLink && showDirectoryPicker !== undefined) || (typeof HTMLInputElement !== 'undefined' && 'webkitdirectory' in HTMLInputElement.prototype);

/** Cameras keep notes and tiny copies next to their clips, and computers have hidden files of their own. */
const isMediaFile = ({ name, type }: File): boolean =>
  !name.startsWith('.') && (/^(video|audio)\//.test(type) || Object.values(ENDINGS).some((endings) => endings.some((ending) => name.toLowerCase().endsWith(ending))));

const readLinkedFolder = async (folder: FileSystemDirectoryHandle, path = folder.name, first = folder): Promise<AddedFile[]> => {
  const inside: FileSystemHandle[] = [];
  for await (const item of folder.values()) {
    if (!item.name.startsWith('.')) {
      inside.push(item);
    }
  }
  const found = await Promise.all(
    inside.map(async (item): Promise<AddedFile[]> => {
      if (item.kind === 'directory') {
        return readLinkedFolder(item as FileSystemDirectoryHandle, `${path}/${item.name}`, first);
      }
      const link = item as FileSystemFileHandle;
      const file = await link.getFile().catch(() => null);
      return file && isMediaFile(file) ? [{ file, link, folder: path, folderLink: first }] : [];
    }),
  );
  return found.flat();
};

/** For browsers without links. They give a folder in parts, and an empty part is the end. */
const readFolderEntry = async (folder: FileSystemDirectoryEntry, path = folder.name): Promise<AddedFile[]> => {
  const reader = folder.createReader();
  const readPart = () => new Promise<FileSystemEntry[]>((resolve) => reader.readEntries(resolve, () => resolve([])));
  const inside: FileSystemEntry[] = [];
  for (let part = await readPart(); part.length > 0; part = await readPart()) {
    inside.push(...part.filter(({ name }) => !name.startsWith('.')));
  }
  const found = await Promise.all(
    inside.map(async (item): Promise<AddedFile[]> => {
      if (item.isDirectory) {
        return readFolderEntry(item as FileSystemDirectoryEntry, `${path}/${item.name}`);
      }
      const file = await new Promise<File | null>((resolve) => (item as FileSystemFileEntry).file(resolve, () => resolve(null)));
      return file && isMediaFile(file) ? [{ file, folder: path }] : [];
    }),
  );
  return found.flat();
};

/** Everything in one folder. Null means they chose none, and undefined that this browser needs a file input. */
export const pickFolder = async (): Promise<AddedFile[] | null | undefined> => {
  try {
    const folder = canLink ? await showDirectoryPicker?.call(window, { id: 'video-folder' }) : undefined;
    return folder && (await readLinkedFolder(folder));
  } catch (error) {
    return error instanceof DOMException && error.name === 'AbortError' ? null : undefined;
  }
};

/** What a file input for folders gives back. */
export const readChosenFolder = (files: File[]): AddedFile[] =>
  files
    .filter((file) => isMediaFile(file) && !file.webkitRelativePath.includes('/.'))
    .map((file) => ({ file, folder: file.webkitRelativePath.split('/').slice(0, -1).join('/') || undefined }));

/** Has to run right when the files are dropped, because the browser forgets them after. */
export const readDroppedFiles = async (transfer: DataTransfer): Promise<AddedFile[]> => {
  const dropped = [...transfer.items]
    .filter(({ kind }) => kind === 'file')
    .map((item: ItemWithLink) => ({
      file: item.getAsFile(),
      entry: item.webkitGetAsEntry?.(),
      linking: canLink ? item.getAsFileSystemHandle?.().catch(() => null) : undefined,
    }));
  const found = await Promise.all(
    dropped.map(async ({ file, entry, linking }): Promise<AddedFile[]> => {
      const link = await linking;
      if (link?.kind === 'directory') {
        return readLinkedFolder(link as FileSystemDirectoryHandle);
      }
      if (entry?.isDirectory) {
        return readFolderEntry(entry as FileSystemDirectoryEntry);
      }
      return file ? [{ file, link: link ? (link as FileSystemFileHandle) : undefined }] : [];
    }),
  );
  return found.flat();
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

/** The clip itself, from its copy or from where the original is. */
export const readSaved = async ({ id, size }: Media): Promise<Blob | MissingReason> => {
  const stored = await loadFile(id);
  return stored?.file ?? (stored?.link ? readLink(stored.link, size) : 'gone');
};

/** Asks to read the originals again. Browsers only allow it right after a click. */
export const askForAccess = async (links: FileSystemHandle[]): Promise<void> => {
  for (const link of links) {
    holdLink(link);
    const answer = await (link as LinkWithAccess).requestPermission?.({ mode: 'read' }).catch(() => 'denied');
    if (answer !== 'granted') {
      return;
    }
  }
};
