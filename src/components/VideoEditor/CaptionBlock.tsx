import { memo } from 'react';
import { usePageText } from '@/i18n/usePageText';
import type { CaptionLine } from '@/lib/videoEditor/captions';
import { toSeconds } from '@/lib/videoEditor/types';
import { cn } from '@/lib/utils';
import { formatDuration } from './formatTime';
import { HANDLE_CLASS } from './TimelineClip';

interface CaptionBlockProps {
  line: CaptionLine;
  pixelsPerSecond: number;
  isSelected: boolean;
  /** A finger picked it up. */
  isLifted: boolean;
  isStill: boolean;
}

/** One sentence that someone says, on the row of the captions. */
const CaptionBlock = memo(({ line, pixelsPerSecond, isSelected, isLifted, isStill }: CaptionBlockProps) => {
  const { t } = usePageText();
  const words = line.words.map(({ text }) => text).join(' ');
  const length = line.end - line.start;
  return (
    <div
      data-caption={line.id}
      role="button"
      tabIndex={0}
      aria-pressed={isSelected}
      aria-label={t('Caption: {words}, {duration}', { words, duration: formatDuration(length) })}
      className={cn(
        'group absolute top-0 h-full cursor-grab focus-visible:outline-none',
        !isStill && 'transition-[left,width] duration-200 ease-[cubic-bezier(0.3,0.9,0.3,1)] motion-reduce:transition-none',
        isSelected && 'z-20',
        isLifted ? 'z-30' : '[[data-lifted]_&]:opacity-35',
      )}
      style={{ left: toSeconds(line.start) * pixelsPerSecond, width: toSeconds(length) * pixelsPerSecond }}
    >
      <div
        className={cn(
          'absolute inset-x-px inset-y-0 flex items-center overflow-hidden rounded-[5px] bg-amber-200 text-amber-950 group-focus-visible:ring-2 group-focus-visible:ring-sky-500 dark:bg-amber-900 dark:text-amber-100',
          isLifted && 'scale-[1.03] shadow-2xl motion-safe:transition-transform motion-safe:duration-150',
          isSelected && 'rounded-none',
        )}
      >
        <span aria-hidden className="min-w-0 truncate px-1.5 text-[11px] font-semibold leading-4">
          {words}
        </span>
        {isSelected && <span aria-hidden className="pointer-events-none absolute inset-0 border-y-2 border-amber-500 dark:border-amber-300" />}
      </div>
      {isSelected && (
        <>
          <span data-handle="start" className={cn(HANDLE_CLASS, 'right-full rounded-l-[5px]')} />
          <span data-handle="end" className={cn(HANDLE_CLASS, 'left-full rounded-r-[5px]')} />
        </>
      )}
    </div>
  );
});
CaptionBlock.displayName = 'CaptionBlock';

export default CaptionBlock;
