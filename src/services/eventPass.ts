import axios from 'axios';
import { getOwnerHeaders } from '@/lib/access';
import { BACKEND_API } from '@/lib/constants';
import { READ_LIMIT_MS, withRetries, WRITE_LIMIT_MS } from '@/lib/request';

interface EventPassOffer {
  is_available: boolean;
  price_cents: number;
  days: number;
  storage_bytes: number;
}

let offer: Promise<EventPassOffer | null> | null = null;

/** What an Event Pass costs and gives. Empty while it can't be bought. */
export const getEventPassOffer = (): Promise<EventPassOffer | null> => {
  offer ??= axios.get<EventPassOffer>(`${BACKEND_API}/event-pass`, { timeout: READ_LIMIT_MS }).then(
    ({ data }) => (data.is_available ? data : null),
    () => {
      // Asked again by the next album, since this can be a lost connection
      offer = null;
      return null;
    },
  );
  return offer;
};

/** The address of Stripe's payment page, or nothing when the album turned out to be paid already. */
export const startEventPassCheckout = async (sessionId: string, userId: string): Promise<string | null> => {
  const { status, data } = await axios.post<{ url: string }>(`${BACKEND_API}/event-pass/${sessionId}/checkout`, null, {
    headers: await getOwnerHeaders(userId),
    timeout: WRITE_LIMIT_MS,
    validateStatus: (code) => code === 200 || code === 409,
  });
  return status === 409 ? null : data.url;
};

export const confirmEventPass = async (sessionId: string, userId: string): Promise<boolean> => {
  const { data } = await withRetries(async () =>
    axios.post<{ is_paid: boolean }>(`${BACKEND_API}/event-pass/${sessionId}/confirm`, null, {
      headers: await getOwnerHeaders(userId),
      timeout: WRITE_LIMIT_MS,
    }),
  );
  return data.is_paid;
};

/** Picks when a paid album deletes itself. */
export const setAlbumEnd = async (sessionId: string, end: Date, userId?: string): Promise<string> => {
  const { data } = await axios.post<{ expires_at: string }>(
    `${BACKEND_API}/event-pass/${sessionId}/end`,
    { expires_at: end.toISOString() },
    { headers: await getOwnerHeaders(userId), timeout: WRITE_LIMIT_MS },
  );
  return data.expires_at;
};

export type { EventPassOffer };
