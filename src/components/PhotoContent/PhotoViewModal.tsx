import { useCallback, useEffect, useRef } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { ChevronLeft, ChevronRight, Download, Heart, Play, X } from 'lucide-react';
import { findIndex } from 'lodash-es';
import type { PhotoRecord } from '@/services/fetchPhotosForSession';
import { isSlowConnection } from '@/lib/connection';
import { fitInside, type Flight } from '@/lib/openMotion';
import { usePageText } from '@/i18n/usePageText';
import { getPhotoName } from './PhotoGrid';
import { cn } from '@/lib/utils';
import { isRaw } from '@/lib/rawPhotos';
import { PhotoMenu } from './PhotoFeed';
import type { Pins } from './usePins';

interface PhotoViewModalProps {
  photos: PhotoRecord[];
  totalPhotos: number;
  activePhotoId: string;
  likedIds: Set<string>;
  canEdit: boolean;
  canDelete: (photo: PhotoRecord) => boolean;
  pins?: Pins;
  onChange: (photoId: string) => void;
  /** Its picture from the grid, on its way here. */
  flight: Flight | null;
  /** Told which picture was open, unless there is nothing left to show. */
  onClose: (picture: Element | null) => void;
  onToggleLike: (photoId: string) => void;
  onDownload: (photo: PhotoRecord) => void;
  onEdit: (photo: PhotoRecord) => void;
  onDelete: (photoId: string) => void;
  onNearEnd: () => void;
}

const LOAD_MORE_BEFORE_END = 8;
export const VIEWER_COLOR = 'bg-[#0c0e0c]';
/** Then an empty place is better than a blurry picture that never gets sharp. */
const LONGEST_LOAD_MS = 3000;
/** In the order they're likely to be opened. */
const NEARBY_STEPS = [1, -1, 2];

/** The smaller copy is enough, because it shows behind the original. */
const waitForPicture = async (picture: Element, smallUrl: string): Promise<void> => {
  if (!(picture instanceof HTMLImageElement)) {
    return;
  }
  const small = new Image();
  small.src = smallUrl;
  const loads = [picture, small].map((image) => image.decode());
  await Promise.race([Promise.any(loads).catch(() => undefined), new Promise((resolve) => setTimeout(resolve, LONGEST_LOAD_MS))]);
};

