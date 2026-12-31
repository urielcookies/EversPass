import { getShareKey, type RoleId } from '@/lib/access';
import { downloadFile } from '@/lib/downloadFile';
import { loadLinkedChoices, type SessionChoice, type SessionLink } from '@/lib/editor/session';
import type { PhotoRecord } from '@/services/fetchPhotosForSession';

// Something in an album that is opened in an editor, and the album its edited copy goes back to.
// Kept for this tab only, so a reload doesn't lose it.
const ASKED_KEY = 'everspass-album-edit';
const ALBUMS_KEY = 'everspass-edited-albums';

export interface EditedAlbum {
  link: SessionLink;
  userId?: string;
  name: string;
  /** Where it was opened, to go back there. */
  url: string;
}

interface AskedEdit {
  album: EditedAlbum;
  type: PhotoRecord['media_type'];
  fileName: string;
  address: string;
}

interface AlbumToEdit {
  id: string;
  name: string;
  roleId: RoleId;
  userId?: string;
}

const read = <T>(key: string): T | null => {
  try {
    return JSON.parse(sessionStorage.getItem(key) ?? 'null') as T | null;
  } catch {
    return null;
  }
};

/** Leaves it for the editor, and returns that editor's page. */
export const askToEdit = (photo: PhotoRecord, { id, name, roleId, userId }: AlbumToEdit): string => {
  const asked: AskedEdit = {
    album: {
      link: { sessionId: id, roleId, albumKey: getShareKey(id, roleId) },
      userId,
      name,
      url: window.location.pathname + window.location.search,
    },
    type: photo.media_type,
    fileName: photo.originalFilename || `${photo.id}.${photo.media_type === 'video' ? 'mp4' : 'jpg'}`,
    address: photo.image_url,
  };
  sessionStorage.setItem(ASKED_KEY, JSON.stringify(asked));
  return photo.media_type === 'video' ? '/video-editor' : '/editor';
};

export const readAskedEdit = (type: AskedEdit['type']): AskedEdit | null => {
  const asked = read<AskedEdit>(ASKED_KEY);
  return asked?.type === type ? asked : null;
};

export const forgetAskedEdit = (): void => sessionStorage.removeItem(ASKED_KEY);

/** Gets the original. The one in the album is never changed. */
export const loadAskedFile = async (
  { address, fileName }: AskedEdit,
  signal: AbortSignal,
  onShare: (share: number) => void = () => undefined,
): Promise<File> => {
  const blob = await downloadFile(address, signal, onShare);
  return new File([blob], fileName, { type: blob.type });
};

export const rememberEditedAlbum = (projectId: string, album: EditedAlbum): void =>
  sessionStorage.setItem(ALBUMS_KEY, JSON.stringify({ ...read<Record<string, EditedAlbum>>(ALBUMS_KEY), [projectId]: album }));

export const getEditedAlbum = (projectId?: string): EditedAlbum | undefined =>
  projectId ? read<Record<string, EditedAlbum>>(ALBUMS_KEY)?.[projectId] : undefined;

/** The album as it is now, or nothing once it is gone. */
export const findEditedAlbum = async ({ link, userId, url }: EditedAlbum): Promise<SessionChoice | null> => {
  const [choice] = await loadLinkedChoices(link, userId);
  return choice ? { ...choice, url } : null;
};
