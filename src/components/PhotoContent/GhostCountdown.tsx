import { useEffect, useId, useState } from 'react';
import { clamp } from 'lodash-es';
import { differenceInMinutes, parseISO } from 'date-fns';
import { usePageText, type Translate } from '@/i18n/usePageText';
import { cn } from '@/lib/utils';

interface GhostCountdownProps {
  expiresAt: string;
  /** Only the number, for small spaces. */
  isShort?: boolean;
  className?: string;
}

const ALBUM_MINUTES = 24 * 60;
const DAY_MINUTES = 24 * 60;
const DAYS_FROM_MINUTES = 2 * DAY_MINUTES;
const GHOST_TOP = 4;
const GHOST_HEIGHT = 56;
const GHOST_PATH =
  'M15 4H49Q54 4 54 9V54C54 61.5 45 61.5 42.6 54.5C41 49.5 37.6 49.5 36 54.5C34 61 30 61 28 54.5C26.4 49.5 23 49.5 21.4 54.5C19 61.5 10 61.5 10 54V9Q10 4 15 4ZM17 11V38H47V11Z';

export const useMinutesLeft = (expiresAt: string): number => {
  const getMinutes = () => Math.max(differenceInMinutes(parseISO(expiresAt), new Date()), 0);
  const [minutes, setMinutes] = useState(getMinutes);
  useEffect(() => {
    setMinutes(getMinutes());
    const timer = setInterval(() => setMinutes(getMinutes()), 20_000);
    return () => clearInterval(timer);
  }, [expiresAt]);
  return minutes;
};

const getShortLabel = (minutes: number, t: Translate): string => {
  if (minutes < 60) {
    return `${minutes} min`;
  }
  return minutes >= DAYS_FROM_MINUTES ? t('{count} days', { count: Math.round(minutes / DAY_MINUTES) }) : `${Math.round(minutes / 60)} h`;
};

const getLabel = (minutes: number, t: Translate): string => {
  if (minutes < 1) {
    return t('Gone in less than a minute');
  }
  if (minutes < 60) {
    return minutes === 1 ? t('Gone in 1 minute') : t('Gone in {count} minutes', { count: minutes });
  }
  if (minutes >= DAYS_FROM_MINUTES) {
    return t('Gone in {count} days', { count: Math.round(minutes / DAY_MINUTES) });
  }
  const hours = Math.round(minutes / 60);
  return hours === 1 ? t('Gone in 1 hour') : t('Gone in {count} hours', { count: hours });
};

/** The ghost empties from the top as the album's last 24 hours run out. */
const GhostCountdown = ({ expiresAt, isShort = false, className }: GhostCountdownProps) => {
  const { t } = usePageText();
  const clipId = useId();
  const minutes = useMinutesLeft(expiresAt);
  const share = clamp(minutes / ALBUM_MINUTES, 0, 1);
  const label = getLabel(minutes, t);
  const ghost = (
    <>
      <path fillRule="evenodd" d={GHOST_PATH} />
      <circle cx="26.5" cy="24" r="3.7" />
      <circle cx="37.5" cy="24" r="3.7" />
    </>
  );

  return (
    <span className={cn('inline-flex items-center gap-2 whitespace-nowrap', className)}>
      <svg className="h-[1.6em] w-auto shrink-0" viewBox="9 3 46 58" fill="currentColor" aria-hidden="true">
        <clipPath id={clipId}>
          <rect x="0" y={GHOST_TOP + GHOST_HEIGHT * (1 - share)} width="64" height="64" />
        </clipPath>
        <g opacity="0.3">{ghost}</g>
        <g clipPath={`url(#${clipId})`}>{ghost}</g>
      </svg>
      {isShort ? (
        <>
          <span className="sr-only">{label}</span>
          <span aria-hidden="true">{getShortLabel(minutes, t)}</span>
        </>
      ) : (
        label
      )}
    </span>
  );
};

export default GhostCountdown;
