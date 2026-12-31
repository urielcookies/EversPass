import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type SyntheticEvent } from 'react';
import { Download, ExternalLink, Heart, MoreHorizontal, Pencil, Pin, PinOff, Trash2 } from 'lucide-react';
import { formatDistanceToNowStrict, parseISO } from 'date-fns';
import { es } from 'date-fns/locale/es';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { PhotoRecord } from '@/services/fetchPhotosForSession';
import type { Lang } from '@/i18n';
import { usePageText, type Translate } from '@/i18n/usePageText';
import { cn } from '@/lib/utils';
import { isRaw } from '@/lib/rawPhotos';
import { useLongPress } from '@/components/Editor/useLongPress';
import { getPhotoName, getShape, rememberShape } from './PhotoGrid';
import type { Pins } from './usePins';
import RawTag from './RawTag';

interface PhotoFeedProps {
  photos: PhotoRecord[];
  totalPhotos: number;
  /** The photo to open on. */
  selectedPhotoId: string | null;
  likedIds: Set<string>;
  canEdit: boolean;
  canDelete: (photo: PhotoRecord) => boolean;
  pins?: Pins;
  onToggleLike: (photoId: string) => void;
  onDownload: (photo: PhotoRecord) => void;
  onEdit: (photo: PhotoRecord) => void;
  onDelete: (photoId: string) => void;
  /** Told which picture a finger was held on. */
  onHold: (photoId: string, element: Element) => void;
  /** Told which photo is in the middle of the screen. */
  onView: (photoId: string) => void;
}

/** The height of the album's name and the tabs, which stay on top. */
export const TOP_BARS_HEIGHT = 104;
const DOUBLE_TAP_MS = 300;
const MAX_ZOOM = 4;

export const getAge = (created: string, lang: Lang, t: Translate): string => {
  const date = parseISO(created);
  if (Date.now() - date.getTime() < 60_000) {
    return t('Just now');
  }
  return formatDistanceToNowStrict(date, { addSuffix: true, locale: lang === 'es' ? es : undefined });
};

interface PhotoMenuProps {
  photo: PhotoRecord;
  /** Read aloud, so it's clear which photo the options are for. */
  label: string;
  canEdit: boolean;
  canDelete: boolean;
  pins?: Pins;
  onEdit: (photo: PhotoRecord) => void;
  onDelete: (photoId: string) => void;
  className?: string;
}

