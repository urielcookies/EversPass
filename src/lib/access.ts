import CryptoJS from 'crypto-js';
import { isOffline } from '@/lib/offline';

/**
 * How the backend knows who is asking. An account sends its login, a guest a private key kept in this browser,
 * and a shared link the key to its one album. Only album keys are ever put in links.
 */

export type RoleId = 'VIEWER' | 'EDITOR' | 'OWNER';

interface AlbumKeys {
  id: string;
  editor_key?: string | null;
  owner_key?: string | null;
}

type Headers = Record<string, string>;

const GUEST_KEY = 'everspass-guest-key';
const ACCOUNT_PREFIX = 'user_';
const CLERK_TIMEOUT = 15000;

/** The keys of the albums this page has loaded. */
const albumKeys = new Map<string, AlbumKeys>();

export const isAccountId = (ownerId?: string | null): boolean => Boolean(ownerId?.startsWith(ACCOUNT_PREFIX));

const createKey = (): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
};

/** Kept apart from the rest of the guest's data, which is rewritten often and copied into links. */
export const getGuestKey = (): string => {
  const saved = localStorage.getItem(GUEST_KEY);
  if (saved) {
    return saved;
  }
  const key = createKey();
  localStorage.setItem(GUEST_KEY, key);
  return key;
};

export const forgetGuestKey = (): void => localStorage.removeItem(GUEST_KEY);

/** The public name the backend gives this browser. Live updates are sent to it. */
export const getGuestId = (): string => `guest_${CryptoJS.SHA256(getGuestKey()).toString()}`;

const getLoginToken = async (): Promise<string> => {
  if (isOffline()) {
    throw new Error('Logging in takes internet.');
  }
  const giveUpAt = Date.now() + CLERK_TIMEOUT;
  while (!window.Clerk?.loaded && Date.now() < giveUpAt) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  // Clerk renews the token by itself, so it is asked for every time instead of kept.
  const token = await Promise.race([
    window.Clerk?.session?.getToken(),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), CLERK_TIMEOUT)),
  ]);
  if (!token) {
    throw new Error('The login could not be confirmed.');
  }
  return token;
};

/** Proves which albums are yours: with the login for an account, or this browser's key for a guest. */
export const getOwnerHeaders = async (ownerId?: string | null): Promise<Headers> =>
  isAccountId(ownerId) ? { Authorization: `Bearer ${await getLoginToken()}` } : { 'X-Guest-Key': getGuestKey() };

export const rememberAlbumKeys = (album: AlbumKeys): void => {
  albumKeys.set(album.id, album);
};

/** The key that gives a link its access. Viewing only takes the album's ID. */
export const getShareKey = (sessionId: string, roleId: RoleId): string | undefined => {
  const keys = albumKeys.get(sessionId);
  return (roleId === 'OWNER' ? keys?.owner_key : roleId === 'EDITOR' ? keys?.editor_key : null) ?? undefined;
};

export const getKeyHeaders = (albumKey?: string | null): Headers => (albumKey ? { 'X-Album-Key': albumKey } : {});

/**
 * Uses the album's own key, because a login token could run out during a long upload.
 * This browser's key goes along, so guests can later delete the photos they added.
 */
export const getAlbumHeaders = (sessionId: string): Headers => {
  const keys = albumKeys.get(sessionId);
  return { ...getKeyHeaders(keys?.owner_key ?? keys?.editor_key), 'X-Guest-Key': getGuestKey() };
};

/** What the backend puts on the photos this browser added to an album. */
export const getUploaderTag = (sessionId: string): string => CryptoJS.SHA256(`${sessionId}:${getGuestId()}`).toString();
