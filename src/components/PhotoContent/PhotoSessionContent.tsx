import { useEffect, useLayoutEffect, useState, useRef, type ReactNode } from 'react';
import { navigate } from 'astro:transitions/client';
import { useStore } from '@nanostores/react';
import AlbumMessage, { showMessage } from '@/components/PhotoContent/AlbumMessage';
import PhotoSession from '@/components/PhotoContent/PhotoSession';
import { $activePhotoSession, clearPhotos, fetchPhotoSession, fetchNextPageForActiveSession, forgetPhotos, loadFirstImages, showKnownPhotos } from '@/stores/photoSessionStore';
import { $sessions, fetchSessions, takeCreatedSession, type SessionRecord } from '@/stores/sessionsStore'; 
import useInfiniteScroll from '@/hooks/useInfiniteScroll';
import usePurgeExpiredLocalSessionData from '@/hooks/usePurgeExpiredLocalSessionData';
import findSession from '@/services/findSession';
import { getShareKey, rememberAlbumKeys } from '@/lib/access';
import { getDataParam, setDataParam, updateLocalSessionData } from '@/lib/encryptRole';
import { find, isEqual } from 'lodash-es';
import { usePageText } from '@/i18n/usePageText';
import type { User } from '@/types/user';

interface PhotoSessionContentProps {
  user?: User | null;
  sessionId?: string;
}

interface AlbumInvite {
  sessionName?: string;
  albumKey?: string;
  roleId?: SessionRecord['access'];
  expire_at?: string;
}

/** How long a slow photo can keep the album from showing. */
const MAX_HOLD_MS = 3000;
const PHONE_QUERY = '(max-width: 767px)';

/** Enough of a shared album to show it while the backend answers. */
const getInvitedSession = (id: string, { sessionName, albumKey, roleId, expire_at }: AlbumInvite): SessionRecord | null => {
  if (!sessionName || !roleId || !expire_at || new Date(expire_at).getTime() <= Date.now()) {
    return null;
  }
  return {
    id,
    created: '',
    updated: '',
    device_id: null,
    name: sessionName,
    expires_at: expire_at,
    total_photos_bytes: 0,
    total_photos: 0,
    access: roleId,
    is_mine: false,
    editor_key: (roleId === 'EDITOR' && albumKey) || null,
    owner_key: (roleId === 'OWNER' && albumKey) || null,
  };
};

/** Comes in softly after the ghost, instead of popping up. */
const Reveal = ({ isSoft, children }: { isSoft: boolean; children: ReactNode }) => {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (isSoft && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      ref.current?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: 'ease-out' });
    }
  }, []);
  return <div ref={ref}>{children}</div>;
};