export const PhotoMenu = ({ photo, label, canEdit, canDelete, pins, onEdit, onDelete, className }: PhotoMenuProps) => {
  const { t } = usePageText();
  const isPinned = pins?.ids.has(photo.id);
  return (
    // A menu that blocks the page's clicks can leave them blocked when a dialog closes with it.
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={label} className={className}>
          <MoreHorizontal className="h-6 w-6" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-w-[min(20rem,90vw)]">
        <DropdownMenuLabel className="truncate font-medium text-slate-500 dark:text-slate-400">
          {photo.originalFilename || t('Unnamed Photo')}
        </DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => window.open(photo.image_url, '_blank', 'noopener')} className="py-2.5 text-base">
          <ExternalLink className="mr-2 h-4 w-4" />
          {t('Open original')}
        </DropdownMenuItem>
        {canEdit && (
          <DropdownMenuItem onSelect={() => onEdit(photo)} className="py-2.5 text-base">
            <Pencil className="mr-2 h-4 w-4" />
            {t('Edit')}
          </DropdownMenuItem>
        )}
        {pins && (
          <DropdownMenuItem onSelect={() => pins.onToggle(photo)} className="py-2.5 text-base">
            {isPinned ? <PinOff className="mr-2 h-4 w-4" /> : <Pin className="mr-2 h-4 w-4" />}
            {isPinned ? t('Unpin from cover') : t('Pin to cover')}
          </DropdownMenuItem>
        )}
        {canDelete && (
          <DropdownMenuItem
            onSelect={() => onDelete(photo.id)}
            className="py-2.5 text-base text-red-600 focus:bg-red-50 focus:text-red-700 dark:text-red-300 dark:focus:bg-red-900/40 dark:focus:text-red-200"
          >
            <Trash2 className="mr-2 h-4 w-4" />
            {t('Delete')}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

/** Zooms a photo in place with two fingers. It goes back when they let go. */
const usePinchZoom = () => {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element) {
      return;
    }
    let start: { distance: number; x: number; y: number } | null = null;
    const read = ({ touches: [first, second] }: TouchEvent) => ({
      distance: Math.hypot(second.clientX - first.clientX, second.clientY - first.clientY),
      x: (first.clientX + second.clientX) / 2,
      y: (first.clientY + second.clientY) / 2,
    });
    const handleStart = (event: TouchEvent) => {
      if (event.touches.length !== 2) {
        return;
      }
      event.preventDefault();
      start = read(event);
      const box = element.getBoundingClientRect();
      element.style.transition = 'none';
      element.style.transformOrigin = `${start.x - box.left}px ${start.y - box.top}px`;
      element.style.zIndex = '45';
    };
    const handleMove = (event: TouchEvent) => {
      if (!start || event.touches.length !== 2) {
        return;
      }
      event.preventDefault();
      const now = read(event);
      const zoom = Math.min(Math.max(now.distance / start.distance, 1), MAX_ZOOM);
      element.style.transform = `translate(${now.x - start.x}px, ${now.y - start.y}px) scale(${zoom})`;
    };
    const handleEnd = (event: TouchEvent) => {
      if (!start || event.touches.length >= 2) {
        return;
      }
      start = null;
      element.style.transition = 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)';
      element.style.transform = '';
      element.style.zIndex = '';
    };
    // Scrolling can only be stopped by a listener that isn't passive, which React's are
    element.addEventListener('touchstart', handleStart, { passive: false });
    element.addEventListener('touchmove', handleMove, { passive: false });
    element.addEventListener('touchend', handleEnd);
    element.addEventListener('touchcancel', handleEnd);
    return () => {
      element.removeEventListener('touchstart', handleStart);
      element.removeEventListener('touchmove', handleMove);
      element.removeEventListener('touchend', handleEnd);
      element.removeEventListener('touchcancel', handleEnd);
    };
  }, []);

  return ref;
};

/** A finger that only taps can move the page a little. */
const MIN_SCROLL = 24;

const getPageTop = (element: Element): number => element.getBoundingClientRect().top + window.scrollY;

/**
 * Opens on the chosen photo, then keeps what is on screen still while photos above it load, arrive or are deleted.
 * Browsers do part of this by themselves, but not all of them, and not reliably right after a jump.
 */
