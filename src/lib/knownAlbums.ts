/** Only when each album expires, which is enough to know how many to leave room for. */
const KEY = 'everspass-known-albums';

const getKey = (ownerId: string): string => `${KEY}-${ownerId.startsWith('user_') ? 'user' : 'guest'}`;

/** Lets the albums page leave the right space before its code or its albums are there. See AlbumPlaceholders.astro. */
export const rememberAlbums = (ownerId: string, albums: { expires_at: string }[]): void => {
  try {
    const times = JSON.stringify(albums.map(({ expires_at }) => expires_at));
    if (localStorage.getItem(getKey(ownerId)) !== times) {
      localStorage.setItem(getKey(ownerId), times);
    }
  } catch {
    // The ghost shows instead
  }
};

export const countKnownAlbums = (ownerId: string): number => {
  try {
    const times: unknown = JSON.parse(localStorage.getItem(getKey(ownerId)) ?? '[]');
    return Array.isArray(times) ? times.filter((time) => Date.parse(String(time)) > Date.now()).length : 0;
  } catch {
    return 0;
  }
};
