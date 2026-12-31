import { memo, useLayoutEffect, useMemo, useRef } from 'react';
import { Gauge, Rewind, Snowflake, TriangleAlert } from 'lucide-react';
import { usePageText } from '@/i18n/usePageText';
import { leaveCopy } from '@/lib/motion';
import { EFFECTS } from '@/lib/videoEditor/effects';
import { getKeyTimes } from '@/lib/videoEditor/keyPoints';
import { getMediaTime, getSpan, getSpeed, isEffectBlock } from '@/lib/videoEditor/timeline';
import { toSeconds, toTicks, type Clip, type Media } from '@/lib/videoEditor/types';
import { cn } from '@/lib/utils';
import ClipPicture from './ClipPicture';
import { formatDuration } from './formatTime';

interface TimelineClipProps {
  clip: Clip;
  media?: Media;
  /** Its file isn't in this browser anymore. */
  isMissing: boolean;
  /** Its picture is still being made. */
  isDrawing: boolean;
  pixelsPerSecond: number;
  height: number;
  isSelected: boolean;
  /** Others are selected too, so its edges can't be dragged. */
  isOneOfMany: boolean;
  isLocked: boolean;
  /** A finger moves it up and down instead of scrolling. */
  canChangeRow: boolean;
  /** Where it is being dragged to, in pixels. */
  dragLeft: number | null;
  /** How far down it is being dragged, in pixels. */
  dragTop: number;
  /** A finger picked it up. */
  isLifted: boolean;
  isStill: boolean;
  /** The part of the timeline on screen, in pixels. */
  visibleFrom: number;
  visibleTo: number;
}

export const HANDLE_CLASS =
  'clip-handle absolute inset-y-0 z-10 w-3.5 cursor-ew-resize touch-none bg-amber-500 after:absolute after:left-1/2 after:top-1/2 after:h-4 after:w-[3px] after:-translate-x-1/2 after:-translate-y-1/2 after:rounded-full after:bg-slate-950 before:absolute before:-inset-x-2.5 before:-inset-y-1 [@media(pointer:coarse)]:w-[18px] [@media(pointer:coarse)]:before:-inset-x-3.5 dark:bg-amber-300';
const FULL_HANDLE_CLASS = 'after:h-3/5 after:bg-red-600 dark:after:bg-red-600';

