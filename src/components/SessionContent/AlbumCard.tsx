import { useEffect, useRef, useState, type RefObject } from 'react';
import { FolderOpen, ImagePlus, MoreHorizontal, QrCode, Trash2, X } from 'lucide-react';
import { compact, differenceBy, maxBy, without } from 'lodash-es';
import { useLongPress } from '@/components/Editor/useLongPress';
import HoldMenu from '@/components/HoldMenu';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { usePageText } from '@/i18n/usePageText';
import '@/lib/albumTransition';
import { cn } from '@/lib/utils';
import fetchPhotosForSession, { type PhotoRecord } from '@/services/fetchPhotosForSession';
import { prepareShareLink } from '@/services/shortenUrl';
import { getKnownPhotos, getKnownPins, rememberPhotos, warmUpPhotos } from '@/stores/photoSessionStore';

interface AlbumCardProps {
  sessionId: string;
  name: string;
  href: string;
  /** Missing on some albums shared a long time ago. */
  expiresAt?: string;
  /** Unknown for shared albums until their photos load. */
  photoCount?: number;
  /** Changes whenever the album does, to load its cover again. */
  version?: string;
  canAddPhotos: boolean;
  removeLabel: string;
  isDisabled?: boolean;
  onRemove: () => void;
  /** What people can do in an album shared with them. */
  accessLabel?: string;
  isShareDisabled?: boolean;
  onShare: () => void;
}

interface Cover {
  images: string[];
  count: number;
}

// Large enough for a whole album, so its most liked photo is always found.
const PHOTOS_TO_CHECK = 500;
const COVER_IMAGES = 3;
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

const getImage = (photo: PhotoRecord): string | null | undefined =>
  photo.media_type === 'video' ? photo.video_thumbnail_url : photo.thumbnail_800_url;

/** Pinned photos go first, then the most liked photo, or the newest one. The others come from across the album, so they look different. */
const pickCoverImages = (photos: PhotoRecord[], pinned: PhotoRecord[] = []): string[] => {
  const usable = differenceBy(photos, pinned, 'id').filter(getImage);
  // Photos arrive newest first, and maxBy keeps the first of a tie.
  const main = maxBy(usable, 'likes');
  const others = without(usable, main);
  const middle = others.length > 2 ? others[Math.floor((others.length - 1) / 2)] : others[0];
  const last = others.length > 1 ? others[others.length - 1] : undefined;
  return compact([...pinned, main, middle, last].map((photo) => photo && getImage(photo))).slice(0, COVER_IMAGES);
};

/** The covers already seen, so coming back to the albums doesn't load them in front of people again. */
const knownCovers = new Map<string, Cover>();

const getKnownCover = (sessionId: string): Cover | null => {
  const photos = getKnownPhotos(sessionId);
  return photos ? { images: pickCoverImages(photos, getKnownPins(sessionId)), count: photos.length } : knownCovers.get(sessionId) ?? null;
};

/** True from the first time the card gets near the screen, so long lists don't load every album at once. */
const useIsNear = (cardRef: RefObject<HTMLElement | null>): boolean => {
  const [isNear, setIsNear] = useState(false);

  useEffect(() => {
    const card = cardRef.current;
    if (!card || isNear) {
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setIsNear(true);
        }
      },
      { rootMargin: '400px' },
    );
    observer.observe(card);
    return () => observer.disconnect();
  }, [cardRef, isNear]);

  return isNear;
};

const useCover = (sessionId: string, isEmpty: boolean, isNear: boolean, version?: string) => {
  const [cover, setCover] = useState(() => getKnownCover(sessionId));
  const [hasFailed, setHasFailed] = useState(false);

  useEffect(() => {
    if (isEmpty) {
      setCover({ images: [], count: 0 });
      return;
    }
    if (!isNear) {
      return;
    }
    let isCurrent = true;
    fetchPhotosForSession(sessionId, 1, PHOTOS_TO_CHECK).then(
      ({ items, totalItems, totalDeviceSessionsSize, storageLimit, pinned }) => {
        rememberPhotos(sessionId, { photos: items, totalItems, totalDeviceSessionsSize, storageLimit, pinned });
        if (isCurrent) {
          const loaded = { images: pickCoverImages(items, pinned), count: totalItems };
          knownCovers.set(sessionId, loaded);
          setCover(loaded);
          setHasFailed(false);
        }
      },
      () => {
        if (isCurrent) {
          setHasFailed(true);
        }
      },
    );
    return () => {
      isCurrent = false;
    };
  }, [sessionId, isEmpty, isNear, version]);

  return { cover, hasFailed };
};

const TimeLeft = ({ expiresAt }: { expiresAt: string }) => {
  const { t } = usePageText();
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), MINUTE_MS / 4);
    return () => clearInterval(interval);
  }, []);

  const remaining = new Date(expiresAt).getTime() - now;
  const getLabel = (): string => {
    if (remaining <= 0) {
      return t('Expired');
    }
    if (remaining < HOUR_MS) {
      return t('{count} min left', { count: Math.max(1, Math.floor(remaining / MINUTE_MS)) });
    }
    if (remaining >= 2 * DAY_MS) {
      return t('{count} days left', { count: Math.round(remaining / DAY_MS) });
    }
    return t('{count}h left', { count: Math.floor(remaining / HOUR_MS) });
  };

  return (
    <span
      className={cn(
        'pointer-events-none absolute left-2.5 top-2.5 rounded px-2 py-1 text-[13px] font-semibold leading-none',
        remaining < HOUR_MS ? 'bg-[#e3b04b] text-[#231a05]' : 'bg-[#131613]/85 text-[#f5f6f1]',
      )}
    >
      {getLabel()}
    </span>
  );
};

