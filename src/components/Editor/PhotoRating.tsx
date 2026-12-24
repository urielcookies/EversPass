import { Heart, Star } from 'lucide-react';
import { usePageText } from '@/i18n/usePageText';
import { MAX_RATING } from '@/lib/editor/library';
import type { PhotoDetails } from '@/lib/editor/storage';
import { cn } from '@/lib/utils';

interface PhotoRatingProps {
  photo: PhotoDetails;
  isDisabled: boolean;
  onChange: (details: PhotoDetails) => void;
}

const STARS = Array.from({ length: MAX_RATING }, (_, index) => index + 1);

const buttonClass =
  'flex h-9 items-center justify-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 disabled:opacity-40';

/** The heart and stars of one photo. Pressing its current stars again takes them away. */
const PhotoRating = ({ photo, isDisabled, onChange }: PhotoRatingProps) => {
  const { t } = usePageText('editor');
  const { isFavorite = false, rating = 0 } = photo;
  return (
    <div className="flex shrink-0 items-center">
      <button
        type="button"
        disabled={isDisabled}
        aria-pressed={isFavorite}
        aria-label={t('Favorite')}
        title={t('Favorite (F)')}
        onClick={() => onChange({ isFavorite: !isFavorite })}
        className={cn(
          buttonClass,
          'mr-1 w-9',
          isFavorite
            ? 'text-red-600 dark:text-red-400'
            : 'text-slate-500 hover:text-slate-950 dark:text-slate-400 dark:hover:text-white',
        )}
      >
        <Heart className={cn('h-[18px] w-[18px]', isFavorite && 'fill-current')} strokeWidth={1.75} />
      </button>
      <div role="group" aria-label={t('Stars')} className="flex">
        {STARS.map((star) => (
          <button
            key={star}
            type="button"
            disabled={isDisabled}
            aria-pressed={star === rating}
            aria-label={t(star === 1 ? '1 star' : '{count} stars', { count: star })}
            title={t('Rate with keys 1 to 5')}
            onClick={() => onChange({ rating: star === rating ? 0 : star })}
            className={cn(
              buttonClass,
              'w-7',
              star <= rating
                ? 'text-amber-500 dark:text-amber-300'
                : 'text-slate-400 hover:text-slate-950 dark:text-slate-500 dark:hover:text-white',
            )}
          >
            <Star className={cn('h-[18px] w-[18px]', star <= rating && 'fill-current')} strokeWidth={1.75} />
          </button>
        ))}
      </div>
    </div>
  );
};

/** Shows a photo's heart and stars on top of its picture. */
export const RatingBadge = ({ photo, className }: { photo: PhotoDetails; className?: string }) => {
  const { t } = usePageText('editor');
  const { isFavorite, rating } = photo;
  if (!isFavorite && !rating) {
    return null;
  }
  return (
    <span
      className={cn(
        'pointer-events-none flex items-center gap-1 rounded bg-black/65 px-1.5 text-xs font-medium leading-5 text-white',
        className,
      )}
    >
      {isFavorite && <Heart role="img" aria-label={t('Favorite')} className="h-3 w-3 fill-red-400 text-red-400" />}
      {!!rating && (
        <span role="img" aria-label={t(rating === 1 ? '1 star' : '{count} stars', { count: rating })} className="flex items-center gap-0.5">
          {rating}
          <Star aria-hidden className="h-3 w-3 fill-amber-300 text-amber-300" />
        </span>
      )}
    </span>
  );
};

export default PhotoRating;
