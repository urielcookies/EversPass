import axios from 'axios';
import { forgetGuestKey, getOwnerHeaders, isAccountId } from '@/lib/access';
import { BACKEND_API } from '@/lib/constants';
import { WRITE_LIMIT_MS } from '@/lib/request';
import { getDataParam, updateLocalSessionData } from '@/lib/encryptRole';

let moving: Promise<boolean> | null = null;

const move = async (userId: string): Promise<boolean> => {
  const { deviceId, hasCreatedSessionBefore } = getDataParam('useLocalStorage') ?? {};
  if (!hasCreatedSessionBefore) {
    return false;
  }

  try {
    const { data } = await axios.post<{ moved: number }>(`${BACKEND_API}/move-sessions`, {
      // Albums made before the guest key existed are still under this ID.
      from_device_id: isAccountId(deviceId) ? undefined : deviceId,
      to_device_id: userId,
    }, {
      headers: { ...(await getOwnerHeaders(userId)), ...(await getOwnerHeaders()) },
      timeout: WRITE_LIMIT_MS,
    });
    // Forgetting the guest ID gives this browser a fresh start after logging out.
    updateLocalSessionData({ deviceId: undefined, hasCreatedSessionBefore: undefined });
    forgetGuestKey();
    return data.moved > 0;
  } catch (error) {
    // The guest ID is kept, so the next visit tries again.
    console.error('Failed to move guest albums:', error);
    return false;
  }
};

/** Moves the albums made in this browser without an account into the account. Resolves to whether any moved. */
export const moveGuestAlbums = (userId: string): Promise<boolean> => {
  moving ??= move(userId).finally(() => {
    moving = null;
  });
  return moving;
};
