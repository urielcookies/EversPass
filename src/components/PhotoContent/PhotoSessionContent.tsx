import { useEffect, useLayoutEffect, useState, useRef, type ReactNode } from 'react';
import { navigate } from 'astro:transitions/client';
import { useStore } from '@nanostores/react';
import LoadFailed from '@/components/LoadFailed';
import AlbumMessage, { showMessage } from '@/components/PhotoContent/AlbumMessage';
import PhotoSession from '@/components/PhotoContent/PhotoSession';
import { $activePhotoSession, clearPhotos, fetchPhotoSession, fetchNextPageForActiveSession, forgetPhotos, loadFirstImages, showKnownPhotos } from '@/stores/photoSessionStore';
import { $sessions, fetchSessions, NEW_ALBUM_ID, takeCreatedSession, takeNewAlbum, type NewAlbum, type SessionRecord } from '@/stores/sessionsStore'; 
import useInfiniteScroll from '@/hooks/useInfiniteScroll';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { getAlbumUrl } from '@/components/SessionContent/CreateAlbumForm';
import useIsFindingAccount from '@/hooks/useIsFindingAccount';
import usePurgeExpiredLocalSessionData from '@/hooks/usePurgeExpiredLocalSessionData';
import findSession from '@/services/findSession';
import { getShareKey, rememberAlbumKeys } from '@/lib/access';
import { getDataParam, setDataParam, updateLocalSessionData } from '@/lib/encryptRole';
import { find, isEqual } from 'lodash-es';
import { usePageText } from '@/i18n/usePageText';
import type { User } from '@/types/user';
import { prefersLessMotion } from '@/lib/preferences';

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

/** Gives a new album its real address, without loading the page again. */
const replaceAddress = (address: string): void =>
  History.prototype.replaceState.call(window.history, window.history.state, '', address);

/** Comes in softly after the ghost, instead of popping up. */
const Reveal = ({ isSoft, children }: { isSoft: boolean; children: ReactNode }) => {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (isSoft && !prefersLessMotion()) {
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
  /** Opened before the backend answered, so it has no real ID yet. */
  const [isCreating, setIsCreating] = useState(false);
  const [hasCreateFailed, setHasCreateFailed] = useState(false);
  const newAlbumRef = useRef<NewAlbum | null>(null);
  const isLeftRef = useRef(false);
  const isFindingAccount = useIsFindingAccount(user);
  const [expectedPhotos, setExpectedPhotos] = useState<number>();
  /** Nothing is known about the photos yet, so the ghost stays until the whole album can show at once. */
  const [isHeld, setIsHeld] = useState(false);
  const [wasHeld, setWasHeld] = useState(false);

  /** Nothing could be loaded, which says nothing about whether the album still exists. */
  const [hasLoadFailed, setHasLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const retryLoading = () => {
    setHasLoadFailed(false);
    setAttempt((current) => current + 1);
  };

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
    storageLimit,
    pinned,
  } = useStore($activePhotoSession);

  const goToAlbums = () => navigate(user ? '/app' : localize('/albums'), { history: 'replace' });

  const finishCreating = async (album: NewAlbum) => {
    const created = await album.creation;
    if (isLeftRef.current) {
      return;
    }
    if (!created) {
      setHasCreateFailed(true);
      return;
    }
    replaceAddress(getAlbumUrl(created.id, user ?? null, localize));
    setSession(created);
    setIsCreating(false);
    // Only this knows how much storage the other albums already use
    void fetchPhotoSession(created.id, 1);
  };

  const retryCreating = () => {
    const album = newAlbumRef.current;
    if (album) {
      setHasCreateFailed(false);
      album.retry();
      void finishCreating(album);
    }
  };

  // Before the first paint, so an album that is already known never shows the ghost
  useLayoutEffect(() => {
    let isCurrent = true;
    isLeftRef.current = false;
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

      if (effectiveSessionId === NEW_ALBUM_ID) {
        const album = takeNewAlbum();
        if (!album) {
          // The page was loaded again before the album had an address of its own
          void goToAlbums();
          return;
        }
        newAlbumRef.current = album;
        setSession(album.draft);
        setIsNew(true);
        setIsCreating(true);
        setIsHeld(false);
        void finishCreating(album);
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
            
            const expiresAt = _session.record.expires_at;
            // A link with another key can allow more than the saved one, and an album can last longer than its link says
            if (
              !existingInvitedSession ||
              !isEqual(existingInvitedSession.albumKey, albumKey) ||
              existingInvitedSession.expire_at !== expiresAt
            ) {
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
                    expire_at: expiresAt,
                  },
                };

                updateLocalSessionData({ invitedSessions: updatedInvitedSessions });
                console.log('Fallback: Saved session data from component');
              }
            } else {
              console.log('URL processor already saved session data');
            }
          }
        } else if (!_session && !knownSession) {
          setHasLoadFailed(true);
          return;
        } else if (_session) {
          // Session doesn't exist
          setSession(null);
          clearPhotos();
          forgetPhotos(effectiveSessionId);
          const isGoneForGuest = !user;
          if (!isGoneForGuest) {
            showMessage({ icon: 'warning', title: t('Album does not exist') });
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
      isLeftRef.current = true;
      clearPhotos();
    };
  }, [sessionId, user, attempt]); // Include both sessionId and user in dependencies

  const isReady = !isLoading && !photosLoading;
  useEffect(() => {
    if (!isHeld || !isReady) {
      return;
    }
    let isCurrent = true;
    void loadFirstImages(photos, pinned).then(() => {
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
    // After a failure, the album's end has a button to try again
    if (!error && !photosLoading && !isLoadingMore && page < totalPages && session) {
      fetchNextPageForActiveSession();
    }
  });

  if (hasLoadFailed) {
    return <LoadFailed area="albums" message="This album couldn't be loaded. Check your connection and try again." onRetry={retryLoading} />;
  }

  // Losing the internet for a moment shouldn't take away an album that's already on screen
  if (error && page === 0 && !isNew && !isLoading && session) {
    return <LoadFailed area="albums" message="This album couldn't be loaded. Check your connection and try again." onRetry={retryLoading} />;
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
  
  if (!session || !effectiveRoleId || isHeld || isFindingAccount) {
    return <AlbumMessage />;
  }

  return (
    // A new album gets its real ID while it's open, and shouldn't start over
    <Reveal key={isNew ? NEW_ALBUM_ID : session.id} isSoft={wasHeld}>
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
        storageLimit={storageLimit}
        pinned={pinned}
        roleId={effectiveRoleId}
        user={user || null}
        isCreating={isCreating}
        onSessionChange={(changes) => setSession((current) => current && { ...current, ...changes })}
      />
      <AlertDialog open={hasCreateFailed}>
        <AlertDialogContent className="w-[calc(100%-2rem)] max-w-sm rounded-lg">
          <AlertDialogHeader>
            <AlertDialogTitle>{t("The album couldn't be created.")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('Check your connection and try again. Any photos you picked are still here.')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => void goToAlbums()}>{t('Back to your albums')}</AlertDialogCancel>
            <AlertDialogAction onClick={retryCreating}>{t('Try again')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Reveal>
  );
};

export default PhotoSessionContent;
