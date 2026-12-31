import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ChangeEvent,
} from 'react';
import { useStore } from '@nanostores/react';
import { ChevronLeft, CircleCheck, Download, Heart, ImagePlus, Loader2, Pencil, Pin, PinOff, Trash2 } from 'lucide-react';
import { chunk, clamp, find, last, maxBy, orderBy, partition, reject, sumBy, times, uniqBy } from 'lodash-es';
import { navigate } from 'astro:transitions/client';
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
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import HoldMenu from '@/components/HoldMenu';
import EventPass from '@/components/PhotoContent/EventPass';
import KeepAlbum from '@/components/PhotoContent/KeepAlbum';
import StorageMeter from '@/components/SessionContent/StorageMeter';
import useSessionSubscription from '@/hooks/usePhotoSessionSubscription';
import { usePageText } from '@/i18n/usePageText';
import { getUploaderTag } from '@/lib/access';
import { askToEdit } from '@/lib/albumEdit';
import { getFreeStorageGB, getStorageLimitGB } from '@/lib/constants';
import { cn } from '@/lib/utils';
import { deletePhotoById } from '@/services/deletePhotoById';
import type { PhotoRecord } from '@/services/fetchPhotosForSession';
import { getReadyLink, prepareShareLink } from '@/services/shortenUrl';
import {
  $activePhotoSession,
  $deletedPhotoIds,
  fetchAllPhotos,
  fetchNextPageForActiveSession,
  fetchPhotoSession,
  hidePhotos,
  removePhoto,
  showPendingPhotos,
  unhidePhotos,
} from '@/stores/photoSessionStore';
import type { SessionRecord } from '@/stores/sessionsStore';
import { $uploads, addUploads, isActive, markInAlbum, resumeUploads } from '@/stores/uploadsStore';
import { flushSync } from 'react-dom';
import { movePhoto, movePhotos } from '@/lib/albumTransition';
import { fitInside, hasPicture, startFlight, type Flight } from '@/lib/openMotion';
import { mustStopOffline } from '@/lib/offline';
import { takeSharedFiles } from '@/lib/sharedFiles';
import type { User } from '@/types/user';
import { AlbumMenu, BottomActions, CoverActions, SORT_LABELS, type SortOption } from './AlbumActions';
import AlbumCover from './AlbumCover';
import AlbumMessage, { showMessage } from './AlbumMessage';
import ReportLink from '@/components/Report/ReportLink';
import { noteStep } from '@/lib/report/lastSteps';
import type { ProblemKind } from '@/services/reportProblem';
import GhostCountdown from './GhostCountdown';
import PhotoFeed, { TOP_BARS_HEIGHT } from './PhotoFeed';
import PhotoGrid from './PhotoGrid';
import PhotoViewModal, { VIEWER_COLOR } from './PhotoViewModal';
import PhotoViewTabs from './PhotoViewTabs';
import SelectionBar, { SaveMessage, savePhotos, type ReadyPhotos, type SaveProgress } from './SelectionBar';
import { getAlbumAccept, isRawName } from '@/lib/rawPhotos';
import SharePageModal from './SharePageModal';
import UploadPhotosMessage from './UploadPhotosMessage';
import UploadPhotosModal from './UploadPhotosModal';
import { useLikes } from './useLikes';
import { usePins } from './usePins';
import { useTapAway } from './useTapAway';

interface PhotoSessionProps {
  session: SessionRecord;
  photoSession: PhotoRecord[];
  pendingPhotos: PhotoRecord[];
  isLoading: boolean;
  isLoadingMore: boolean;
  hasMore: boolean;
  totalPhotos: number;
  /** Known before the photos themselves, or missing when nothing is known yet. */
  expectedPhotos?: number;
  allSessionsSize: number;
  /** What the free albums of this album's owner share, in bytes. Missing until the photos load. */
  storageLimit?: number;
  /** On the cover. Missing when the server doesn't know about pins yet. */
  pinned?: PhotoRecord[];
  roleId: 'VIEWER' | 'EDITOR' | 'OWNER';
  user: User | null;
  /** Already open, but the backend hasn't answered yet, so nothing can be sent to it. */
  isCreating?: boolean;
  onSessionChange: (changes: Partial<SessionRecord>) => void;
}

const PHONE_QUERY = '(max-width: 767px)';
const NEARLY_FULL = 0.8;
/** How long it says that photos were added when they're already on screen. */
const NEW_PHOTOS_SHOWN_MS = 6000;
/** Roughly what the buttons at the bottom of phones cover. */
const BOTTOM_BAR_HEIGHT = 90;

const watchPhone = (onChange: () => void): (() => void) => {
  const query = window.matchMedia(PHONE_QUERY);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
};

const useIsPhone = (): boolean => useSyncExternalStore(watchPhone, () => window.matchMedia(PHONE_QUERY).matches);

/** The feed has its own step in the browser's history, so a phone's back button returns to the grid. */
const isFeedStep = (state: unknown): boolean =>
  typeof state === 'object' && state !== null && 'isAlbumFeed' in state && state.isAlbumFeed === true;

/** Astro replaces this method, and would load the page again. */
const addFeedStep = (): void =>
  History.prototype.pushState.call(window.history, { ...window.history.state, isAlbumFeed: true }, '', window.location.href);

/** Computers often don't say what kind of file a RAW photo is. */
const isPhotoOrVideo = ({ type, name }: File): boolean => type.startsWith('image/') || type.startsWith('video/') || isRawName(name);

