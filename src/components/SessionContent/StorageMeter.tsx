import { clamp } from 'lodash-es';
import { usePageText } from '@/i18n/usePageText';
import { storageLimitGB } from '@/lib/constants';
import { cn } from '@/lib/utils';

interface StorageMeterProps {
  usedBytes: number;
  limitGB?: number;
  className?: string;
}

const MB = 1024 ** 2;
const NEARLY_FULL = 0.8;

/** Shows how much storage is left, with a bar for how much is used. */
const StorageMeter = ({ usedBytes, limitGB = storageLimitGB, className }: StorageMeterProps) => {
  const { t } = usePageText();
  const limitMB = limitGB * 1024;
  const usedMB = usedBytes / MB;
  const leftMB = Math.floor(clamp(limitMB - usedMB, 0, limitMB));
  const usedPercent = clamp((usedMB / limitMB) * 100, 0, 100);
  const isNearlyFull = usedPercent >= NEARLY_FULL * 100;
  const left = leftMB >= 1024 ? `${Number((leftMB / 1024).toFixed(1))} GB` : `${leftMB} MB`;

  return (
    <div className={cn('mt-4 w-64 max-w-full', className)}>
      <p className="flex items-baseline justify-between gap-3 text-sm text-slate-600 dark:text-slate-400">
        <span
          className={cn(
            'text-base font-semibold',
            isNearlyFull ? 'text-amber-800 dark:text-[#e3b04b]' : 'text-slate-900 dark:text-slate-100',
          )}
        >
          {t('{size} left', { size: left })}
        </span>
        <span>{t('of {limit} GB', { limit: limitGB })}</span>
      </p>
      <div aria-hidden className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
        <div
          className={cn(
            'h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none',
            isNearlyFull ? 'bg-amber-700 dark:bg-[#e3b04b]' : 'bg-sky-600 dark:bg-sky-400',
          )}
          // A few photos should still show up as a sliver.
          style={{ width: usedBytes > 0 ? `max(${usedPercent}%, 6px)` : 0 }}
        />
      </div>
    </div>
  );
};

export default StorageMeter;
