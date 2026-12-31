import { BACKEND_API } from '@/lib/constants';

/** Then the page that says to try again is better than a blank one. */
const MAX_WAIT_MS = 10_000;

interface ShortLink {
  fullUrl: string | null;
  /** False when the server only couldn't be reached. */
  isGone: boolean;
}

export const resolveShortCode = async (code: string | undefined): Promise<ShortLink> => {
  try {
    const res = await fetch(`${BACKEND_API}/resolve-short-code/${code}`, { signal: AbortSignal.timeout(MAX_WAIT_MS) });
    const fullUrl = res.ok ? ((await res.json()).fullUrl ?? null) : null;
    return { fullUrl, isGone: res.status === 404 };
  } catch {
    return { fullUrl: null, isGone: false };
  }
};