const PhotoSessionContent = ({ user, sessionId }: PhotoSessionContentProps) => {
  const { t, localize } = usePageText();
  const [isLoading, setIsLoading] = useState(false);
  const [session, setSession] = useState<SessionRecord | null>(null);
  /** Just made here, so it is known to be empty without waiting for the backend. */
  const [isNew, setIsNew] = useState(false);
  const [expectedPhotos, setExpectedPhotos] = useState<number>();
  /** Nothing is known about the photos yet, so the ghost stays until the whole album can show at once. */
  const [isHeld, setIsHeld] = useState(false);
  const [wasHeld, setWasHeld] = useState(false);

  usePurgeExpiredLocalSessionData();

  const urlData = getDataParam('useURL');
  
  const {
    photos,
    pendingPhotos,
    isLoading: photosLoading,
    isLoadingMore,
    error,
    page,
    totalPages,
    totalItems,
    totalDeviceSessionsSize,
  } = useStore($activePhotoSession);

  // Before the first paint, so an album that is already known never shows the ghost
  useLayoutEffect(() => {
    let isCurrent = true;
    (async () => {
      const sessionIdParams = urlData?.sessionId;
      const roleIdParams = urlData?.roleId;

      // For logged-in users: sessionId is provided as prop
      // For anonymous users: must have all URL params
      const effectiveSessionId = sessionId || sessionIdParams;
      const isLoggedInUser = !!user && !!sessionId;
      
      if (!effectiveSessionId) {
        console.log('No session ID available');
        return;
      }

      // Anonymous users need complete URL params
      if (!isLoggedInUser && (!sessionIdParams || !roleIdParams)) {
        console.log('Anonymous user missing required URL params');
        return;
      }

      const createdSession = takeCreatedSession(effectiveSessionId);
      if (createdSession) {
        setSession(createdSession);
        setIsNew(true);
        setIsHeld(false);
        // Only this knows how much storage the other albums already use
        void fetchPhotoSession(effectiveSessionId, 1);
        return;
      }

      setIsNew(false);
      setIsLoading(true);

      const invited = getDataParam('useLocalStorage')?.invitedSessions?.[effectiveSessionId];
      const albumKey = urlData?.albumKey ?? invited?.albumKey;
      const listedSession = find($sessions.get().sessions, { id: effectiveSessionId });
      const invitedSession = getInvitedSession(effectiveSessionId, { ...invited, ...urlData, albumKey });
      const knownSession = listedSession ?? invitedSession;
      if (!listedSession && invitedSession && !getShareKey(effectiveSessionId, invitedSession.access ?? 'VIEWER')) {
        // Adding and deleting need the key, and can start before the backend answers
        rememberAlbumKeys(invitedSession);
      }
      const knownCount = showKnownPhotos(effectiveSessionId);
      const count = knownCount ?? listedSession?.total_photos;
      // Only the phone's grid has a shape that is known before the photos are
      const canShowNow =
        knownCount !== undefined || count === 0 || (count !== undefined && window.matchMedia(PHONE_QUERY).matches);
      setSession(knownSession);
      setExpectedPhotos(count);
      setIsHeld(!knownSession || !canShowNow);
      setWasHeld(!knownSession || !canShowNow);

      try {
        const photosLoad = fetchPhotoSession(effectiveSessionId, 1);
        const _session = await findSession(effectiveSessionId, { userId: user?.id, albumKey });
        if (!isCurrent) {
          return;
        }

        if (_session?.exists) {
          setSession(_session.record);
          setExpectedPhotos(_session.record.total_photos);

          // Only handle guest access logic for anonymous users
          // Note: If URL processor ran successfully, this might be redundant
          if (!isLoggedInUser) {
            const localStorageData = getDataParam('useLocalStorage');
            const localDeviceId = localStorageData?.deviceId;
            
            // Check if URL processor already saved this session
            const existingInvitedSession = localStorageData?.invitedSessions?.[effectiveSessionId];
            
            // A link with another key can allow more than the saved one
            if (!existingInvitedSession || !isEqual(existingInvitedSession.albumKey, albumKey)) {
              // URL processor didn't run or failed, so handle it here as fallback
              const { is_mine: isMine, device_id: ownerId, access } = _session.record;
              const isGuestAccess = !isMine && (!ownerId || !isEqual(localDeviceId, ownerId));

              if (isGuestAccess && roleIdParams) {
                const existingInvitedSessions = localStorageData?.invitedSessions || {};
                const updatedInvitedSessions = {
                  ...existingInvitedSessions,
                  [_session.record.id]: {
                    albumKey,
                    sessionName: urlData?.sessionName || _session.record.name,
                    roleId: access ?? roleIdParams,
                    expire_at: urlData?.expire_at || _session?.record.expires_at,
                  },
                };

                updateLocalSessionData({ invitedSessions: updatedInvitedSessions });
                console.log('Fallback: Saved session data from component');
              }
            } else {
              console.log('URL processor already saved session data');
            }
          }
        } else if (_session || !knownSession) {
          // Session doesn't exist
          setSession(null);
          clearPhotos();
          forgetPhotos(effectiveSessionId);
          const isGoneForGuest = Boolean(_session) && !user;
          if (!isGoneForGuest) {
            showMessage({ icon: 'warning', title: t(_session ? 'Album does not exist' : "Photos couldn't be loaded") });
          }

          // Clean up invited sessions only for anonymous users
          if (!isLoggedInUser && sessionIdParams) {
            const localStorageData = getDataParam('useLocalStorage');
            const existingInvitedSessions = { ...localStorageData?.invitedSessions };
            delete existingInvitedSessions?.[sessionIdParams];
            
            updateLocalSessionData({
              invitedSessions: existingInvitedSessions,
            });
          }

          if (isGoneForGuest) {
            navigate(localize('/albums/gone'), { history: 'replace' });
            return;
          }

          setTimeout(() => {
            if (user) navigate('/app');
            else navigate(localize('/albums'));
          }, 1000);
          return;
        }

        await photosLoad;
      } catch (error) {
        console.error('Error loading session:', error);
      } finally {
        if (isCurrent) {
          setIsLoading(false);
        }
      }
    })();

    return () => {
      isCurrent = false;
      clearPhotos();
    };
  }, [sessionId, user]); // Include both sessionId and user in dependencies

  const isReady = !isLoading && !photosLoading;
  useEffect(() => {
    if (!isHeld || !isReady) {
      return;
    }
    let isCurrent = true;
    void loadFirstImages(photos).then(() => {
      if (isCurrent) {
        setIsHeld(false);
      }
    });
    return () => {
      isCurrent = false;
    };
  }, [isHeld, isReady, photos]);

  useEffect(() => {
    if (!isHeld) {
      return;
    }
    const timer = setTimeout(() => setIsHeld(false), MAX_HOLD_MS);
    return () => clearTimeout(timer);
  }, [isHeld, sessionId]);

  useInfiniteScroll(() => {
    if (!photosLoading && !isLoadingMore && page < totalPages && session) {
      fetchNextPageForActiveSession();
    }
  });

  // Losing the internet for a moment shouldn't take away an album that's already on screen
  if (error && page === 0 && !isNew && !isLoading && session) {
    return (
      <div className="text-center py-20 bg-red-100 dark:bg-red-900/50 p-8 rounded-xl">
        <p className="text-red-700 dark:text-red-300 font-semibold">{error}</p>
      </div>
    );
  }

  // Determine effective role based on access type
  let effectiveRoleId: 'VIEWER' | 'EDITOR' | 'OWNER' | undefined;
  
  if (session?.access) {
    // The backend knows what this login or key allows
    effectiveRoleId = session.access;
  } else if (urlData?.roleId) {
    // Anyone accessing via URL data (invited sessions OR anonymous own sessions)
    effectiveRoleId = urlData.roleId;
  } else if (user) {
    // Logged-in user accessing their own session (no URL data)
    effectiveRoleId = 'OWNER';
  } else {
    // No valid role available
    effectiveRoleId = undefined;
  }
  
  if (!session || !effectiveRoleId || isHeld) {
    return <AlbumMessage />;
  }

  return (
    <Reveal key={session.id} isSoft={wasHeld}>
      <PhotoSession
        session={session}
        photoSession={photos}
        pendingPhotos={pendingPhotos}
        isLoading={isLoading || (photosLoading && !isNew)}
        isLoadingMore={isLoadingMore}
        hasMore={page < totalPages}
        totalPhotos={totalItems}
        expectedPhotos={expectedPhotos}
        allSessionsSize={totalDeviceSessionsSize}
        roleId={effectiveRoleId}
        user={user || null}
      />
    </Reveal>
  );
};

export default PhotoSessionContent;
