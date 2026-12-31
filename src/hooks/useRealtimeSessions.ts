import CryptoJS from 'crypto-js';
import { useEffect, useMemo, useRef, useState } from "react";
import { isEqual, isUndefined, uniq } from "lodash-es";
import { BACKEND_API, sessionsPerRequest } from "@/lib/constants";
import { fetchSessions } from '@/stores/sessionsStore'; 
import { isShowingSaved } from "@/lib/offline";
import { moveGuestAlbums } from "@/services/moveGuestAlbums";
import { getGuestId } from "@/lib/access";
import { getDataParam, updateLocalSessionData } from "@/lib/encryptRole";
import { useStore } from '@nanostores/react';
import { $sessions } from '@/stores/sessionsStore';

interface User {
  id: string;
}

/** A list that started loading before the move could miss the moved albums, so it has to finish first. */
const reloadAfterMove = async (deviceId: string) => {
  if ($sessions.get().isLoading) {
    await new Promise<void>((resolve) => {
      const stop = $sessions.listen(({ isLoading }) => {
        if (!isLoading) {
          stop();
          resolve();
        }
      });
    });
  }
  await fetchSessions(deviceId, 1, sessionsPerRequest, true);
};

const useRealtimeSessions = (user: User | null = null) => {
  const { sessions } = useStore($sessions);
  const [isLoading, setIsLoading] = useState(false);
  const [hasCreatedSessionBefore] = useState(() => {
    // If user is logged in, check their database records instead
    if (user) {
      return true; // Or fetch from user's database
    }

    const localData = getDataParam('useLocalStorage');
    const urlData = getDataParam('useURL');

    const invited = !isUndefined(localData?.invitedSessions);
    const sharedLink = Boolean(urlData?.deviceId);
    const created = Boolean(localData?.hasCreatedSessionBefore);

    const hasCreated = created || invited || sharedLink;

    updateLocalSessionData({ hasCreatedSessionBefore: hasCreated });

    return hasCreated;
  });

  const deviceId = useMemo(() => {
    // For logged in users, use their user ID or a consistent identifier
    if (user) {
      return user.id; // or some other consistent identifier
    }

    const urlData = getDataParam('useURL');
    const localData = getDataParam('useLocalStorage');

    // Browsers leave randomUUID out on http pages, like the dev server opened from a phone
    const createId = () => crypto.randomUUID?.() ?? CryptoJS.lib.WordArray.random(16).toString();
    const finalId = urlData?.deviceId || localData?.deviceId || createId();

    if (!isEqual(localData?.deviceId, finalId)) {
      updateLocalSessionData({ deviceId: finalId });
    }

    return finalId;
  }, [user]);

  // Counts from the next visit on, since showing the list now would flash it before the new album opens
  const setHasCreatedSessionTrueHandler = () => {
    // Only update localStorage if user is not logged in
    if (!user) {
      updateLocalSessionData({ hasCreatedSessionBefore: true });
    }
  };

  const clearData = () => {    
    const currentUrl = new URL(window.location.href);
    currentUrl.search = '';
    // Astro keeps its place in the history there, and needs it for the back button
    window.history.replaceState(window.history.state, '', currentUrl.toString());
  };

  // The address never says whose albums these are, so it is safe to copy. Only done once, because by a later
  // run it can already be the address of the album being opened
  useEffect(clearData, []);

  useEffect(() => {
    (async () => {
      if (user) {
        setIsLoading(true);
        if (await moveGuestAlbums(user.id)) {
          await reloadAfterMove(user.id);
        }
        setIsLoading(false);
      }

      if (!hasCreatedSessionBefore || $sessions.get().sessions.length > 0) return;
      setIsLoading(true);

      // Load initial sessions
      await fetchSessions(deviceId, 1, sessionsPerRequest, true);

      setIsLoading(false);
    })();
  }, [hasCreatedSessionBefore, sessions.length, user]);

  // Setup real-time subscription
  useEffect(() => {
    const refresh = () => {
      fetchSessions(deviceId, 1, sessionsPerRequest, true);
    };
    // A guest's albums from before the guest key existed are still under the old ID
    const streams = uniq([deviceId, user ? user.id : getGuestId()]).map((ownerId) => {
      const events = new EventSource(`${BACKEND_API}/device/${encodeURIComponent(ownerId)}/live`);
      let hasConnected = false;

      // Events sent while disconnected are lost, so a reconnect has to refetch
      events.addEventListener('connected', () => {
        if (hasConnected || isShowingSaved()) {
          refresh();
        }
        hasConnected = true;
      });
      events.onmessage = refresh;
      return events;
    });

    window.addEventListener('online', refresh);

    return () => {
      window.removeEventListener('online', refresh);
      streams.forEach((events) => events.close());
    };
  }, [deviceId]);

  return { deviceId, isLoading, hasCreatedSessionBefore, setHasCreatedSessionTrueHandler };
};

export default useRealtimeSessions;