/** One photo on the whole screen, for computers. */
const PhotoViewModal = ({
  photos,
  totalPhotos,
  activePhotoId,
  likedIds,
  canEdit,
  canDelete,
  pins,
  flight,
  onChange,
  onClose,
  onToggleLike,
  onDownload,
  onEdit,
  onDelete,
  onNearEnd,
}: PhotoViewModalProps) => {
  const { t } = usePageText();
  const activeThumbRef = useRef<HTMLButtonElement>(null);
  const pictureRef = useRef<Element | null>(null);
  const comingRef = useRef(flight);
  const foundIndex = findIndex(photos, { id: activePhotoId });
  const lastIndexRef = useRef(0);
  if (foundIndex >= 0) {
    lastIndexRef.current = foundIndex;
  }
  // When the open photo is deleted, the one after it takes its place
  const index = foundIndex >= 0 ? foundIndex : Math.min(lastIndexRef.current, photos.length - 1);
  const photo = photos[index];
  const photoId = photo?.id;

  useEffect(() => {
    if (!photoId) {
      onClose(null);
    } else if (photoId !== activePhotoId) {
      onChange(photoId);
    }
  }, [photoId, activePhotoId]);

  useEffect(() => {
    if (index >= photos.length - LOAD_MORE_BEFORE_END) {
      onNearEnd();
    }
    activeThumbRef.current?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [index, photos.length]);

  useEffect(() => {
    // Ready before they're opened, in the size that shows first
    // On a slow connection, they would only hold up the photo being looked at
    if (isSlowConnection) {
      return;
    }
    NEARBY_STEPS.forEach((step) => {
      const nearby = photos[index + step];
      const source = nearby && (nearby.media_type === 'video' ? nearby.video_thumbnail_url : nearby.thumbnail_1200_url);
      if (source) {
        const image = new Image();
        image.fetchPriority = 'low';
        image.src = source;
      }
    });
  }, [index, photos]);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
      const next = step && photos[index + step];
      // Arrow keys belong to a menu or a video while one is in use
      const isBusy = (event.target as Element).closest?.('[role="menu"], [role="alertdialog"], video');
      if (next && !isBusy) {
        event.preventDefault();
        onChange(next.id);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [photos, index, onChange]);

  const showPicture = useCallback((picture: HTMLImageElement | HTMLVideoElement | null) => {
    pictureRef.current = picture;
    const coming = comingRef.current;
    comingRef.current = null;
    if (!picture || !coming) {
      // Another photo, or closed before it arrived
      flight?.remove();
      return;
    }
    picture.style.opacity = '0';
    const arrival = coming.fly(fitInside(picture.getBoundingClientRect(), coming.ratio));
    void Promise.all([arrival, waitForPicture(picture, picture.dataset.small ?? '')]).then(() => {
      picture.style.opacity = '';
      coming.handOver();
    });
    // It only flies in once, when the first photo shows
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!photo) {
    return null;
  }

  const isLiked = likedIds.has(photo.id);
  const name = getPhotoName(photo, index + 1, totalPhotos, t);
  const iconClasses =
    'flex h-11 min-w-11 items-center justify-center rounded-md text-white hover:bg-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-white';
  const arrowClasses =
    'absolute top-1/2 z-10 flex h-14 w-12 -translate-y-1/2 items-center justify-center rounded-md bg-slate-900/80 text-white transition-colors hover:bg-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-white';

  return (
    <DialogPrimitive.Root open onOpenChange={(isOpen) => !isOpen && onClose(pictureRef.current)}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          // Only messages on top of the photo are outside of it
          onInteractOutside={(event) => event.preventDefault()}
          // Focus starts on the dialog, so the close button doesn't look selected.
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            (event.currentTarget as HTMLElement).focus();
          }}
          className={cn('fixed inset-0 z-50 flex flex-col text-white duration-200 animate-in fade-in focus:outline-none', VIEWER_COLOR)}
        >
          <DialogPrimitive.Title className="sr-only">{name}</DialogPrimitive.Title>
          <DialogPrimitive.Description className="sr-only">{t('Large view of the selected photo.')}</DialogPrimitive.Description>

          <div className="flex h-16 shrink-0 items-center gap-2 px-4">
            <DialogPrimitive.Close className={iconClasses}>
              <X className="h-6 w-6" />
              <span className="sr-only">{t('Close')}</span>
            </DialogPrimitive.Close>
            <p aria-live="polite" className="ml-2 tabular-nums text-white/60">{t('{position} of {count}', { position: index + 1, count: totalPhotos })}</p>
            <button
              type="button"
              onClick={() => onToggleLike(photo.id)}
              aria-pressed={isLiked}
              aria-label={t('Like')}
              className={cn(iconClasses, 'ml-auto gap-2 px-3 font-bold')}
            >
              <Heart className={cn('h-6 w-6', isLiked && 'fill-red-400 text-red-400')} />
              {photo.likes > 0 && photo.likes}
            </button>
            <button type="button" onClick={() => onDownload(photo)} aria-label={t('Download')} className={iconClasses}>
              <Download className="h-6 w-6" />
            </button>
            <PhotoMenu photo={photo} label={t('Options')} canEdit={canEdit} canDelete={canDelete(photo)} pins={pins} onEdit={onEdit} onDelete={onDelete} className={iconClasses} />
          </div>

          <div className="relative min-h-0 flex-1 px-20">
            {index > 0 && (
              <button type="button" onClick={() => onChange(photos[index - 1].id)} aria-label={t('Previous photo')} className={cn(arrowClasses, 'left-4')}>
                <ChevronLeft className="h-7 w-7" />
              </button>
            )}
            {photo.media_type === 'video' ? (
              <video
                key={photo.id}
                ref={showPicture}
                src={photo.image_url}
                poster={photo.video_thumbnail_url ?? undefined}
                controls
                aria-label={name}
                className="h-full w-full object-contain"
              />
            ) : (
              <img
                key={photo.id}
                ref={showPicture}
                data-small={photo.thumbnail_1200_url}
                src={isRaw(photo) ? photo.thumbnail_1200_url : photo.image_url}
                alt={name}
                // Only the smaller copies are kept for offline use
                onError={({ currentTarget }) => {
                  if (currentTarget.src !== photo.thumbnail_1200_url) {
                    currentTarget.src = photo.thumbnail_1200_url;
                  }
                }}
                // The smaller copy shows while the original loads
                style={{ backgroundImage: `url("${photo.thumbnail_1200_url}")` }}
                className="h-full w-full bg-contain bg-center bg-no-repeat object-contain"
              />
            )}
            {index < photos.length - 1 && (
              <button type="button" onClick={() => onChange(photos[index + 1].id)} aria-label={t('Next photo')} className={cn(arrowClasses, 'right-4')}>
                <ChevronRight className="h-7 w-7" />
              </button>
            )}
          </div>

          <div className="flex h-24 shrink-0 items-center gap-1.5 overflow-x-auto px-4 [scrollbar-width:none]">
            {photos.map((item, itemIndex) => {
              const isActive = item.id === photo.id;
              const image = item.media_type === 'video' ? item.video_thumbnail_url : item.thumbnail_420_url;
              return (
                <button
                  key={item.id}
                  ref={isActive ? activeThumbRef : undefined}
                  type="button"
                  onClick={() => onChange(item.id)}
                  aria-label={getPhotoName(item, itemIndex + 1, totalPhotos, t)}
                  aria-current={isActive || undefined}
                  className={cn(
                    'flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-[3px] bg-slate-800 transition-opacity first:ml-auto last:mr-auto focus:outline-none focus-visible:ring-2 focus-visible:ring-white',
                    isActive ? 'outline outline-2 outline-offset-2 outline-white' : 'opacity-50 hover:opacity-100',
                  )}
                >
                  {image ? <img src={image} alt="" loading="lazy" className="h-full w-full object-cover" /> : <Play className="h-5 w-5" />}
                </button>
              );
            })}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
};

export default PhotoViewModal;
