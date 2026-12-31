import { useEffect, useRef, useState } from 'react';
import { minBy } from 'lodash-es';
import { Eye, ImagePlus, Maximize, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { usePageText } from '@/i18n/usePageText';
import { BACKEND_API } from '@/lib/constants';
import { cn } from '@/lib/utils';
import fetchPhotosForSession, { type PhotoRecord } from '@/services/fetchPhotosForSession';
import GhostCountdown from './GhostCountdown';

/** Never full access, since anyone in the room can scan the code. */
export type ScreenAccess = 'VIEWER' | 'EDITOR';

interface SharingScreenProps {
  sessionId: string;
  sessionName: string;
  expireAt: string;
  qrImage: string | null;
  access: ScreenAccess;
  /** Left out for people who can only let others look. */
  onAccessChange?: (access: ScreenAccess) => void;
  /** Left out when it is the whole page, with nothing to go back to. */
  onStop?: () => void;
}

interface Slide {
  photo: PhotoRecord;
  isNew: boolean;
}

const SLIDE_MS = 7000;
/** Shorter while newer photos are waiting for their turn. */
const BUSY_SLIDE_MS = 4000;
const LONGEST_VIDEO_MS = 30_000;
const FADE_MS = 1000;
const LOAD_LIMIT_MS = 15_000;
/** Without internet every picture fails at once, and they shouldn't all be asked for in a rush. */
const FAILED_PAUSE_MS = 2000;
const CONTROLS_MS = 3000;
/** Live updates can stop without a word on a screen that runs all night. */
const REFRESH_MS = 60_000;
const MOST_PER_PAGE = 500;

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const getPicture = (photo: PhotoRecord): string =>
  photo.media_type === 'video' ? photo.video_thumbnail_url ?? '' : photo.thumbnail_1200_url || photo.image_url;

const loadPicture = async (url: string): Promise<boolean> => {
  if (!url) {
    return false;
  }
  const image = new Image();
  image.src = url;
  return Promise.race([image.decode().then(() => true, () => false), wait(LOAD_LIMIT_MS).then(() => false)]);
};

const fetchEveryPhoto = async (sessionId: string): Promise<PhotoRecord[]> => {
  const photos: PhotoRecord[] = [];
  for (let page = 1; ; page += 1) {
    const { items, totalItems } = await fetchPhotosForSession(sessionId, page, MOST_PER_PAGE);
    photos.push(...items);
    if (items.length === 0 || photos.length >= totalItems) {
      return photos;
    }
  }
};

/** Goes through the album from its first photo, and lets the ones just added go ahead. */
const useSlides = (sessionId: string) => {
  const [slides, setSlides] = useState<Slide[]>([]);
  const [isEmpty, setIsEmpty] = useState(false);
  const endedVideoRef = useRef<string | null>(null);

  useEffect(() => {
    let isOver = false;
    let isFetching = false;
    let shouldFetchAgain = false;
    let photos: Map<string, PhotoRecord> | null = null;
    let newIds: string[] = [];
    const lastShown = new Map<string, number>();

    const refresh = async (): Promise<void> => {
      if (isFetching) {
        shouldFetchAgain = true;
        return;
      }
      isFetching = true;
      try {
        const fetched = await fetchEveryPhoto(sessionId);
        const known = photos;
        photos = new Map(fetched.reverse().map((photo) => [photo.id, photo]));
        if (known) {
          newIds.push(...[...photos.keys()].filter((id) => !known.has(id)));
        }
        if (!isOver) {
          setIsEmpty(photos.size === 0);
        }
      } catch {
        // Keeps showing what it has until the internet is back
      } finally {
        isFetching = false;
      }
      if (shouldFetchAgain && !isOver) {
        shouldFetchAgain = false;
        await refresh();
      }
    };

    const pickNext = (currentId?: string): Slide | null => {
      newIds = newIds.filter((id) => photos?.has(id));
      const newPhoto = photos?.get(newIds.shift() ?? '');
      if (newPhoto) {
        return { photo: newPhoto, isNew: true };
      }
      const others = [...(photos?.values() ?? [])].filter(({ id }) => id !== currentId);
      const photo = minBy(others, ({ id }) => lastShown.get(id) ?? 0);
      return photo ? { photo, isNew: false } : null;
    };

    const play = async (): Promise<void> => {
      let current = null as Slide | null;
      let shownAt = 0;
      const isGone = (): boolean => Boolean(current && !photos?.has(current.photo.id));
      const isDone = (): boolean => {
        const shownFor = Date.now() - shownAt;
        const isPlaying = current?.photo.media_type === 'video' && endedVideoRef.current !== current.photo.id;
        if (isPlaying) {
          return shownFor > LONGEST_VIDEO_MS;
        }
        return shownFor > (newIds.length > 0 ? BUSY_SLIDE_MS : SLIDE_MS);
      };
      while (!isOver) {
        if (isGone()) {
          current = null;
          setSlides([]);
        }
        const next: Slide | null = !current || isDone() ? pickNext(current?.photo.id) : null;
        if (next) {
          lastShown.set(next.photo.id, Date.now());
          const isLoaded = await loadPicture(getPicture(next.photo));
          // Deleted while it was loading
          if (isLoaded && !isOver && photos?.has(next.photo.id)) {
            const previous: Slide | null = isGone() ? null : current;
            current = next;
            shownAt = Date.now();
            endedVideoRef.current = null;
            setSlides(previous ? [previous, next] : [next]);
          } else if (!isLoaded) {
            await wait(FAILED_PAUSE_MS);
          }
        }
        await wait(250);
      }
    };

    void refresh();
    void play();
    const events = new EventSource(`${BACKEND_API}/photosession/${sessionId}/live`);
    events.addEventListener('connected', () => void refresh());
    events.onmessage = () => void refresh();
    const timer = setInterval(() => void refresh(), REFRESH_MS);
    return () => {
      isOver = true;
      events.close();
      clearInterval(timer);
    };
  }, [sessionId]);

  const handleVideoEnd = (photoId: string): void => {
    endedVideoRef.current = photoId;
  };

  return { slides, isEmpty, handleVideoEnd };
};

const useScreenOn = (): void => {
  useEffect(() => {
    let lock: WakeLockSentinel | null = null;
    let isOver = false;
    const keepOn = async (): Promise<void> => {
      if (document.visibilityState !== 'visible' || (lock && !lock.released)) {
        return;
      }
      try {
        lock = (await navigator.wakeLock?.request('screen')) ?? null;
        if (isOver) {
          await lock?.release();
        }
      } catch {
        // Laptops low on battery refuse, and the photos keep going without it
      }
    };
    void keepOn();
    document.addEventListener('visibilitychange', keepOn);
    return () => {
      isOver = true;
      document.removeEventListener('visibilitychange', keepOn);
      void lock?.release().catch(() => {});
    };
  }, []);
};

const useIsExpired = (expireAt: string): boolean => {
  const getIsExpired = () => new Date(expireAt).getTime() <= Date.now();
  const [isExpired, setIsExpired] = useState(getIsExpired);
  useEffect(() => {
    const timer = setInterval(() => setIsExpired(getIsExpired()), 1000);
    return () => clearInterval(timer);
  }, [expireAt]);
  return isExpired;
};

const SlideView = ({ slide: { photo, isNew }, onVideoEnd }: { slide: Slide; onVideoEnd: (photoId: string) => void }) => {
  const { t } = usePageText();
  const isVideo = photo.media_type === 'video';
  return (
    <div
      data-slide-photo={photo.id}
      className="absolute inset-0 overflow-hidden bg-slate-950 animate-in fade-in-0 motion-reduce:animate-none"
      style={{ animationDuration: `${FADE_MS}ms` }}
    >
      <img
        src={photo.thumbnail_420_url || getPicture(photo)}
        alt=""
        className="absolute inset-0 size-full scale-125 object-cover opacity-40 blur-3xl"
      />
      {isVideo ? (
        <video
          src={photo.image_url}
          poster={photo.video_thumbnail_url ?? undefined}
          autoPlay
          muted
          playsInline
          onEnded={() => onVideoEnd(photo.id)}
          onError={() => onVideoEnd(photo.id)}
          className="absolute inset-0 size-full object-contain"
        />
      ) : (
        <img src={getPicture(photo)} alt="" className="absolute inset-0 size-full object-contain" />
      )}
      {isNew && (
        <span className="absolute left-[3vmin] top-[3vmin] rounded bg-amber-400 px-[1.8vmin] py-[1vmin] text-[2.4vmin] font-bold leading-none text-slate-950">
          {t('Just added')}
        </span>
      )}
    </div>
  );
};

/** The album on a TV or a big screen: its photos one by one, and a code to join in. */
const SharingScreen = ({
  sessionId,
  sessionName,
  expireAt,
  qrImage,
  access,
  onAccessChange,
  onStop,
}: SharingScreenProps) => {
  const { t } = usePageText();
  const { slides, isEmpty, handleVideoEnd } = useSlides(sessionId);
  const isExpired = useIsExpired(expireAt);
  const [areControlsShown, setAreControlsShown] = useState(true);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const onStopRef = useRef(onStop);
  onStopRef.current = onStop;
  useScreenOn();

  const showControls = () => {
    setAreControlsShown(true);
    clearTimeout(hideTimerRef.current);
    hideTimerRef.current = setTimeout(() => setAreControlsShown(false), CONTROLS_MS);
  };

  useEffect(() => {
    showControls();
    return () => clearTimeout(hideTimerRef.current);
  }, []);

  useEffect(() => {
    // The Escape key only leaves the browser's full screen, and people expect it to end the show too
    const handleFullscreenChange = () => {
      if (!document.fullscreenElement) {
        onStopRef.current?.();
      }
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      if (document.fullscreenElement) {
        void document.exitFullscreen().catch(() => {});
      }
    };
  }, []);

  const canAdd = access === 'EDITOR';

  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && onStop?.()}>
      <DialogContent
        hideClose
        aria-describedby={undefined}
        onPointerMove={showControls}
        onPointerDown={showControls}
        onKeyDown={showControls}
        onOpenAutoFocus={(event) => event.preventDefault()}
        className={cn(
          'dark left-0 top-0 flex h-dvh max-w-none translate-x-0 translate-y-0 gap-0 border-0 bg-slate-950 p-0 text-white !animate-none sm:rounded-none portrait:flex-col',
          !areControlsShown && 'cursor-none',
        )}
      >
        <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
          {!isExpired &&
            slides.map((slide) => <SlideView key={slide.photo.id} slide={slide} onVideoEnd={handleVideoEnd} />)}
          {(isExpired || isEmpty) && (
            <div className="absolute inset-0 grid place-content-center gap-[2vmin] bg-sky-950 p-[8vmin]">
              <p className="max-w-[16ch] text-balance text-[9vmin] font-extrabold leading-[1.02] tracking-tight [font-stretch:118%]">
                {t(isExpired ? 'This album is gone' : 'The first photo shows up here')}
              </p>
              <p className="max-w-[34ch] text-[3.2vmin] leading-snug text-sky-100">
                {t(
                  isExpired
                    ? 'Its 24 hours ran out, so the photos were deleted.'
                    : canAdd
                      ? 'Scan the code and add yours.'
                      : 'New photos appear by themselves.',
                )}
              </p>
            </div>
          )}

          <div
            inert={!areControlsShown}
            className={cn(
              'absolute inset-x-0 bottom-0 flex flex-wrap items-center justify-center gap-3 bg-gradient-to-t from-black/80 to-transparent px-6 pb-6 pt-20 transition-opacity duration-300',
              !areControlsShown && 'opacity-0',
            )}
          >
            {onAccessChange && (
              <ToggleGroup
                type="single"
                value={access}
                onValueChange={(newAccess: ScreenAccess | '') => newAccess && onAccessChange(newAccess)}
                aria-label={t('What can they do?')}
                className="gap-1 rounded-lg bg-slate-900 p-1"
              >
                {([
                  { value: 'VIEWER', Icon: Eye, name: 'Look only' },
                  { value: 'EDITOR', Icon: ImagePlus, name: 'Add photos' },
                ] as const).map(({ value, Icon, name }) => (
                  <ToggleGroupItem
                    key={value}
                    value={value}
                    className="h-10 gap-2 rounded-md px-4 text-sm font-semibold text-slate-300 hover:bg-white/10 hover:text-white data-[state=on]:bg-sky-700 data-[state=on]:text-white"
                  >
                    <Icon aria-hidden className="size-4" />
                    {t(name)}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            )}
            <Button
              type="button"
              onClick={onStop ?? (() => void document.documentElement.requestFullscreen?.().catch(() => {}))}
              className="h-12 gap-2 bg-slate-50 px-5 text-sm font-semibold text-slate-950 shadow-none hover:bg-white"
            >
              {onStop ? <X /> : <Maximize />}
              {t(onStop ? 'Stop showing' : 'Full screen')}
            </Button>
          </div>
        </div>

        {!isExpired && (
          <aside className="flex shrink-0 flex-col justify-center gap-[3.5vmin] p-[3.5vmin] landscape:w-[max(25vw,42vmin)] portrait:flex-row portrait:items-center">
            <div className="relative aspect-square w-full shrink-0 rounded bg-slate-50 p-[2.4vmin] portrait:w-[38vmin]">
              {qrImage && (
                <img
                  src={qrImage}
                  alt={t('QR code to open this album')}
                  className="size-full animate-in fade-in-0 motion-reduce:animate-none"
                />
              )}
            </div>
            <div className="min-w-0">
              <DialogTitle className="line-clamp-3 break-words text-[4.6vmin] font-extrabold leading-[1.05] tracking-tight [font-stretch:115%]">
                {sessionName}
              </DialogTitle>
              <p className="mt-[1.4vmin] text-[3vmin] font-semibold leading-tight text-sky-200">
                {t(canAdd ? 'Scan to add your photos' : 'Scan to see the photos')}
              </p>
              <GhostCountdown expiresAt={expireAt} className="mt-[2.4vmin] text-[2.3vmin] font-semibold text-amber-300" />
            </div>
          </aside>
        )}
        {isExpired && <DialogTitle className="sr-only">{sessionName}</DialogTitle>}
      </DialogContent>
    </Dialog>
  );
};

export default SharingScreen;
