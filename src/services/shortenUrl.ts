import axios from 'axios';
import qrcode from 'qrcode';
import { getAlbumHeaders, getShareKey, type RoleId } from '@/lib/access';
import { BACKEND_API, SITE_URL } from '@/lib/constants';
import { setDataParam } from '@/lib/encryptRole';

interface ShortenUrlParams {
  fullUrl: string;
  sessionId: string;
  roleId: string;
}

interface SharedAlbum {
  sessionId: string;
  sessionName: string;
  expireAt: string;
}

interface ShareLink {
  url: string;
  /** Missing when the QR code couldn't be drawn. The link still works. */
  qrImage: string | null;
}

/** On a very slow connection the long link is better than waiting for a short one. */
const MAX_WAIT_MS = 5000;

const shortenUrl = async ({ fullUrl, sessionId, roleId }: ShortenUrlParams): Promise<string> => {
  const response = await axios.post(
    `${BACKEND_API}/get-or-create-short-code`,
    {
      full_url: fullUrl,
      session_id: sessionId,
      role_id: roleId,
    },
    { headers: getAlbumHeaders(sessionId), timeout: MAX_WAIT_MS },
  );
  return `${SITE_URL}/s/${response.data.shortCode}`;
};

/** Short links that are ready, so the Share window doesn't have to wait for them. */
const readyLinks = new Map<string, ShareLink>();
const linksInProgress = new Map<string, Promise<ShareLink>>();

const getLinkId = (sessionId: string, access: RoleId): string => `${sessionId} ${access}`;

export const drawQrCode = (url: string): Promise<string | null> =>
  qrcode.toDataURL(url, { errorCorrectionLevel: 'M', width: 1000, margin: 0, color: { light: '#0000' } }).catch((error) => {
    console.error('Failed to generate QR code:', error);
    return null;
  });

const makeShareLink = async ({ sessionId, sessionName, expireAt }: SharedAlbum, access: RoleId): Promise<ShareLink> => {
  const albumKey = getShareKey(sessionId, access);
  const data = setDataParam({ sessionId, sessionName, expire_at: expireAt, roleId: access, albumKey });
  const fullUrl = `${SITE_URL}/albums/photos?data=${data}`;
  // The long link works too when a short one can't be made
  const url = await shortenUrl({ fullUrl, sessionId, roleId: access }).catch(() => fullUrl);
  const link = { url, qrImage: await drawQrCode(url) };
  // Anything less than a short link with all its access is made again next time
  const isComplete = url !== fullUrl && link.qrImage !== null && (access === 'VIEWER' || albumKey !== undefined);
  if (isComplete) {
    readyLinks.set(getLinkId(sessionId, access), link);
  }
  return link;
};

const getReadyLink = (sessionId: string, access: RoleId): ShareLink | null =>
  readyLinks.get(getLinkId(sessionId, access)) ?? null;

const loadShareLink = (album: SharedAlbum, access: RoleId): Promise<ShareLink> => {
  const id = getLinkId(album.sessionId, access);
  const ready = readyLinks.get(id);
  if (ready) {
    return Promise.resolve(ready);
  }
  const current = linksInProgress.get(id) ?? makeShareLink(album, access).finally(() => linksInProgress.delete(id));
  linksInProgress.set(id, current);
  return current;
};

/** Only the link that lets people look. The others are made once someone chooses them. */
const prepareShareLink = (album: SharedAlbum): void => {
  void loadShareLink(album, 'VIEWER');
};

export { getReadyLink, loadShareLink, prepareShareLink };
export type { ShareLink };
