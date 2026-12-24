import axios from 'axios';
import { BACKEND_API } from '@/lib/constants';
import { getDataParam, updateLocalSessionData } from '@/lib/encryptRole';

let moving: Promise<boolean> | null = null;

const move = async (userId: string): Promise<boolean> => {
  const { deviceId, hasCreatedSessionBefore } = getDataParam('useLocalStorage') ?? {};
  if (!deviceId || !hasCreatedSessionBefore || deviceId === userId) {
    return false;
  }

  try {
    const { data } = await axios.post<{ moved: number }>(`${BACKEND_API}/move-sessions`, {
      from_device_id: deviceId,
      to_device_id: userId,
    });
    // Forgetting the guest ID gives this browser a fresh start after logging out.
    updateLocalSessionData({ deviceId: undefined, hasCreatedSessionBefore: undefined });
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
