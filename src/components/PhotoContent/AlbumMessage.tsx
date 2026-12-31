import { useEffect, useId, useState, type ReactNode } from 'react';
import { atom } from 'nanostores';
import { useStore } from '@nanostores/react';
import { AlertTriangle, Trash2 } from 'lucide-react';
import ReportLink from '@/components/Report/ReportLink';
import { usePageText } from '@/i18n/usePageText';
import { cn } from '@/lib/utils';
import type { PhotoRecord } from '@/services/fetchPhotosForSession';
import type { ProblemKind } from '@/services/reportProblem';
import { $sentShare, $uploads, getLastBatch, isActive, retryUploads, stopUploads, type FailReason } from '@/stores/uploadsStore';

interface ShortMessage {
  title: string;
  detail?: string;
  icon: 'warning' | 'deleted' | 'ghost';
  /** Something failed, and people can report it as this. */
  problem?: ProblemKind;
}

const $message = atom<ShortMessage | null>(null);
const $deletedCount = atom(0);

const SHOWN_MS = 5000;
const PROBLEM_MS = 12_000;
const GHOST_PATH =
  'M15 4H49Q54 4 54 9V54.5c-1.6 -5 -5 -5 -6.6 0c-2 6.5 -6 6.5 -8 0c-1.6 -5 -5 -5 -6.6 0c-2 6.5 -6 6.5 -8 0c-1.6 -5 -5 -5 -6.6 0c-2 6.5 -6 6.5 -8 0V9Q10 4 15 4ZM17 11V38H47V11ZM26.5 20.3a3.7 3.7 0 1 0 .01 0ZM37.5 20.3a3.7 3.7 0 1 0 .01 0Z';

let hideTimer: ReturnType<typeof setTimeout> | undefined;

const hideMessage = (): void => {
  $message.set(null);
  $deletedCount.set(0);
};

/** Shows one short message at a time, so they never pile up. */
export const showMessage = (message: ShortMessage): void => {
  clearTimeout(hideTimer);
  $deletedCount.set(0);
  $message.set(message);
  hideTimer = setTimeout(hideMessage, SHOWN_MS);
};

/** Photos deleted close together are counted in the same message. */
export const showDeletedPhoto = (): void => {
  clearTimeout(hideTimer);
  $message.set(null);
  $deletedCount.set($deletedCount.get() + 1);
  hideTimer = setTimeout(hideMessage, SHOWN_MS);
};

/** The logo's ghost, filling up as photos get to the album. */
const GhostMeter = ({ share, hasProblem }: { share: number; hasProblem: boolean }) => {
  const clipId = useId();
  return (
    <svg viewBox="9 3 46 58" className="h-10 w-8 shrink-0" aria-hidden="true">
      <clipPath id={clipId}>
        <rect
          x="9"
          y="3"
          width="46"
          height="58"
          className="transition-transform duration-500 ease-out"
          style={{ transform: `translateY(${58 * (1 - share)}px)` }}
        />
      </clipPath>
      <path d={GHOST_PATH} fillRule="evenodd" className="fill-slate-700 dark:fill-slate-300" />
      <path
        d={GHOST_PATH}
        fillRule="evenodd"
        clipPath={`url(#${clipId})`}
        className={hasProblem ? 'fill-amber-400 dark:fill-amber-500' : 'fill-sky-300 dark:fill-sky-600'}
      />
    </svg>
  );
};

/** When each message about added photos goes away, so leaving the album and coming back doesn't show it again. */
const hideTimes = new Map<string, number>();

const PREVIEW_COUNT = 3;

const NewPhotoPreviews = ({ photos }: { photos: PhotoRecord[] }) => {
  const images = photos
    .map(({ media_type, thumbnail_420_url, video_thumbnail_url }) =>
      media_type === 'video' ? video_thumbnail_url : thumbnail_420_url,
    )
    .filter((image): image is string => Boolean(image))
    .slice(0, PREVIEW_COUNT);
  return (
    <span className="flex min-h-10 shrink-0 items-center">
      {images.map((image, index) => (
        <img
          key={image}
          src={image}
          alt=""
          style={{ zIndex: PREVIEW_COUNT - index }}
          className="relative -ml-[1.125rem] h-10 w-10 rounded border-2 border-slate-950 object-cover duration-300 animate-in fade-in zoom-in-75 first:ml-0 dark:border-white"
        />
      ))}
    </span>
  );
};