const useSteadyScroll = (selectedPhotoId: string | null, onView: (photoId: string) => void) => {
  const feedRef = useRef<HTMLDivElement>(null);
  const anchorRef = useRef<{ element: Element; top: number } | null>(null);
  const openedRef = useRef<{ element: Element; photoId: string; screenTop: number } | null>(null);
  const hasScrolledRef = useRef(false);
  const onViewRef = useRef(onView);
  onViewRef.current = onView;

  useLayoutEffect(() => {
    openedRef.current = null;
    hasScrolledRef.current = false;
    const element = selectedPhotoId && feedRef.current?.querySelector(`[data-photo-id="${selectedPhotoId}"]`);
    if (element) {
      const top = getPageTop(element);
      window.scrollTo({ top: top - TOP_BARS_HEIGHT, behavior: 'instant' });
      anchorRef.current = { element, top };
      openedRef.current = { element, photoId: selectedPhotoId, screenTop: element.getBoundingClientRect().top };
      onViewRef.current(selectedPhotoId);
    }
  }, [selectedPhotoId]);

  useEffect(() => {
    const feed = feedRef.current;
    if (!feed) {
      return;
    }
    /** The last photos can't get to the top, so the one in the middle is only the viewed one after someone scrolls. */
    const findOpened = (): string | null => {
      const opened = openedRef.current;
      if (!opened?.element.isConnected) {
        return null;
      }
      const { top } = opened.element.getBoundingClientRect();
      if (!hasScrolledRef.current) {
        opened.screenTop = top;
      }
      return Math.abs(top - opened.screenTop) < MIN_SCROLL ? opened.photoId : null;
    };
    const settle = () => {
      const anchor = anchorRef.current;
      // At the very top, new photos can push the others down
      if (anchor?.element.isConnected && feed.getBoundingClientRect().top < TOP_BARS_HEIGHT) {
        const moved = getPageTop(anchor.element) - anchor.top;
        if (Math.abs(moved) >= 1) {
          window.scrollBy({ top: moved, behavior: 'instant' });
        }
      }
      const items = Array.from(feed.children);
      const first = items.find((item) => item.getBoundingClientRect().bottom > TOP_BARS_HEIGHT);
      anchorRef.current = first ? { element: first, top: getPageTop(first) } : null;
      const middle = (TOP_BARS_HEIGHT + window.innerHeight) / 2;
      const viewed = items.find((item) => item.getBoundingClientRect().bottom > middle);
      const photoId = findOpened() ?? (viewed instanceof HTMLElement ? viewed.dataset.photoId : null);
      if (photoId) {
        onViewRef.current(photoId);
      }
    };
    const observer = new ResizeObserver(settle);
    observer.observe(feed);
    window.addEventListener('scroll', settle, { passive: true });
    const noteScroll = () => {
      hasScrolledRef.current = true;
    };
    const scrollEvents = ['touchmove', 'wheel', 'keydown'];
    scrollEvents.forEach((name) => window.addEventListener(name, noteScroll, { passive: true }));
    return () => {
      observer.disconnect();
      scrollEvents.forEach((name) => window.removeEventListener(name, noteScroll));
      window.removeEventListener('scroll', settle);
    };
  }, []);

  return feedRef;
};

interface FeedPhotoProps {
  photo: PhotoRecord;
  name: string;
  isOpenedOn: boolean;
  isLiked: boolean;
  holdProps: ReturnType<ReturnType<typeof useLongPress>>;
  onToggleLike: (photoId: string) => void;
}

const FeedPhoto = ({ photo, name, isOpenedOn, isLiked, holdProps, onToggleLike }: FeedPhotoProps) => {
  const zoomRef = usePinchZoom();
  const lastTapRef = useRef(0);
  const [heartKey, setHeartKey] = useState(0);
  const [source, setSource] = useState(photo.thumbnail_800_url);
  const [shape, setShape] = useState(() => getShape(photo));

  const handleLoad = ({ currentTarget: image }: SyntheticEvent<HTMLImageElement>) => {
    if (!shape) {
      rememberShape(photo.id, image);
      setShape(getShape(photo));
    }
    const isSharpEnough = image.naturalWidth >= image.clientWidth * window.devicePixelRatio;
    if (isSharpEnough || source === photo.thumbnail_1200_url) {
      return;
    }
    // Swapped only when it's ready to show, so the photo never goes blank
    const sharper = new Image();
    sharper.src = photo.thumbnail_1200_url;
    sharper.decode().then(
      () => setSource(photo.thumbnail_1200_url),
      () => undefined,
    );
  };

  const handleClick = (event: MouseEvent) => {
    const isDoubleTap = event.timeStamp - lastTapRef.current < DOUBLE_TAP_MS;
    lastTapRef.current = isDoubleTap ? 0 : event.timeStamp;
    if (!isDoubleTap) {
      return;
    }
    setHeartKey((key) => key + 1);
    if (!isLiked) {
      onToggleLike(photo.id);
    }
  };

  return (
    <div ref={zoomRef} {...holdProps} onClick={handleClick} className="relative touch-pan-y select-none [-webkit-touch-callout:none]">
      <img
        src={source}
        alt={name}
        onLoad={handleLoad}
        loading={isOpenedOn ? 'eager' : 'lazy'}
        decoding={isOpenedOn ? 'sync' : 'async'}
        fetchPriority={isOpenedOn ? 'high' : 'auto'}
        style={{ aspectRatio: shape ?? 1 }}
        className="block w-full rounded-t-lg bg-slate-200 object-cover dark:bg-slate-700"
      />
      {isRaw(photo) && <RawTag />}
      {heartKey > 0 && (
        <span key={heartKey} aria-hidden="true" className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <Heart className="heart-pop h-28 w-28 fill-red-400 text-red-400 drop-shadow-[0_6px_16px_rgb(0_0_0/0.35)]" />
        </span>
      )}
    </div>
  );
};