/** Files dragged from the computer, and not a picture dragged from the page itself. */
const hasFiles = ({ dataTransfer }: DragEvent): boolean =>
  Boolean(dataTransfer?.types.includes('Files') && !dataTransfer.types.includes('text/html'));

/** How many photos are deleted at the same time. */
const SLOW_SAVE_MS = 1200;
const DELETES_AT_ONCE = 4;
const MAX_PLACEHOLDERS = 13;
/** How far below the screen the end can be before more is loaded, counting the squares there. */
const LOAD_MORE_MARGIN = '2000px';
/** Squares at the end of the grid while there is more to load. */
const MAX_COMING = 12;

/** The shape of the photos that are on their way, so the page doesn't jump when they get here. */
const PhotoPlaceholders = ({ count = MAX_PLACEHOLDERS }: { count?: number }) => {
  const { t } = usePageText();
  return (
    <div role="status">
      <span className="sr-only">{t('Loading photos...')}</span>
      <div aria-hidden="true" className="motion-safe:animate-pulse">
        <div className="px-3.5 pb-2 pt-3.5 md:px-0">
          <div className="h-6 w-20 rounded bg-slate-200 dark:bg-slate-800 md:h-7" />
        </div>
        <div className="grid grid-cols-3 gap-0.5 md:grid-cols-4 md:gap-1.5">
          {times(Math.min(count, MAX_PLACEHOLDERS), (index) => (
            <div
              key={index}
              className={cn(
                'aspect-square bg-slate-200 dark:bg-slate-800 md:aspect-[3/2] md:rounded-[3px]',
                index === 0 && count >= 3 && 'max-md:col-span-2 max-md:row-span-2',
              )}
            />
          ))}
        </div>
      </div>
    </div>
  );
};

/** Its own component, so it can start once a new album has its ID. */
const LiveUpdates = ({ sessionId, shouldHoldNew }: { sessionId: string; shouldHoldNew: () => boolean }) => {
  useSessionSubscription(sessionId, shouldHoldNew);
  return null;
};

