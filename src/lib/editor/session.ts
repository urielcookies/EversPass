import axios from 'axios';
import { compact } from 'lodash-es';
import { getAlbumHeaders, type RoleId } from '@/lib/access';
import { BACKEND_API, sessionsPerRequest } from '@/lib/constants';
import { localizePath } from '@/i18n';
import { getPageLang } from '@/i18n/usePageText';
import { decryptString, getDataParam, setDataParam, updateLocalSessionData } from '@/lib/encryptRole';
import findSession from '@/services/findSession';
import { loadSessionsByDeviceId, type SessionRecord } from '@/services/loadSessions';
import type { FileUploadResult, UploadResponse } from '@/services/upload-photos';
import { $sessions } from '@/stores/sessionsStore';
import { getEditedName } from './download';
import type { Edits } from './types';

const QUOTA_ERROR = 'Storage quota exceeded';

/** A link to a single session. */
export interface SessionLink {
  sessionId: string;
  roleId: RoleId;
  albumKey?: string;
}

export interface SessionChoice {
  session: SessionRecord;
  isShared: boolean;
  canAdd: boolean;
  /** Where to see the session after sending. */
  url: string;
}

/** The guest ID that the Sessions page saved in this browser, if it was ever used. */
export const getLocalDeviceId = (): string | undefined => getDataParam('useLocalStorage')?.deviceId;

/** Lets the Sessions page find sessions that a guest creates here. */
export const saveLocalDeviceId = (deviceId: string): void =>
  updateLocalSessionData({ deviceId, hasCreatedSessionBefore: true });

/** Where the owner sees a session. */
export const getSessionUrl = (sessionId: string, userId?: string): string => {
  if (userId) {
    return `/app/albums/photos/${sessionId}`;
  }
  return `${localizePath('/albums/photos', getPageLang())}?data=${setDataParam({ sessionId, roleId: 'OWNER' })}`;
};

/** The session a link opens, or nothing once it is gone. */
const openLink = async (
  { sessionId, roleId, albumKey }: SessionLink,
  userId?: string,
): Promise<SessionChoice | null> => {
  const result = await findSession(sessionId, { userId, albumKey });
  if (!result) {
    throw new Error('The album could not be reached.');
  }
  if (!result.exists) {
    return null;
  }
  const { is_mine: isMine, access } = result.record;
  if (isMine) {
    return { session: result.record, isShared: false, canAdd: true, url: getSessionUrl(sessionId, userId) };
  }
  const allowed = access ?? roleId;
  const path = userId ? '/app/albums/invited' : localizePath('/albums/photos', getPageLang());
  const data = setDataParam({ sessionId, roleId: allowed, albumKey });
  return { session: result.record, isShared: true, canAdd: allowed !== 'VIEWER', url: `${path}?data=${data}` };
};

const toOwnChoice = (session: SessionRecord, userId?: string): SessionChoice => ({
  session,
  isShared: false,
  canAdd: true,
  url: getSessionUrl(session.id, userId),
});

/** The albums the albums page already loaded, if it was open before. */
export const getKnownChoices = (ownerId?: string, userId?: string): SessionChoice[] | null => {
  const { deviceId, sessions } = $sessions.get();
  return ownerId && deviceId === ownerId && sessions.length > 0 ? sessions.map((session) => toOwnChoice(session, userId)) : null;
};

const loadShared = async (userId?: string): Promise<SessionChoice[]> => {
  const invited = Object.entries(getDataParam('useLocalStorage')?.invitedSessions ?? {});
  const choices = await Promise.all(
    invited.map(([sessionId, { roleId, albumKey }]) =>
      roleId === 'VIEWER' ? null : openLink({ sessionId, roleId, albumKey }, userId).catch(() => null),
    ),
  );
  return compact(choices).filter(({ canAdd }) => canAdd);
};

/** The sessions of an account or of this browser, then the ones others shared with permission to add photos. */
export const loadChoices = async (ownerId?: string, userId?: string): Promise<SessionChoice[]> => {
  const [own, shared] = await Promise.all([
    ownerId ? loadSessionsByDeviceId(ownerId, 1, sessionsPerRequest).then(({ items }) => items) : [],
    loadShared(userId),
  ]);
  const ownIds = own.map(({ id }) => id);
  return [
    ...own.map((session) => toOwnChoice(session, userId)),
    ...shared.filter(({ session }) => !ownIds.includes(session.id)),
  ];
};

export const loadLinkedChoices = async (link: SessionLink, userId?: string): Promise<SessionChoice[]> =>
  compact([await openLink(link, userId)]);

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

/** Reads a session's link, and checks that it can add photos. */
export const readSessionLink = async (text: string, userId?: string): Promise<SessionLink> => {
  let data: Partial<SessionLink> | null = null;
  try {
    const address = text.trim();
    const url = await resolveShortLink(new URL(/^https?:/.test(address) ? address : `https://${address}`));
    const encrypted = url.searchParams.get('data');
    data = encrypted && JSON.parse(decryptString(decodeURIComponent(encrypted)) || 'null');
  } catch {
    data = null;
  }
  if (!data?.sessionId || !data.roleId) {
    throw new Error("That link didn't work. Copy it from the album's Share button.");
  }
  const link: SessionLink = { sessionId: data.sessionId, roleId: data.roleId, albumKey: data.albumKey };
  const choice = await openLink(link, userId).catch(() => {
    throw new Error("The album couldn't be reached. Try again.");
  });
  if (choice && !choice.canAdd) {
    throw new Error('That link can only view photos. Ask for an Editor link.');
  }
  return link;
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
    { headers: getAlbumHeaders(sessionId), validateStatus: () => true },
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