const AlbumCard = ({
  sessionId,
  name,
  href,
  expiresAt,
  photoCount,
  version,
  canAddPhotos,
  removeLabel,
  isDisabled = false,
  onRemove,
  accessLabel,
  isShareDisabled = false,
  onShare,
}: AlbumCardProps) => {
  const { t } = usePageText();
  const cardRef = useRef<HTMLLIElement>(null);
  const linkRef = useRef<HTMLAnchorElement>(null);
  const [heldPictures, setHeldPictures] = useState<Element | null>(null);
  // A moment before the tap is enough for the link to be there when the window opens
  const prepareShare = () => {
    if (expiresAt) {
      prepareShareLink({ sessionId, sessionName: name, expireAt: expiresAt });
    }
  };
  const holdAlbum = useLongPress(() => {
    prepareShare();
    setHeldPictures(cardRef.current?.querySelector('[data-album-pictures]') ?? null);
  });
  const isNear = useIsNear(cardRef);
  const { cover, hasFailed } = useCover(sessionId, photoCount === 0, isNear, version);
  const images = cover?.images ?? [];
  const count = photoCount ?? cover?.count;

  const getCountLabel = (): string => {
    if (count === undefined) {
      return hasFailed ? t("Photos couldn't be loaded") : t('Loading photos...');
    }
    if (count === 0) {
      return t('No photos yet');
    }
    return count === 1 ? t('1 photo') : t('{count} photos', { count });
  };

  return (
    <li ref={cardRef} data-slide={sessionId} onPointerEnter={() => warmUpPhotos(sessionId)} className="group relative min-w-0">
      <div
        data-album-pictures
        className={cn(
          'relative grid h-56 grid-rows-2 gap-[3px] overflow-hidden rounded-md bg-slate-100 outline outline-2 outline-offset-2 outline-transparent transition-[outline-color] group-focus-within:outline-sky-500 group-hover:outline-slate-400 dark:bg-slate-900 lg:h-72',
          images.length > 1 ? 'grid-cols-[2fr_1fr]' : 'grid-cols-1',
        )}
      >
        {images.map((image, index) => (
          <img
            key={image}
            src={image}
            alt=""
            draggable={false}
            className={cn(
              'h-full min-h-0 w-full object-cover',
              // The main photo is full height, and so is a second one with nothing below it.
              (index === 0 || images.length === 2) && 'row-span-2',
            )}
          />
        ))}
        {count === 0 && (
          <div className="row-span-2 flex flex-col items-center justify-center gap-2.5 text-sm text-slate-600 dark:text-slate-300">
            <ImagePlus aria-hidden className="h-6 w-6" />
            {canAddPhotos ? t('Add the first photos') : t('No photos yet')}
          </div>
        )}
      </div>
      {expiresAt && <TimeLeft expiresAt={expiresAt} />}
      {accessLabel && (
        <span className="pointer-events-none absolute right-2.5 top-2.5 rounded bg-[#131613]/85 px-2 py-1 text-[13px] font-semibold leading-none text-[#f5f6f1]">
          {accessLabel}
        </span>
      )}

      <div className="mt-3 flex items-center gap-1">
        <div className="mr-auto min-w-0 pr-2">
          <h3 className="truncate text-lg font-semibold leading-snug text-slate-950 dark:text-white" title={name}>
            {/* The link covers the whole card, below its buttons. */}
            <a
              ref={linkRef}
              href={href}
              draggable={false}
              {...(isDisabled ? undefined : holdAlbum(sessionId))}
              className="select-none outline-none [-webkit-touch-callout:none] after:absolute after:inset-0"
            >
              {name}
            </a>
          </h3>
          <p className="text-sm text-slate-600 dark:text-slate-400">{getCountLabel()}</p>
        </div>
        <Button
          variant="outline"
          className="relative z-10 h-10 shrink-0 border-slate-300 bg-transparent px-3 font-semibold shadow-none dark:border-slate-700"
          aria-label={t('Share {name}', { name })}
          disabled={isShareDisabled}
          onPointerEnter={prepareShare}
          onFocus={prepareShare}
          onClick={onShare}
        >
          <QrCode />
          {t('Share')}
        </Button>
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              disabled={isDisabled}
              aria-label={t('More options for {name}', { name })}
              className="relative z-10 h-10 w-10 shrink-0"
            >
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              onSelect={onRemove}
              className="cursor-pointer text-red-700 focus:text-red-700 dark:text-red-400 dark:focus:text-red-400"
            >
              {removeLabel}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {heldPictures && (
        <HoldMenu
          element={heldPictures}
          title={name}
          onClose={() => setHeldPictures(null)}
          items={[
            { label: t('Open'), Icon: FolderOpen, onSelect: () => linkRef.current?.click() },
            { label: t('Share'), Icon: QrCode, onSelect: onShare },
            { label: removeLabel, Icon: accessLabel ? X : Trash2, isDanger: true, onSelect: onRemove },
          ]}
        />
      )}
    </li>
  );
};

export default AlbumCard;