/** One photo after another for phones, each on its own card so its buttons can't be mistaken for the next one's. */
const PhotoFeed = ({ photos, totalPhotos, selectedPhotoId, likedIds, canEdit, canDelete, pins, onToggleLike, onDownload, onEdit, onDelete, onHold, onView }: PhotoFeedProps) => {
  const { lang, t } = usePageText();
  const feedRef = useSteadyScroll(selectedPhotoId, onView);
  const holdPhoto = useLongPress(onHold);

  const iconClasses = 'flex h-11 w-11 items-center justify-center rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500';

  return (
    <div id="photo-grid" ref={feedRef} className="text-slate-900 [overflow-anchor:none] dark:text-white">
      {photos.map((photo, index) => {
        const position = index + 1;
        const isLiked = likedIds.has(photo.id);
        const name = getPhotoName(photo, position, totalPhotos, t);
        return (
          <article key={photo.id} aria-label={name} data-photo-id={photo.id} className="px-2.5 pt-5 first:pt-3">
            <div className="rounded-lg bg-slate-100 ring-1 ring-slate-300 dark:bg-slate-800 dark:ring-slate-700">
              {photo.media_type === 'video' ? (
                <video
                  src={photo.image_url}
                  poster={photo.video_thumbnail_url ?? undefined}
                  controls
                  aria-label={name}
                  playsInline
                  preload={photo.video_thumbnail_url ? 'none' : 'metadata'}
                  style={{ aspectRatio: getShape(photo) }}
                  className="block max-h-[85svh] w-full rounded-t-lg bg-slate-950"
                />
              ) : (
                <FeedPhoto
                  photo={photo}
                  name={name}
                  isOpenedOn={photo.id === selectedPhotoId}
                  isLiked={isLiked}
                  holdProps={holdPhoto(photo.id)}
                  onToggleLike={onToggleLike}
                />
              )}

              <div className="flex h-14 items-center px-1.5">
                <button
                  type="button"
                  onClick={() => onToggleLike(photo.id)}
                  aria-pressed={isLiked}
                  aria-label={t('Like photo {position}', { position })}
                  className={cn(iconClasses, 'w-auto min-w-11 gap-2 px-2 font-bold')}
                >
                  <Heart
                    className={cn('h-[27px] w-[27px]', isLiked && 'fill-red-500 text-red-500 dark:fill-red-400 dark:text-red-400')}
                  />
                  {photo.likes > 0 && photo.likes}
                </button>
                <span className="ml-1 truncate text-sm text-slate-600 dark:text-slate-300">{getAge(photo.created, lang, t)}</span>
                <button type="button" onClick={() => onDownload(photo)} aria-label={t('Download photo {position}', { position })} className={cn(iconClasses, 'ml-auto')}>
                  <Download className="h-6 w-6" />
                </button>
                <PhotoMenu photo={photo} label={t('Options for photo {position}', { position })} canEdit={canEdit} canDelete={canDelete(photo)} pins={pins} onEdit={onEdit} onDelete={onDelete} className={iconClasses} />
              </div>
            </div>
          </article>
        );
      })}
    </div>
  );
};

export default PhotoFeed;
