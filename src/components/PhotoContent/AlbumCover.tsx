import type { ReactNode, Ref } from 'react';
import { ChevronLeft } from 'lucide-react';
import { maxBy } from 'lodash-es';
import type { PhotoRecord } from '@/services/fetchPhotosForSession';
import { usePageText } from '@/i18n/usePageText';
import { cn } from '@/lib/utils';
import GhostCountdown from './GhostCountdown';

interface AlbumCoverProps {
  ref?: Ref<HTMLElement>;
  name: string;
  photos: PhotoRecord[];
  /** Missing until it is known. */
  totalPhotos?: number;
  /** The photos are still on their way, so there will be a cover. */
  isWaiting: boolean;
  expiresAt: string;
  onBack: () => void;
  backLabel: string;
  /** The phone's menu, in the corner. */
  menu: ReactNode;
  /** The computer's buttons, beside the title. */
  actions: ReactNode;
}

const getImage = ({ media_type, thumbnail_1200_url, video_thumbnail_url }: PhotoRecord): string | null | undefined =>
  media_type === 'video' ? video_thumbnail_url : thumbnail_1200_url;

/** The most liked photo, or the newest one when nothing has likes. */
const getCoverPhoto = (photos: PhotoRecord[]): PhotoRecord | undefined =>
  // Photos arrive newest first, and maxBy keeps the first of a tie.
  maxBy(photos.filter(getImage), 'likes');

const AlbumCover = ({ ref, name, photos, totalPhotos, isWaiting, expiresAt, onBack, backLabel, menu, actions }: AlbumCoverProps) => {
  const { t } = usePageText();
  const cover = getCoverPhoto(photos);
  const image = cover && getImage(cover);

  return (
    <header
      ref={ref}
      className={cn(
        'relative isolate z-20 flex flex-col justify-end overflow-hidden bg-slate-950 text-white',
        image || isWaiting ? 'min-h-[318px] md:min-h-[372px]' : 'min-h-[230px] bg-sky-900 md:min-h-[260px]',
      )}
    >
      {image && (
        <>
          <div
            // The smaller copy is already here when coming from the albums page
            style={{ backgroundImage: `url("${cover.media_type === 'video' ? image : cover.thumbnail_800_url}")` }}
            className="cover-photo absolute inset-0 -z-10 bg-cover bg-[position:50%_42%]"
          >
            <img
              key={image}
              src={image}
              alt=""
              className="h-full w-full object-cover object-[50%_42%] duration-500 animate-in fade-in"
            />
          </div>
          <div
            aria-hidden="true"
            className="absolute inset-0 -z-10 bg-[linear-gradient(rgb(19_22_19/0.5),transparent_26%,transparent_34%,rgb(19_22_19/0.72)_70%,rgb(19_22_19/0.95))] dark:bg-[linear-gradient(rgb(19_22_19/0.5),transparent_26%,transparent_34%,rgb(19_22_19/0.7)_70%,#131613)]"
          />
        </>
      )}

      <button
        type="button"
        onClick={onBack}
        aria-label={backLabel}
        // Stays while the cover scrolls away, until the bar with the album's name takes its place
        className="fixed left-2 top-1.5 z-10 flex h-11 w-11 items-center justify-center rounded-full bg-slate-950/90 text-white ring-1 ring-inset ring-white/25 focus:outline-none focus-visible:ring-2 focus-visible:ring-white md:left-4 md:top-20 lg:hidden"
      >
        <ChevronLeft className="h-7 w-7 -translate-x-px" />
      </button>
      <div className="absolute right-2 top-1.5 md:hidden">{menu}</div>

      <div className="mx-auto flex w-full max-w-7xl flex-wrap items-end justify-between gap-x-8 gap-y-5 px-3.5 pb-3 pt-20 sm:px-6 md:pb-6 lg:px-8">
        <div className="min-w-0 max-w-full flex-1 md:min-w-[45%]">
          <h1 className="display line-clamp-3 break-words pb-[0.08em] text-[clamp(2.1rem,11vw,2.8rem)] md:text-[clamp(3rem,6.6vw,5.5rem)]">
            {name}
          </h1>
          <p className="mt-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[0.95rem] font-semibold md:mt-4 md:text-lg">
            <GhostCountdown expiresAt={expiresAt} className="text-amber-300" />
            {totalPhotos !== undefined && (
              <span className="font-medium text-white/80">
                {totalPhotos === 1 ? t('1 photo') : t('{count} photos', { count: totalPhotos })}
              </span>
            )}
          </p>
        </div>
        <div className="hidden shrink-0 items-center gap-2.5 md:flex">{actions}</div>
      </div>
    </header>
  );
};

export default AlbumCover;
