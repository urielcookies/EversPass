import { useStore } from '@nanostores/react';
import { chunk, max, sum } from 'lodash-es';
import { usePageText, type Translate } from '@/i18n/usePageText';
import { $histogram, type HistogramData } from '@/lib/editor/histogram';
import { cn } from '@/lib/utils';

interface HistogramProps {
  isMarkingLost: boolean;
  onToggle: () => void;
  className?: string;
}

const WIDTH = 256;
const HEIGHT = 80;
const LEVELS_PER_POINT = 4;
/** Less than this is usually a small reflection or a dark corner, not a mistake. */
const WARNING_SHARE = 0.002;

const group = (levels: number[]): number[] => chunk(levels, LEVELS_PER_POINT).map(sum);

const getPath = (points: number[], peak: number): string => {
  const step = WIDTH / (points.length - 1);
  // The square root keeps small amounts visible next to one tall peak.
  const line = points.map(
    (value, index) =>
      `L${(index * step).toFixed(1)} ${(HEIGHT * (1 - Math.min(1, Math.sqrt(value / peak)))).toFixed(1)}`,
  );
  return `M0 ${HEIGHT}${line.join('')}L${WIDTH} ${HEIGHT}Z`;
};

const formatShare = (share: number): string => `${share < 0.1 ? (share * 100).toFixed(1) : Math.round(share * 100)}%`;

const describe = ({ white, black }: HistogramData, t: Translate): string => {
  const lost = [
    white >= WARNING_SHARE && t('{share} pure white', { share: formatShare(white) }),
    black >= WARNING_SHARE && t('{share} pure black', { share: formatShare(black) }),
  ].filter(Boolean);
  return lost.length > 0 ? lost.join(', ') : t('No lost detail');
};

/** The three color shapes on their own, to draw behind other controls. */
export const HistogramShape = ({ className }: { className?: string }) => {
  const data = useStore($histogram);
  if (!data) {
    return null;
  }
  const channels = [group(data.red), group(data.green), group(data.blue)];
  // The ends can hold a huge spike of pure black or white, which would flatten everything else.
  const peak = max(channels.flatMap((points) => points.slice(1, -1))) || max(channels.flat()) || 1;

  return (
    <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden className={className}>
      {channels.map((points, index) => (
        <path
          key={index}
          d={getPath(points, peak)}
          fill={['#e5484d', '#46a758', '#3e7bfa'][index]}
          style={{ mixBlendMode: 'screen' }}
        />
      ))}
    </svg>
  );
};

const Histogram = ({ isMarkingLost, onToggle, className }: HistogramProps) => {
  const { t } = usePageText('editor');
  const data = useStore($histogram);
  if (!data) {
    return null;
  }

  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={isMarkingLost}
      aria-label={t('Histogram. {detail}. Mark lost detail on the photo', { detail: describe(data, t) })}
      title={t('Mark pure white in red and pure black in blue on the photo')}
      className={cn(
        'block rounded-md border bg-slate-950 text-left text-white/80',
        isMarkingLost ? 'border-sky-500' : 'border-transparent hover:border-slate-600',
        className,
      )}
    >
      <HistogramShape className="h-12 w-full lg:h-14" />
      <span className="flex items-center justify-between gap-2 px-2 py-1 text-[11px] leading-4">
        <span className={cn('h-2 w-2 shrink-0 rounded-full', data.black >= WARNING_SHARE ? 'bg-blue-500' : 'bg-white/20')} />
        <span className="truncate tabular-nums">{describe(data, t)}</span>
        <span className={cn('h-2 w-2 shrink-0 rounded-full', data.white >= WARNING_SHARE ? 'bg-red-500' : 'bg-white/20')} />
      </span>
    </button>
  );
};

export default Histogram;