const PhotoSession = ({
  session,
  photoSession: loadedPhotos,
  pendingPhotos: heldPhotos,
  isLoading,
  isLoadingMore,
  hasMore,
  totalPhotos: loadedTotal,
  expectedPhotos,
  allSessionsSize,
  storageLimit,
  pinned: loadedPins,
  roleId,
  user,
  isCreating = false,
  onSessionChange,
}: PhotoSessionProps) => {
  const { t, localize } = usePageText();
  const deletedIds = useStore($deletedPhotoIds);
  const photoSession = useMemo(() => reject(loadedPhotos, ({ id }) => deletedIds.has(id)), [loadedPhotos, deletedIds]);
  const pinned = useMemo(() => loadedPins && reject(loadedPins, ({ id }) => deletedIds.has(id)), [loadedPins, deletedIds]);
  // The server's count can be behind while it deletes, and with everything loaded it isn't needed
  const totalPhotos =
    deletedIds.size > 0 && !hasMore
      ? photoSession.length + heldPhotos.length
      : Math.max(loadedTotal - (loadedPhotos.length - photoSession.length), 0);
  const isPhone = useIsPhone();
  const [pickedFiles, setPickedFiles] = useState<File[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const pickerRef = useRef<HTMLInputElement>(null);
  const isPicking = pickedFiles.length > 0;
  /** Picked before a new album could take them. */
  const [waitingFiles, setWaitingFiles] = useState<File[]>([]);
  const [showShareModal, setShowShareModal] = useState(false);
  const [oneView, setOneView] = useState(() => isFeedStep(window.history.state));
  const [selectedPhotoId, setSelectedPhotoId] = useState<string | null>(null);
  const [activePhotoId, setActivePhotoId] = useState<string | null>(null);
  const flightRef = useRef<Flight | null>(null);
  const [sort, setSort] = useState<SortOption>('newest');
  const { likedIds, handleToggleLike } = useLikes(session, () => showError(t("Your like couldn't be saved. Check your connection.")));
  const [isSelecting, setIsSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState(new Set<string>());
  const [idsToDelete, setIdsToDelete] = useState<string[]>([]);
  // The question still shows its count while it closes
  const deleteCountRef = useRef(0);
  if (idsToDelete.length > 0) {
    deleteCountRef.current = idsToDelete.length;
  }
  const [held, setHeld] = useState<{ photoId: string; element: Element } | null>(null);
  const [saving, setSaving] = useState<SaveProgress | null>(null);
  /** One photo is usually saved before there is anything to say about it. */
  const [isSaveSlow, setIsSaveSlow] = useState(false);
  const [readyPhotos, setReadyPhotos] = useState<ReadyPhotos | null>(null);
  const [savedCount, setSavedCount] = useState(0);
  const isSaveShown = readyPhotos !== null || (saving ? saving.total > 1 || isSaveSlow : savedCount > 0);
  const [isCoverGone, setIsCoverGone] = useState(false);
  const coverRef = useRef<HTMLElement>(null);
  const photosRef = useRef<HTMLElement>(null);
  const albumRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const saveControllerRef = useRef<AbortController | null>(null);
  const gridScrollRef = useRef(0);
  const viewedPhotoIdRef = useRef<string | null>(null);
  const openedPhotoIdRef = useRef<string | null>(null);
  const isLeavingFeedRef = useRef(false);

  // While the cover shows, new photos can show up on their own
  const shouldHoldNew = () => sort === 'newest' && (isCoverGone || activePhotoId !== null);

  useEffect(() => {
    if (!isCreating) {
      prepareShareLink({ sessionId: session.id, sessionName: session.name, expireAt: session.expires_at });
    }
  }, [isCreating, session.id, session.name, session.expires_at]);

  const canEdit = roleId === 'EDITOR' || roleId === 'OWNER';
  const uploaderTag = useMemo(() => (roleId === 'EDITOR' ? getUploaderTag(session.id) : null), [roleId, session.id]);
  /** Guests who can add photos can only take back their own, once the server says who added each one. */
  const canDelete = (photo: PhotoRecord): boolean =>
    roleId === 'OWNER' || (uploaderTag !== null && (photo.uploader_tag === undefined || photo.uploader_tag === uploaderTag));
  const freeGB = storageLimit ? storageLimit / 1024 ** 3 : getFreeStorageGB(Boolean(user) || !session.is_mine);
  const limitGB = getStorageLimitGB(session, freeGB);
  const usedShare = allSessionsSize / (limitGB * 1024 ** 3);
  const isFull = usedShare >= 1;
  const albumName = session.name || t('Album');
  const isFeed = isPhone && oneView && !isSelecting;

  const { items: allUploads } = useStore($uploads);
  const uploads = useMemo(() => allUploads.filter(({ albumId }) => albumId === session.id), [allUploads, session.id]);
  const isAdding = uploads.some(isActive);

  /** Someone's own photos never wait behind the "new photos" button, and don't show twice while they're being sent. */
  const { ownPhotos, pendingPhotos } = useMemo(() => {
    const ownIds = new Set(uploads.map(({ recordId }) => recordId));
    const sending = find(uploads, { status: 'sending' });
    const settled = photoSession.concat(heldPhotos).filter(
      ({ id, originalFilename, size }) =>
        ownIds.has(id) || !sending || originalFilename !== sending.name || size !== sending.size,
    );
    const visibleIds = new Set(settled.map(({ id }) => id));
    const [ownHeld, pending] = partition(heldPhotos.filter(({ id }) => visibleIds.has(id)), ({ id }) => ownIds.has(id));
    const shown = photoSession.filter(({ id }) => visibleIds.has(id));
    return { ownPhotos: uniqBy([...ownHeld, ...shown], 'id'), pendingPhotos: pending };
  }, [photoSession, heldPhotos, uploads]);

  // When everything loaded so far is deleted, the rest is still on its way
  const isMoreComing = hasMore && photoSession.length < loadedPhotos.length && totalPhotos > 0;
  const isEmpty = !isMoreComing && ownPhotos.length === 0 && pendingPhotos.length === 0 && !uploads.some(({ isInAlbum }) => !isInAlbum);

  const isWaiting = isEmpty && isLoading && expectedPhotos !== 0;

  const photos = useMemo(() => {
    if (sort === 'most-liked') {
      return orderBy(ownPhotos, ['likes', 'created'], ['desc', 'desc']);
    }
    return orderBy(ownPhotos, ['created'], [sort === 'oldest' ? 'asc' : 'desc']);
  }, [ownPhotos, sort]);
  const photosInAlbum = Math.max(totalPhotos - pendingPhotos.length, photos.length);

  const { error: loadError } = useStore($activePhotoSession);
  const hasFailedToLoadMore = hasMore && Boolean(loadError) && !isLoading && !isLoadingMore;
  const missingCount = loadedTotal - loadedPhotos.length - heldPhotos.length;
  // Other orders put the photos that are coming somewhere in the middle
  const comingCount = hasMore && !hasFailedToLoadMore && sort === 'newest' && !isFeed ? clamp(missingCount, 0, MAX_COMING) : 0;

  useEffect(() => markInAlbum(new Set(photos.map(({ id }) => id))), [photos, uploads]);

  useEffect(() => {
    if (!canEdit || isCreating) {
      return;
    }
    const resume = () => {
      if (document.visibilityState === 'visible') {
        void resumeUploads(session.id);
      }
    };
    resume();
    document.addEventListener('visibilitychange', resume);
    return () => document.removeEventListener('visibilitychange', resume);
  }, [canEdit, isCreating, session.id]);

  const [justAdded, setJustAdded] = useState<PhotoRecord[]>([]);
  const newestSeenRef = useRef<string | null>(null);
  useEffect(() => {
    if (isLoading) {
      return;
    }
    const all = [...pendingPhotos, ...ownPhotos];
    const newestSeen = newestSeenRef.current;
    const newest = maxBy(all, 'created')?.created ?? '';
    // Deleting the newest photo doesn't make the one before it news
    newestSeenRef.current = newestSeen !== null && newestSeen > newest ? newestSeen : newest;
    // What was there when the album opened isn't news
    if (newestSeen === null) {
      return;
    }
    const ownIds = new Set(uploads.map(({ recordId }) => recordId));
    const added = ownPhotos.filter(({ id, created }) => created > newestSeen && !ownIds.has(id));
    if (added.length > 0) {
      setJustAdded((current) => orderBy(uniqBy([...added, ...current], 'id'), 'created', 'desc'));
    }
  }, [ownPhotos, pendingPhotos, uploads, isLoading]);

  useEffect(() => {
    if (justAdded.length === 0) {
      return;
    }
    const timer = setTimeout(() => setJustAdded([]), NEW_PHOTOS_SHOWN_MS);
    return () => clearTimeout(timer);
  }, [justAdded]);

  const isShowingUploadsRef = useRef(false);
  useEffect(() => {
    if (!isShowingUploadsRef.current || !isAdding) {
      return;
    }
    isShowingUploadsRef.current = false;
    // Once the grid is back in place with the new photos in it, to see them come up
    requestAnimationFrame(() => {
      const photosTop = (photosRef.current?.getBoundingClientRect().top ?? 0) - TOP_BARS_HEIGHT;
      const pageEnd = (albumRef.current?.getBoundingClientRect().bottom ?? 0) - window.innerHeight;
      // No further than the end of the album, or the message would cover the buttons there
      window.scrollBy({ top: isPhone ? Math.min(photosTop, pageEnd) : photosTop, behavior: 'smooth' });
    });
  }, [uploads, isAdding]);

  const wasAddingRef = useRef(false);
  useEffect(() => {
    // In case a live update was missed while the internet was away
    if (wasAddingRef.current && !isAdding) {
      void fetchPhotoSession(session.id, 1, { isHoldingNew: shouldHoldNew() });
    }
    wasAddingRef.current = isAdding;
  }, [isAdding]);

  useEffect(() => {
    if (!coverRef.current) {
      return;
    }
    // The album's name moves to a bar of its own once the cover is behind it
    const observer = new IntersectionObserver(
      // A quick scroll down and back up arrives together, and only the latest counts
      (entries) => setIsCoverGone(!last(entries)?.isIntersecting),
      { rootMargin: '-57px 0px 0px 0px' },
    );
    observer.observe(coverRef.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!endRef.current || !hasMore || hasFailedToLoadMore) {
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        // This can run just after a failure, which would try again and again
        if (entry.isIntersecting && !$activePhotoSession.get().error) {
          void fetchNextPageForActiveSession();
        }
      },
      { rootMargin: LOAD_MORE_MARGIN },
    );
    observer.observe(endRef.current);
    return () => observer.disconnect();
  }, [hasMore, hasFailedToLoadMore, photoSession.length, isLoading]);

  useEffect(() => {
    if (!hasFailedToLoadMore) {
      return;
    }
    const tryAgain = () => void fetchNextPageForActiveSession();
    window.addEventListener('online', tryAgain);
    return () => window.removeEventListener('online', tryAgain);
  }, [hasFailedToLoadMore]);

  useEffect(() => () => saveControllerRef.current?.abort(), []);

  useEffect(() => {
    if (isFeed && !isFeedStep(window.history.state)) {
      addFeedStep();
    } else if (!isFeed && isFeedStep(window.history.state)) {
      isLeavingFeedRef.current = true;
      window.history.back();
    }
  }, [isFeed]);

  const handleBack = (event: Event) => {
    const isOnFeedStep = isFeedStep(window.history.state);
    if (isFeed && !isOnFeedStep) {
      event.preventDefault();
      if (isPicking || showShareModal || idsToDelete.length > 0) {
        setPickedFiles([]);
        setShowShareModal(false);
        setIdsToDelete([]);
        addFeedStep();
      } else {
        closeFeed();
      }
    } else if (isOnFeedStep) {
      event.preventDefault();
      openFeed(viewedPhotoIdRef.current);
    } else if (isLeavingFeedRef.current) {
      event.preventDefault();
    }
    isLeavingFeedRef.current = false;
  };
  const handleBackRef = useRef(handleBack);
  handleBackRef.current = handleBack;
  useEffect(() => {
    const listener = (event: Event) => handleBackRef.current(event);
    document.addEventListener('everspass:back', listener);
    return () => document.removeEventListener('everspass:back', listener);
  }, []);

  const wasFeedRef = useRef(isFeed);
  useLayoutEffect(() => {
    if (wasFeedRef.current && !isFeed) {
      window.scrollTo({ top: gridScrollRef.current, behavior: 'instant' });
      const tile = photosRef.current?.querySelector(`[data-photo-id="${viewedPhotoIdRef.current}"]`);
      const box = tile?.getBoundingClientRect();
      const isHidden = box && (box.top < TOP_BARS_HEIGHT || box.bottom > window.innerHeight - BOTTOM_BAR_HEIGHT);
      // Someone who scrolled on in the feed goes to the photo they stopped at
      if (isHidden && viewedPhotoIdRef.current !== openedPhotoIdRef.current) {
        tile?.scrollIntoView({ block: 'center', behavior: 'instant' });
      }
    }
    wasFeedRef.current = isFeed;
  }, [isFeed]);

  const showError = (message: string, problem?: ProblemKind) => {
    if (problem) {
      noteStep('something failed');
    }
    showMessage({ icon: 'warning', title: message, problem });
  };

  /** Loads the whole album first, for actions that need every photo. */
  const loadAll = async (): Promise<PhotoRecord[]> => {
    try {
      return await fetchAllPhotos();
    } catch {
      showError(t("Photos couldn't be loaded"), 'load');
      return [];
    }
  };

  const handleSort = (option: SortOption) => {
    setSort(option);
    if (option !== 'newest') {
      showPendingPhotos();
      void loadAll();
    }
  };

  const goToPhotos = () => {
    const top = photosRef.current?.getBoundingClientRect().top ?? 0;
    if (top < 0) {
      window.scrollTo({ top: window.scrollY + top - (isPhone ? TOP_BARS_HEIGHT : 80), behavior: 'instant' });
    }
  };

  const findPhoto = (photoId: string | null) => {
    const place = photoId && photosRef.current?.querySelector(`[data-photo-id="${photoId}"]`);
    // In the grid the whole square moves, and in the feed only the picture on the card
    return place ? place.querySelector('article > div img, article > div video') ?? place : null;
  };

  const openFeed = useCallback((photoId: string | null) => {
    gridScrollRef.current = window.scrollY;
    openedPhotoIdRef.current = photoId;
    viewedPhotoIdRef.current = photoId;
    movePhoto(
      () => findPhoto(photoId),
      () => {
        setSelectedPhotoId(photoId);
        setOneView(true);
      },
      () => findPhoto(photoId),
      true,
    );
  }, []);

  const closeFeed = () => {
    if (!isFeed) {
      setSelectedPhotoId(null);
      setOneView(false);
      return;
    }
    movePhoto(
      () => findPhoto(viewedPhotoIdRef.current),
      () => {
        setSelectedPhotoId(null);
        setOneView(false);
      },
      () => findPhoto(viewedPhotoIdRef.current),
      false,
    );
  };

  const handleView = (isOpening: boolean) => {
    if (isOpening === oneView) {
      goToPhotos();
    } else if (isOpening) {
      const isScrolled = (photosRef.current?.getBoundingClientRect().top ?? 0) < TOP_BARS_HEIGHT;
      const tiles = Array.from(photosRef.current?.querySelectorAll<HTMLElement>('[data-photo-id]') ?? []);
      const firstOnScreen = tiles.find((tile) => tile.getBoundingClientRect().top >= TOP_BARS_HEIGHT);
      openFeed((isScrolled && firstOnScreen?.dataset.photoId) || null);
    } else {
      closeFeed();
    }
  };

  const handleOpenPhoto = useCallback(
    (photo: PhotoRecord) => {
      if (isPhone) {
        openFeed(photo.id);
      } else {
        const picture = findPhoto(photo.id)?.querySelector('img');
        flightRef.current = hasPicture(picture) ? startFlight(picture, { from: picture.getBoundingClientRect(), layer: 'top' }) : null;
        setActivePhotoId(photo.id);
      }
    },
    [isPhone, openFeed],
  );

  const handleShowPending = () => {
    showPendingPhotos();
    if (isFeed) {
      setSelectedPhotoId(pendingPhotos[0].id);
    } else {
      requestAnimationFrame(goToPhotos);
    }
  };

  const stopSelecting = () => {
    setIsSelecting(false);
    setSelectedIds(new Set());
  };

  useTapAway(isSelecting, stopSelecting);

  /** The large picture shrinks into its place in the grid, which can be another one than it came from. */
  const closePhoto = (picture: Element | null) => {
    const tile = findPhoto(activePhotoId)?.querySelector('img');
    const shown = [picture, tile].find(hasPicture);
    if (!picture || !shown || !tile) {
      setActivePhotoId(null);
      return;
    }
    const { naturalWidth, naturalHeight } = tile;
    const from = fitInside(picture.getBoundingClientRect(), naturalWidth / naturalHeight || 1);
    const flight = startFlight(shown, { from, layer: 'top', backdrop: { className: VIEWER_COLOR, isLeaving: true } });
    flushSync(() => setActivePhotoId(null));
    if (!flight) {
      return;
    }
    const { top, bottom } = tile.getBoundingClientRect();
    if (top < TOP_BARS_HEIGHT || bottom > window.innerHeight) {
      tile.scrollIntoView({ block: 'center', behavior: 'instant' });
    }
    tile.style.opacity = '0';
    void flight.fly(tile.getBoundingClientRect(), { isClosing: true }).then(() => {
      tile.style.opacity = '';
      flight.remove();
    });
  };

  const startSelecting = () => {
    closeFeed();
    setIsSelecting(true);
  };

  const selectPhoto = (photoId: string) => {
    startSelecting();
    setSelectedIds(new Set([photoId]));
  };

  const handleHold = (photoId: string, element: Element) => setHeld({ photoId, element });

  const handleToggleSelected = (photoId: string) =>
    setSelectedIds((current) => {
      const next = new Set(current);
      if (!next.delete(photoId)) {
        next.add(photoId);
      }
      return next;
    });

  const handleSelectGroup = (ids: string[]) =>
    setSelectedIds((current) => {
      const isAllSelected = ids.every((id) => current.has(id));
      const others = [...current].filter((id) => !ids.includes(id));
      return new Set(isAllSelected ? others : [...others, ...ids]);
    });

  const handleSelectAll = async () => {
    const all = await loadAll();
    setSelectedIds((current) => new Set(current.size === all.length ? [] : all.map(({ id }) => id)));
  };

  const handleSave = async (items: PhotoRecord[]) => {
    if (saving || items.length === 0) {
      return;
    }
    const controller = new AbortController();
    saveControllerRef.current = controller;
    setSavedCount(0);
    setSaving({ done: 0, total: items.length });
    noteStep('saved photos');
    const slowTimer = setTimeout(() => setIsSaveSlow(true), SLOW_SAVE_MS);
    const failed = await savePhotos(items, {
      signal: controller.signal,
      onProgress: setSaving,
      onReady: async (ready) => {
        await new Promise<void>((resolve) => {
          controller.signal.addEventListener('abort', () => resolve(), { once: true });
          setReadyPhotos({ ...ready, onSaved: resolve });
        });
        setReadyPhotos(null);
      },
    });
    clearTimeout(slowTimer);
    setIsSaveSlow(false);
    setSaving(null);
    if (failed > 0) {
      showError(t("{failed} of {total} photos couldn't be saved.", { failed, total: items.length }), 'save');
    } else if (!controller.signal.aborted) {
      stopSelecting();
      if (items.length > 1) {
        setSavedCount(items.length);
      }
    }
  };
  const hideSaved = useCallback(() => setSavedCount(0), []);

  const handleEdit = (photo: PhotoRecord) => {
    if (!mustStopOffline(t('Editing something from an album needs internet.'))) {
      void navigate(localize(askToEdit(photo, { id: session.id, name: session.name, roleId, userId: user?.id })));
    }
  };

  const askToDelete = (ids: string[]) => {
    if (!mustStopOffline(t('Deleting needs internet.'))) {
      setIdsToDelete(ids);
    }
  };

  const handleDelete = async () => {
    const items = photoSession.filter(({ id }) => idsToDelete.includes(id));
    const ids = items.map(({ id }) => id);
    setIdsToDelete([]);
    noteStep('deleted photos');
    // First, so the message that they're deleted doesn't show while they're still there
    await movePhotos(ids, () => {
      hidePhotos(ids);
      stopSelecting();
    });
    const failed: string[] = [];
    for (const group of chunk(items, DELETES_AT_ONCE)) {
      await Promise.all(
        group.map(({ id, session_id }) => deletePhotoById(id, session_id).catch(() => failed.push(id))),
      );
    }
    ids.filter((id) => !failed.includes(id)).forEach(removePhoto);
    if (failed.length > 0) {
      await movePhotos([], () => unhidePhotos(failed));
      showError(t("{failed} of {total} photos couldn't be deleted.", { failed: failed.length, total: ids.length }), 'other');
    }
  };

  const goToAlbums = () => {
    if (user) {
      navigate('/app');
    } else {
      navigate(localize('/albums'));
    }
  };

  // From one photo, back means the grid it was opened from
  const handleBackArrow = isFeed ? closeFeed : goToAlbums;
  const backLabel = isFeed ? t('Grid View') : t('Albums');
  const handleOpenShare = () => {
    if (getReadyLink(session.id, 'VIEWER') || !mustStopOffline(t('Sharing a new link needs internet.'))) {
      noteStep('opened Share');
      setShowShareModal(true);
    }
  };

  const pickFiles = (files: File[]) => {
    const photosAndVideos = files.filter(isPhotoOrVideo);
    if (photosAndVideos.length < files.length) {
      showError(t('Only photos and videos can be added.'));
    }
    setPickedFiles((current) =>
      uniqBy([...current, ...photosAndVideos], ({ name, size, lastModified }) => `${name}-${size}-${lastModified}`),
    );
  };

  const handlePick = (event: ChangeEvent<HTMLInputElement>) => {
    pickFiles(Array.from(event.target.files ?? []));
    // So the same photo can be picked again
    event.target.value = '';
  };

  const handleAddPicked = (files: File[]) => {
    setPickedFiles([]);
    if (isCreating) {
      setWaitingFiles((current) => [...current, ...files]);
      return;
    }
    stopSelecting();
    setSort('newest');
    addUploads(session.id, session.expires_at, files);
    if (isFeed) {
      closeFeed();
    }
    isShowingUploadsRef.current = true;
  };

  useEffect(() => {
    if (!isCreating && waitingFiles.length > 0) {
      setWaitingFiles([]);
      handleAddPicked(waitingFiles);
    }
  }, [isCreating, waitingFiles]);

  const openUpload = () => {
    // An empty album hasn't loaded anything yet, not even how much storage is left
    if (photos.length === 0 && !isCreating) {
      void fetchPhotoSession(session.id, 1);
    }
    pickerRef.current?.click();
  };

  const handleAdd = canEdit && !isFull ? openUpload : undefined;

  const pickFilesRef = useRef(pickFiles);
  pickFilesRef.current = pickFiles;
  const canAdd = handleAdd !== undefined;
  useEffect(() => {
    if (!canAdd) {
      return;
    }
    // Shared from the phone's gallery, and this is the album they were meant for
    void takeSharedFiles('album').then((files) => {
      if (files.length > 0) {
        pickFilesRef.current(files);
      }
    });
  }, [canAdd]);
  useEffect(() => {
    if (!canAdd) {
      return;
    }
    const handleOver = (event: DragEvent) => {
      if (hasFiles(event)) {
        event.preventDefault();
        setIsDragging(true);
      }
    };
    const handleLeave = (event: DragEvent) => {
      if (!event.relatedTarget) {
        setIsDragging(false);
      }
    };
    const handleDrop = (event: DragEvent) => {
      if (hasFiles(event)) {
        event.preventDefault();
        pickFilesRef.current(Array.from(event.dataTransfer?.files ?? []));
      }
      setIsDragging(false);
    };
    window.addEventListener('dragover', handleOver);
    window.addEventListener('dragleave', handleLeave);
    window.addEventListener('drop', handleDrop);
    return () => {
      window.removeEventListener('dragover', handleOver);
      window.removeEventListener('dragleave', handleLeave);
      window.removeEventListener('drop', handleDrop);
    };
  }, [canAdd]);
  const heldPhoto = held && find(photos, { id: held.photoId });
  const pins = usePins(session.id, pinned, roleId === 'OWNER', showError);
  const selectedPhotos = photos.filter(({ id }) => selectedIds.has(id));
  const toolClasses =
    'rounded-md px-2 py-2 font-semibold text-slate-700 hover:text-slate-950 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:text-slate-200 dark:hover:text-white';

  return (
    <div ref={albumRef} data-album-view={session.id}>
      {!isCreating && <LiveUpdates sessionId={session.id} shouldHoldNew={shouldHoldNew} />}
      <AlbumCover
        ref={coverRef}
        name={albumName}
        photos={ownPhotos}
        pinned={pinned}
        totalPhotos={isWaiting ? expectedPhotos : totalPhotos}
        isWaiting={isWaiting}
        expiresAt={session.expires_at}
        onBack={handleBackArrow}
        backLabel={backLabel}
        actions={<CoverActions onAdd={handleAdd} onShare={handleOpenShare} />}
        menu={
          <AlbumMenu
            sort={sort}
            onSort={handleSort}
            hasPhotos={!isEmpty}
            onSelect={startSelecting}
            onDownloadAll={() => void loadAll().then(handleSave)}
          />
        }
      />

      {!isSelecting && (
        <div
          inert={!isCoverGone}
          className={cn(
            'fixed inset-x-0 top-0 z-40 flex h-14 items-center gap-1 bg-white px-1.5 text-slate-950 transition-opacity duration-150 dark:bg-slate-950 dark:text-white md:hidden',
            !isCoverGone && 'opacity-0',
          )}
        >
          <button
            type="button"
            onClick={handleBackArrow}
            aria-label={backLabel}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
          >
            <ChevronLeft className="h-7 w-7" />
          </button>
          <p className="min-w-0 flex-1 truncate text-lg font-extrabold" style={{ fontStretch: '115%' }}>{albumName}</p>
          <GhostCountdown
            expiresAt={session.expires_at}
            isShort
            className="shrink-0 pl-2 pr-2.5 text-sm font-bold text-amber-700 dark:text-amber-300"
          />
        </div>
      )}

      {session.is_mine && !isCreating && !isSelecting && !isFeed && (
        <>
          <KeepAlbum session={session} onChange={onSessionChange} />
          <EventPass session={session} user={user} onChange={onSessionChange} />
        </>
      )}

      {canEdit && usedShare >= NEARLY_FULL && (
        <div className="mx-auto max-w-7xl px-3.5 pb-4 sm:px-6 lg:px-8">
          <StorageMeter usedBytes={allSessionsSize} limitGB={limitGB} />
          {isFull && (
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
              {t('Storage is full. Delete photos or albums to add more.')}
            </p>
          )}
        </div>
      )}

      {isPhone && (!isEmpty || isWaiting) && !isSelecting && <PhotoViewTabs oneView={oneView} setOneView={handleView} />}

      <section
        ref={photosRef}
        className={cn(
          'mx-auto max-w-7xl md:px-6 md:pb-16 md:pt-3 lg:px-8',
          // Leaves the last photos in sight above the message
          uploads.length > 0 && 'max-md:pb-20',
        )}
      >
        {isWaiting && !isPicking ? (
          <PhotoPlaceholders count={expectedPhotos} />
        ) : isEmpty ? (
          <UploadPhotosMessage handleOpenUploadModal={handleAdd} />
        ) : (
          <div className="relative">
            {!isPhone && !isSelecting && (
              <div className="absolute right-0 top-1.5 z-10 flex items-center gap-3">
                <Select value={sort} onValueChange={(value) => handleSort(value as SortOption)}>
                  <SelectTrigger aria-label={t('Sort by')} className={cn(toolClasses, 'h-auto w-auto gap-1.5 border-0 bg-transparent text-base shadow-none')}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent align="end">
                    {(Object.keys(SORT_LABELS) as SortOption[]).map((option) => (
                      <SelectItem key={option} value={option}>{t(SORT_LABELS[option])}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <button type="button" onClick={startSelecting} className={toolClasses}>{t('Select')}</button>
                <button
                  type="button"
                  onClick={() => void loadAll().then(handleSave)}
                  disabled={saving !== null}
                  className={cn(toolClasses, 'flex items-center gap-2 disabled:opacity-50')}
                >
                  <Download className="h-[18px] w-[18px]" aria-hidden="true" />
                  {t('Download all')}
                </button>
              </div>
            )}

            {isFeed ? (
              <PhotoFeed
                photos={photos}
                totalPhotos={photosInAlbum}
                selectedPhotoId={selectedPhotoId}
                likedIds={likedIds}
                canEdit={canEdit}
                canDelete={canDelete}
                pins={pins}
                onToggleLike={handleToggleLike}
                onDownload={(photo) => void handleSave([photo])}
                onEdit={handleEdit}
                onDelete={(photoId) => askToDelete([photoId])}
                onHold={handleHold}
                onView={(photoId) => {
                  viewedPhotoIdRef.current = photoId;
                }}
              />
            ) : (
              <PhotoGrid
                photos={photos}
                totalPhotos={photosInAlbum}
                uploads={uploads}
                isPhone={isPhone}
                sort={sort}
                hasMore={hasMore}
                comingCount={comingCount}
                isSelecting={isSelecting}
                selectedIds={selectedIds}
                likedIds={likedIds}
                pinnedIds={pins?.ids}
                onOpen={handleOpenPhoto}
                onHold={handleHold}
                onToggleSelected={handleToggleSelected}
                onSelectGroup={handleSelectGroup}
                onStartSelecting={startSelecting}
                onDownload={(photo) => void handleSave([photo])}
              />
            )}

            <div ref={endRef} />
            {hasFailedToLoadMore && (
              <div className="flex flex-col items-center gap-3 px-4 py-8 text-center text-slate-600 dark:text-slate-300">
                <p role="alert">{t("More photos couldn't be loaded. Check your connection.")}</p>
                <Button variant="secondary-cta" onClick={() => void fetchNextPageForActiveSession()}>
                  {t('Try again')}
                </Button>
                <ReportLink area="albums" kind="load" className="text-sm" />
              </div>
            )}
            {isLoadingMore && comingCount === 0 && (
              <p className="flex items-center justify-center gap-3 py-8 text-slate-600 dark:text-slate-300">
                <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                {t('Loading more photos...')}
              </p>
            )}
          </div>
        )}
      </section>

      {isSelecting ? (
        <SelectionBar
          count={selectedPhotos.length}
          canDelete={canEdit && selectedPhotos.every(canDelete)}
          isSaving={saving !== null}
          onCancel={stopSelecting}
          onSelectAll={() => void handleSelectAll()}
          onSave={() => void handleSave(selectedPhotos)}
          onDelete={() => askToDelete(selectedPhotos.map(({ id }) => id))}
        />
      ) : (
        <BottomActions onAdd={handleAdd} onShare={handleOpenShare} isFeed={isFeed} />
      )}

      {isSaveShown && (
        <SaveMessage
          saving={saving}
          ready={readyPhotos}
          savedCount={savedCount}
          isPhone={isPhone}
          onCancel={() => saveControllerRef.current?.abort()}
          onHide={hideSaved}
        />
      )}

      {waitingFiles.length > 0 && (
        <div role="status" className="fixed inset-x-0 bottom-[calc(6rem+var(--tabs-height))] z-50 flex justify-center px-4">
          <p className="flex items-center gap-3 rounded-full bg-slate-950 px-4 py-3 text-sm font-semibold text-white shadow-[0_6px_20px_rgb(0_0_0/0.35)] dark:bg-white dark:text-slate-950">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            {t('Adding your photos...')}
          </p>
        </div>
      )}

      <AlbumMessage
        albumId={session.id}
        onShare={handleOpenShare}
        newPhotos={activePhotoId ? [] : pendingPhotos.length > 0 ? pendingPhotos : justAdded}
        onShowNew={pendingPhotos.length > 0 ? handleShowPending : undefined}
        isRaised={isSaveShown}
      />

      <input ref={pickerRef} type="file" accept={getAlbumAccept()} multiple onChange={handlePick} className="hidden" />
      <UploadPhotosModal
        files={pickedFiles}
        albumName={albumName}
        usedBytes={allSessionsSize + sumBy(uploads.filter(isActive), 'size')}
        limitGB={limitGB}
        onChange={setPickedFiles}
        onAddMore={() => pickerRef.current?.click()}
        onAdd={handleAddPicked}
      />

      {isDragging && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-6 text-white duration-150 animate-in fade-in">
          <p className="flex max-w-xl flex-col items-center gap-4 text-center text-3xl font-extrabold [font-stretch:115%]">
            <ImagePlus className="h-12 w-12 text-sky-300" strokeWidth={1.75} aria-hidden="true" />
            {t('Drop them to add to {name}', { name: albumName })}
          </p>
        </div>
      )}

      {activePhotoId && !isPhone && (
        <PhotoViewModal
          photos={photos}
          totalPhotos={photosInAlbum}
          activePhotoId={activePhotoId}
          likedIds={likedIds}
          canEdit={canEdit}
          canDelete={canDelete}
          pins={pins}
          onChange={setActivePhotoId}
          flight={flightRef.current}
          onClose={closePhoto}
          onToggleLike={handleToggleLike}
          onDownload={(photo) => void handleSave([photo])}
          onEdit={handleEdit}
          onDelete={(photoId) => askToDelete([photoId])}
          onNearEnd={() => void fetchNextPageForActiveSession()}
        />
      )}

      {held && heldPhoto && (
        <HoldMenu
          element={held.element}
          onClose={() => setHeld(null)}
          items={[
            {
              label: likedIds.has(heldPhoto.id) ? t('Remove like') : t('Like'),
              Icon: Heart,
              iconClassName: likedIds.has(heldPhoto.id) ? 'fill-red-500 text-red-500 dark:fill-red-400 dark:text-red-400' : undefined,
              onSelect: () => void handleToggleLike(heldPhoto.id),
            },
            {
              label: isPhone ? t('Save to phone') : t('Download'),
              Icon: Download,
              onSelect: () => void handleSave([heldPhoto]),
            },
            { label: t('Select'), Icon: CircleCheck, onSelect: () => selectPhoto(heldPhoto.id) },
            ...(pins
              ? [
                  {
                    label: pins.ids.has(heldPhoto.id) ? t('Unpin from cover') : t('Pin to cover'),
                    Icon: pins.ids.has(heldPhoto.id) ? PinOff : Pin,
                    onSelect: () => pins.onToggle(heldPhoto),
                  },
                ]
              : []),
            ...(canEdit ? [{ label: t('Edit'), Icon: Pencil, onSelect: () => handleEdit(heldPhoto) }] : []),
            ...(canDelete(heldPhoto)
              ? [{ label: t('Delete'), Icon: Trash2, isDanger: true, onSelect: () => askToDelete([heldPhoto.id]) }]
              : []),
          ]}
        />
      )}

      <SharePageModal
        isOpen={showShareModal}
        onClose={() => setShowShareModal(false)}
        sessionId={isCreating ? '' : session.id}
        // Its other keys aren't here yet, and a link without one only lets people look
        roleId={isLoading && !session.editor_key ? 'VIEWER' : roleId}
        sessionName={session.name}
        expireAt={session.expires_at}
      />

      <AlertDialog open={idsToDelete.length > 0} onOpenChange={(isOpen) => !isOpen && setIdsToDelete([])}>
        <AlertDialogContent className="w-[calc(100%-2rem)] max-w-sm rounded-lg">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {deleteCountRef.current === 1 ? t('Delete this photo?') : t('Delete {count} photos?', { count: deleteCountRef.current })}
            </AlertDialogTitle>
            <AlertDialogDescription>{t("Everyone in the album will lose access, and this can't be undone.")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('Cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleDelete()} className="bg-red-600 text-white hover:bg-red-700">
              {t('Delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default PhotoSession;