const FAIL_DETAILS: Record<FailReason, string> = {
  full: 'Your storage is full.',
  refused: 'Only photos and videos can be added.',
  gone: 'This album no longer takes photos.',
  broken: 'Something went wrong on our side.',
  unreadable: "Your device couldn't open it. Pick it again.",
};

interface MessageContent {
  icon: ReactNode;
  title: string;
  /** Said by screen readers instead of the title. */
  spokenTitle?: string;
  detail?: string;
  action?: { label: string; onClick: () => void };
  problem?: ProblemKind;
}

interface AlbumMessageProps {
  albumId?: string;
  onShare?: () => void;
  /** Photos others just added, newest first. */
  newPhotos?: PhotoRecord[];
  /** Given when the new photos aren't on screen yet. */
  onShowNew?: () => void;
  /** Makes room for something else at the bottom. */
  isRaised?: boolean;
}

/** The one place on the album's page where it says what is going on. */
const AlbumMessage = ({ albumId, onShare, newPhotos = [], onShowNew, isRaised }: AlbumMessageProps) => {
  const { t } = usePageText();
  const message = useStore($message);
  const deletedCount = useStore($deletedCount);
  const { items, isWaiting } = useStore($uploads);
  const sentShare = useStore($sentShare);
  const [, setHiddenCount] = useState(0);

  const uploads = albumId ? getLastBatch(items, albumId) : [];
  const active = uploads.filter(isActive);
  const done = uploads.filter(({ status }) => status === 'done');
  const failed = uploads.filter(({ status }) => status === 'failed');
  const isFinished = uploads.length > 0 && active.length === 0;
  const batchKey = `${uploads[0]?.batch}-${failed.length}`;

  useEffect(() => {
    if (!isFinished) {
      return;
    }
    const hideAt = hideTimes.get(batchKey) ?? Date.now() + (failed.length > 0 ? PROBLEM_MS : SHOWN_MS);
    hideTimes.set(batchKey, hideAt);
    const timer = setTimeout(() => setHiddenCount((count) => count + 1), Math.max(hideAt - Date.now(), 0));
    return () => clearTimeout(timer);
  }, [isFinished, batchKey, failed.length]);

  const countAdded = (count: number) => (count === 1 ? t('1 photo added') : t('{count} photos added', { count }));

  const countAdding = (count: number) => (count === 1 ? t('Adding 1 photo') : t('Adding {count} photos', { count }));

  const handleStop = () => {
    stopUploads(albumId ?? '');
    hideTimes.set(`${uploads[0]?.batch}-0`, 0);
    showMessage({
      icon: 'ghost',
      title: t('Stopped'),
      detail: t('{done} of {total} photos were added.', { done: done.length, total: uploads.length }),
    });
  };

  const getContent = (): MessageContent | null => {
    if (deletedCount > 0) {
      return {
        icon: <Trash2 className="mx-1 h-6 w-6 shrink-0" strokeWidth={1.75} aria-hidden="true" />,
        title: deletedCount === 1 ? t('1 photo deleted') : t('{count} photos deleted', { count: deletedCount }),
      };
    }
    if (message) {
      return {
        icon:
          message.icon === 'ghost' ? (
            <GhostMeter share={uploads.length > 0 ? done.length / uploads.length : 0} hasProblem={false} />
          ) : (
            <AlertTriangle className="mx-1 h-6 w-6 shrink-0 text-amber-300 dark:text-amber-600" strokeWidth={1.75} aria-hidden="true" />
          ),
        title: message.title,
        detail: message.detail,
        problem: message.problem,
      };
    }
    if (active.length > 0) {
      const finished = uploads.length - active.length;
      return {
        icon: <GhostMeter share={(finished + sentShare) / uploads.length} hasProblem={isWaiting} />,
        title: isWaiting
          ? t('Waiting for internet')
          : t('Adding {current} of {total}', { current: finished + 1, total: uploads.length }),
        // Otherwise a screen reader would talk again for every photo
        spokenTitle: isWaiting ? undefined : countAdding(uploads.length),
        detail: isWaiting ? t("It goes on by itself when you're back online.") : t('You can keep looking around.'),
        action: { label: t('Stop'), onClick: handleStop },
      };
    }
    if (!isFinished || (hideTimes.get(batchKey) ?? Infinity) <= Date.now()) {
      if (newPhotos.length === 0) {
        return null;
      }
      return {
        icon: <NewPhotoPreviews photos={newPhotos} />,
        title: newPhotos.length === 1 ? t('1 new photo') : t('{count} new photos', { count: newPhotos.length }),
        action: onShowNew && { label: t('See them'), onClick: onShowNew },
      };
    }
    if (failed.length > 0) {
      const canRetry = failed.filter(({ reason }) => reason === 'broken');
      const reason = canRetry.length > 0 ? 'broken' : failed[0].reason ?? 'broken';
      return {
        icon: <GhostMeter share={done.length / uploads.length} hasProblem />,
        title:
          failed.length === 1
            ? t("1 photo wasn't added")
            : t("{count} photos weren't added", { count: failed.length }),
        detail: t(FAIL_DETAILS[reason]),
        problem: reason === 'broken' || reason === 'unreadable' ? 'upload' : undefined,
        action:
          canRetry.length > 0
            ? { label: t('Try again'), onClick: () => retryUploads(canRetry.map(({ id }) => id)) }
            : undefined,
      };
    }
    const wereAllThere = done.every(({ wasThere }) => wasThere);
    return {
      icon: <GhostMeter share={1} hasProblem={false} />,
      title: wereAllThere ? t('Already in the album') : countAdded(done.length),
      detail: wereAllThere ? undefined : t('Show your friends.'),
      action: wereAllThere || !onShare ? undefined : { label: t('Share'), onClick: onShare },
    };
  };

  const content = getContent();

  return (
    <div
      role="status"
      className={cn(
        'pointer-events-none fixed inset-x-3.5 z-50 md:inset-x-auto md:bottom-7 md:right-7 md:w-[23.5rem]',
        isRaised ? 'bottom-[calc(9.5rem+var(--safe-bottom)+var(--tabs-height))] md:bottom-24' : 'bottom-[calc(5.25rem+var(--safe-bottom)+var(--tabs-height))]',
      )}
    >
      {content && (
        <div className="pointer-events-auto flex min-h-[3.75rem] items-center gap-3 rounded-lg bg-slate-950 py-2.5 pl-3 pr-1.5 text-white shadow-[0_10px_34px_rgb(0_0_0/0.4)] duration-300 ease-out animate-in fade-in slide-in-from-bottom-6 dark:bg-white dark:text-slate-950">
          {content.icon}
          <div className="min-w-0 flex-1 pr-2">
            {content.spokenTitle && <p className="sr-only">{content.spokenTitle}</p>}
            <p aria-hidden={content.spokenTitle ? true : undefined} className="font-bold leading-tight [font-variant-numeric:tabular-nums]">
              {content.title}
            </p>
            {content.detail && (
              <p className="mt-0.5 text-sm leading-snug text-slate-300 dark:text-slate-600">{content.detail}</p>
            )}
            {content.problem && <ReportLink area="albums" kind={content.problem} className="mt-0.5 min-h-8 text-sm text-slate-300 underline dark:text-slate-600" />}
          </div>
          {content.action && (
            <button
              type="button"
              onClick={content.action.onClick}
              className="min-h-11 shrink-0 rounded-md px-3 font-bold text-sky-300 hover:bg-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:text-sky-700 dark:hover:bg-slate-100"
            >
              {content.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  );
};

export default AlbumMessage;