const TimelineClip = memo(
  ({ clip, media, isMissing, isDrawing, pixelsPerSecond, height, isSelected, isOneOfMany, isLocked, canChangeRow, dragLeft, dragTop, isLifted, isStill, visibleFrom, visibleTo }: TimelineClipProps) => {
    const { t } = usePageText();
    const left = dragLeft ?? toSeconds(clip.start) * pixelsPerSecond;
    const width = toSeconds(clip.duration) * pixelsPerSecond;
    const isMusic = media?.kind === 'music' || clip.isSound === true;
    const duration = formatDuration(clip.duration);
    const { text } = clip;
    const isBlock = isEffectBlock(clip);
    const name = text ? text.title || text.subtitle || t('Title') : isBlock ? t(EFFECTS.find(({ id }) => id === clip.effect?.id)?.name ?? 'Effect') : media?.name;
    const speed = getSpeed(clip);
    // Moving a clip changes nothing in it, so it isn't drawn again
    const { ramp, offset, duration: length, isReversed } = clip;
    const getFileSeconds = useMemo(
      () => ramp && ((seconds: number) => toSeconds(getMediaTime({ id: '', trackId: '', mediaId: '', fit: 'fill', start: 0, ramp, offset, duration: length, isReversed }, toTicks(seconds)))),
      [isReversed, length, offset, ramp],
    );
    const isEndless = media?.kind === 'picture' || clip.isFrozen === true;
    const [isAtFileStart, isAtFileEnd] = [clip.offset === 0, media !== undefined && clip.offset + getSpan(clip) >= media.duration];

    const ref = useRef<HTMLDivElement>(null);
    const isOnScreenRef = useRef(false);
    isOnScreenRef.current = left < visibleTo && left + width > visibleFrom;
    useLayoutEffect(() => {
      const element = ref.current;
      return () => {
        if (element && isOnScreenRef.current) {
          leaveCopy(element, { to: { opacity: 0, transform: 'scale(0.7)' } });
        }
      };
    }, []);

    return (
      <div
        ref={ref}
        data-clip={clip.id}
        role="button"
        tabIndex={0}
        aria-pressed={isSelected}
        aria-label={t('{name}, {duration}', { name: name ?? t('Missing file'), duration })}
        className={cn(
          'group absolute top-0 h-full focus-visible:outline-none',
          dragLeft === null && !isStill && 'transition-[left,width] duration-200 ease-[cubic-bezier(0.3,0.9,0.3,1)] motion-reduce:transition-none',
          dragLeft !== null ? 'z-30 cursor-grabbing' : 'cursor-grab',
          isSelected && 'z-20',
          isLifted ? 'z-30' : '[[data-lifted]_&]:opacity-35',
          canChangeRow && 'touch-none',
          isLocked && 'cursor-not-allowed saturate-50',
        )}
        style={{ left, width, transform: dragTop ? `translateY(${dragTop}px)` : undefined }}
      >
        <div
          className={cn(
            'absolute inset-x-px inset-y-0 overflow-hidden rounded-[5px] group-focus-visible:ring-2 group-focus-visible:ring-sky-500',
            isBlock ? 'bg-[#e6d3ee] text-[#4a2b5a] dark:bg-[#4a2f57] dark:text-[#e6d3ee]' : text ? 'bg-amber-200 text-amber-950 dark:bg-amber-900 dark:text-amber-100' : isMusic ? 'bg-sky-200 text-sky-800 dark:bg-sky-800 dark:text-sky-300' : 'bg-slate-200 dark:bg-slate-800',
            (dragLeft !== null || isLifted) && 'scale-[1.03] shadow-2xl',
            isLifted && 'motion-safe:transition-transform motion-safe:duration-150',
            isSelected && !isOneOfMany && 'rounded-none',
          )}
        >
          {isDrawing && !isMissing && !media?.strip && !media?.peaks && (
            <span aria-hidden className="absolute inset-0 bg-slate-300 motion-safe:animate-pulse dark:bg-slate-700" />
          )}
          {media && !isMissing && (
            <ClipPicture
              media={media}
              offset={toSeconds(clip.isReversed ? clip.offset + getSpan(clip) : clip.offset)}
              way={clip.isFrozen ? 0 : clip.isReversed ? -1 : 1}
              pixelsPerSecond={pixelsPerSecond / speed}
              getFileSeconds={getFileSeconds}
              width={width}
              height={height}
              from={visibleFrom - left}
              to={visibleTo - left}
              isSound={isMusic}
            />
          )}
          {!isMissing && !isMusic && !text && !isBlock && <span aria-hidden data-kind-line className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-[#4f8fc4] dark:bg-[#86b8e0]" />}
          {isMissing && (
            <span className="absolute inset-0 flex items-center gap-1.5 bg-red-100 px-2 text-xs font-semibold text-red-800 dark:bg-red-900 dark:text-red-100">
              <TriangleAlert className="h-3.5 w-3.5 shrink-0" aria-hidden />
              <span className="truncate">{t('Missing file')}</span>
            </span>
          )}
          {!isMissing && width > 34 && (
            <span
              aria-hidden
              data-label-from={clip.start}
              data-label-to={clip.start + clip.duration}
              className={cn(
                'pointer-events-none absolute left-1.5 right-1 top-1 flex gap-1 overflow-hidden whitespace-nowrap text-[11px] font-semibold leading-4',
                !isMusic && !text && !isBlock && 'text-white [&>span]:rounded-[3px] [&>span]:bg-slate-950/70 [&>span]:px-1',
              )}
            >
              {(width > 110 || text || isBlock) && <span className="min-w-0 truncate">{text || isBlock ? name : name?.replace(/\.[^.]+$/, '')}</span>}
              {(width > 110 || !isBlock) && <span className="shrink-0 tabular-nums">{duration}</span>}
              {clip.isFrozen && (
                <span className="flex shrink-0 items-center">
                  <Snowflake className="h-3 w-3" />
                </span>
              )}
              {clip.isReversed && (
                <span className="flex shrink-0 items-center">
                  <Rewind className="h-3 w-3 fill-current" />
                </span>
              )}
              {ramp && (
                <span className="flex shrink-0 items-center">
                  <Gauge className="h-3 w-3" />
                </span>
              )}
              {speed !== 1 && !clip.isFrozen && <span className="shrink-0 tabular-nums">{speed}x</span>}
            </span>
          )}
          {isSelected && <span aria-hidden className={cn('pointer-events-none absolute inset-0 border-amber-500 dark:border-amber-300', isOneOfMany ? 'rounded-[5px] border-[3px]' : 'border-y-2')} />}
        </div>
        <span aria-hidden className="pointer-events-none absolute inset-0 z-[11] [clip-path:inset(0_-8px)]">
          {getKeyTimes(clip).map((at, index) => (
            <span
              key={index}
              data-key={at}
              className={cn(
                'absolute bottom-1.5 h-2 w-2 -translate-x-1/2 rotate-45 bg-white ring-1 ring-slate-950/60',
                isSelected && !isOneOfMany && !isLocked && "pointer-events-auto h-2.5 w-2.5 cursor-ew-resize touch-none bg-amber-300 before:absolute before:-inset-1.5 before:content-[''] [@media(pointer:coarse)]:before:-inset-3",
              )}
              style={{ left: toSeconds(at) * pixelsPerSecond }}
            />
          ))}
        </span>
        {isSelected && !isOneOfMany && !isLocked && !isMissing && (
          <>
            <span
              data-handle="start"
              className={cn(HANDLE_CLASS, 'right-full origin-right rounded-l-[5px]', media && !isEndless && (clip.isReversed ? isAtFileEnd : isAtFileStart) && FULL_HANDLE_CLASS)}
            />
            <span
              data-handle="end"
              className={cn(
                HANDLE_CLASS,
                'left-full origin-left rounded-r-[5px]',
                media && !isEndless && (clip.isReversed ? isAtFileStart : isAtFileEnd) && FULL_HANDLE_CLASS,
              )}
            />
          </>
        )}
      </div>
    );
  },
);
TimelineClip.displayName = 'TimelineClip';

export default TimelineClip;
