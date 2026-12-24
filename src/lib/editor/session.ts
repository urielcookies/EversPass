import axios from 'axios';
import { compact } from 'lodash-es';
import { BACKEND_API, sessionsPerRequest } from '@/lib/constants';
import { localizePath } from '@/i18n';
import { getPageLang } from '@/i18n/usePageText';
import { decryptString, getDataParam, setDataParam, updateLocalSessionData } from '@/lib/encryptRole';
import findSession from '@/services/findSession';
import { loadSessionsByDeviceId, type SessionRecord } from '@/services/loadSessions';
import type { FileUploadResult, UploadResponse } from '@/services/upload-photos';
import { getEditedName } from './download';
import type { Edits } from './types';

const QUOTA_ERROR = 'Storage quota exceeded';

/** Whose sessions to show. A link to a single session only opens that one. */
export interface SessionOwner {
  deviceId: string;
  sessionId?: string;
  roleId?: 'EDITOR' | 'OWNER';
}

export interface SessionChoice {
  session: SessionRecord;
  isShared: boolean;
  /** Where to see the session after sending. */
  url: string;
}

/** The guest ID that the Sessions page saved in this browser, if it was ever used. */
export const getLocalDeviceId = (): string | undefined => getDataParam('useLocalStorage')?.deviceId;

/** Lets the Sessions page find sessions that a guest creates here. */
export const saveLocalDeviceId = (deviceId: string): void =>
  updateLocalSessionData({ deviceId, hasCreatedSessionBefore: true });

export const getSessionUrl = (
  sessionId: string,
  { deviceId, roleId = 'OWNER' }: SessionOwner,
  userId?: string,
): string => {
  if (userId === deviceId) {
    return `/app/albums/photos/${sessionId}`;
  }
  const data = setDataParam({ deviceId, sessionId, roleId });
  return `${userId ? '/app/albums/invited' : localizePath('/albums/photos', getPageLang())}?data=${data}`;
};

const loadShared = async (userId?: string): Promise<SessionChoice[]> => {
  const invited = Object.entries(getDataParam('useLocalStorage')?.invitedSessions ?? {});
  return compact(
    await Promise.all(
      invited.map(async ([sessionId, { deviceId, roleId }]) => {
        if (roleId === 'VIEWER') {
          return null;
        }
        const result = await findSession(sessionId);
        return result?.exists
          ? { session: result.record, isShared: true, url: getSessionUrl(sessionId, { deviceId, roleId }, userId) }
          : null;
      }),
    ),
  );
};

/** The sessions of an account or of this browser, then the ones others shared with permission to add photos. */
export const loadChoices = async (deviceId?: string, userId?: string): Promise<SessionChoice[]> => {
  const [own, shared] = await Promise.all([
    deviceId ? loadSessionsByDeviceId(deviceId, 1, sessionsPerRequest).then(({ items }) => items) : [],
    loadShared(userId),
  ]);
  const ownIds = own.map(({ id }) => id);
  return [
    ...own.map((session) => ({
      session,
      isShared: false,
      url: getSessionUrl(session.id, { deviceId: session.device_id }, userId),
    })),
    ...shared.filter(({ session }) => !ownIds.includes(session.id)),
  ];
};

export const loadLinkedChoices = async (link: SessionOwner, userId?: string): Promise<SessionChoice[]> => {
  if (!link.sessionId) {
    return (await loadSessionsByDeviceId(link.deviceId, 1, sessionsPerRequest)).items.map((session) => ({
      session,
      isShared: false,
      url: getSessionUrl(session.id, link, userId),
    }));
  }
  const result = await findSession(link.sessionId);
  if (!result) {
    throw new Error('The album could not be reached.');
  }
  return result.exists
    ? [{ session: result.record, isShared: true, url: getSessionUrl(link.sessionId, link, userId) }]
    : [];
};

const resolveShortLink = async (url: URL): Promise<URL> => {
  const [, code] = url.pathname.match(/^\/s\/([^/]+)\/?$/) ?? [];
  if (!code) {
    return url;
  }
  const { data } = await axios.get<{ fullUrl: string }>(
    `${BACKEND_API}/resolve-short-code/${encodeURIComponent(code)}`,
  );
  return new URL(data.fullUrl);
};

/** Guests have no account, so the link to their session or sessions page says who they are. */
export const readSessionLink = async (link: string): Promise<SessionOwner> => {
  let owner: (Partial<Omit<SessionOwner, 'roleId'>> & { roleId?: string }) | null = null;
  try {
    const text = link.trim();
    const url = await resolveShortLink(new URL(/^https?:/.test(text) ? text : `https://${text}`));
    const encrypted = url.searchParams.get('data');
    owner = encrypted && JSON.parse(decryptString(decodeURIComponent(encrypted)) || 'null');
  } catch {
    owner = null;
  }
  if (!owner?.deviceId) {
    throw new Error("That link didn't work. Copy it from your album or your Albums page.");
  }
  if (owner.sessionId && owner.roleId === 'VIEWER') {
    throw new Error('That link can only view photos. Ask for an Editor link.');
  }
  return {
    deviceId: owner.deviceId,
    sessionId: owner.sessionId,
    roleId: owner.roleId === 'EDITOR' ? 'EDITOR' : 'OWNER',
  };
};

export type SendResult = 'sent' | 'already-there' | 'storage-full' | 'session-gone' | 'failed';

const hash = (text: string): string => {
  let value = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    value = Math.imul(value ^ text.charCodeAt(index), 0x01000193);
  }
  return (value >>> 0).toString(36);
};

/**
 * Sessions refuse a second file with the same name. A code made from the photo and its edits lets a new
 * version through, while sending the same version twice is still skipped.
 */
export const getSessionFileName = (id: string, name: string, edits: Edits): string =>
  getEditedName(name).replace(/\.jpg$/, `-${hash(id + JSON.stringify(edits))}.jpg`);

export const sendToSession = async (sessionId: string, blob: Blob, name: string): Promise<SendResult> => {
  const body = new FormData();
  body.append('image', new File([blob], name, { type: 'image/jpeg' }));
  // A full storage arrives as a server error, so every status is read instead of thrown.
  const { data, status } = await axios.post<Partial<UploadResponse> & { error?: string }>(
    `${BACKEND_API}/upload-photos/${encodeURIComponent(sessionId)}`,
    body,
    { validateStatus: () => true },
  );
  const has = (list?: FileUploadResult[]) => (list?.length ?? 0) > 0;
  if (has(data.successful_uploads)) {
    return 'sent';
  }
  if (has(data.skipped_uploads)) {
    return 'already-there';
  }
  if (data.failed_uploads?.some(({ error }) => error === QUOTA_ERROR)) {
    return 'storage-full';
  }
  return status >= 400 && data.error?.includes('session not found') ? 'session-gone' : 'failed';
};
