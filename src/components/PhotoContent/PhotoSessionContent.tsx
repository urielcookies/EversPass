import { useEffect, useState, useRef } from 'react';
import { navigate } from 'astro:transitions/client';
import { useStore } from '@nanostores/react';
import AlbumMessage, { showMessage } from '@/components/PhotoContent/AlbumMessage';
import PhotoSession from '@/components/PhotoContent/PhotoSession';
import { $activePhotoSession, clearPhotos, fetchPhotoSession, fetchNextPageForActiveSession } from '@/stores/photoSessionStore';
import { $sessions, fetchSessions, takeCreatedSession, type SessionRecord } from '@/stores/sessionsStore'; 
import useInfiniteScroll from '@/hooks/useInfiniteScroll';
import usePurgeExpiredLocalSessionData from '@/hooks/usePurgeExpiredLocalSessionData';
import findSession from '@/services/findSession';
import { getDataParam, setDataParam, updateLocalSessionData } from '@/lib/encryptRole';
import { isEqual } from 'lodash-es';
import { usePageText } from '@/i18n/usePageText';
import type { User } from '@/types/user';

interface PhotoSessionContentProps {
  user?: User | null;
  sessionId?: string;
}

const PhotoSessionContent = ({ user, sessionId }: PhotoSessionContentProps) => {
  const { t, localize } = usePageText();
  const [isLoading, setIsLoading] = useState(false);
  const [session, setSession] = useState<SessionRecord | null>(null);
  /** Just made here, so it is known to be empty without waiting for the backend. */
  const [isNew, setIsNew] = useState(false);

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

  useEffect(() => {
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
        // Only this knows how much storage the other albums already use
        void fetchPhotoSession(effectiveSessionId, 1);
        return;
      }

      setIsNew(false);
      setIsLoading(true);

      try {
        const invitedKey = getDataParam('useLocalStorage')?.invitedSessions?.[effectiveSessionId]?.albumKey;
        const albumKey = urlData?.albumKey ?? invitedKey;
        const _session = await findSession(effectiveSessionId, { userId: user?.id, albumKey });

        if (_session?.exists) {
          setSession(_session.record);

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
        } else {
          // Session doesn't exist
          showMessage({ icon: 'warning', title: t('Album does not exist') });

          // Clean up invited sessions only for anonymous users
          if (!isLoggedInUser && sessionIdParams) {
            const localStorageData = getDataParam('useLocalStorage');
            const existingInvitedSessions = { ...localStorageData?.invitedSessions };
            delete existingInvitedSessions?.[sessionIdParams];
            
            updateLocalSessionData({
              invitedSessions: existingInvitedSessions,
            });
          }

          setTimeout(() => {
            if (user) navigate('/app');
            else navigate(localize('/albums'));
          }, 1000);
          return;
        }

        await fetchPhotoSession(effectiveSessionId, 1);
      } catch (error) {
        console.error('Error loading session:', error);
      } finally {
        setIsLoading(false);
      }
    })();

    return () => clearPhotos();
  }, [sessionId, user]); // Include both sessionId and user in dependencies

  useInfiniteScroll(() => {
    if (!photosLoading && !isLoadingMore && page < totalPages && session) {
      fetchNextPageForActiveSession();
    }
  });

  // Losing the internet for a moment shouldn't take away an album that's already on screen
  if (error && page === 0 && !isNew) {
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
  
  if (!session || !effectiveRoleId) {
    return <AlbumMessage />;
  }

  return (
    <PhotoSession
      session={session}
      photoSession={photos}
      pendingPhotos={pendingPhotos}
      isLoading={isLoading || (photosLoading && !isNew)}
      isLoadingMore={isLoadingMore}
      hasMore={page < totalPages}
      totalPhotos={totalItems}
      allSessionsSize={totalDeviceSessionsSize}
      roleId={effectiveRoleId}
      user={user || null}
    />
  );
};

export default PhotoSessionContent;
