import { useEffect, useRef, useState, useSyncExternalStore, type PointerEvent, type ReactNode } from 'react';
import { throttle } from 'lodash-es';
import { ChevronLeft, ChevronRight, Diamond } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { getKeyTimes } from '@/lib/videoEditor/keyPoints';
import { hasMovePoints, isOnMovePoint, holdAt, MOVES } from '@/lib/videoEditor/moves';
import type { Clip, MoveId } from '@/lib/videoEditor/types';
import { cn } from '@/lib/utils';
import { Chips } from './controls';

interface AtRedLineProps<T extends Clip | undefined> {
  clip: T;
  isPlaying: boolean;
  getTime: () => number;
  subscribeTime: (onTime: (time: number) => void) => () => void;
  children: (clip: T, time: number) => ReactNode;
}

/** How often values change on the screen while the video plays, in milliseconds. */
const WHILE_PLAYING = 80;

/** Shows a clip that moves the way it is at the red line. */
export const AtRedLine = <T extends Clip | undefined>({ clip, isPlaying, getTime, subscribeTime, children }: AtRedLineProps<T>) => {
  const [time, setTime] = useState(getTime);
  const isFollowing = Boolean(clip?.points?.length || clip?.keys);
  useEffect(() => {
    if (!isFollowing) {
      return;
    }
    setTime(getTime());
    if (!isPlaying) {
      return subscribeTime(setTime);
    }
    // Every picture would be more work than anyone can read
    const follow = throttle(setTime, WHILE_PLAYING);
    const stop = subscribeTime(follow);
    return () => {
      follow.cancel();
      stop();
    };
  }, [getTime, isFollowing, isPlaying, subscribeTime]);
  return <>{children((clip && holdAt(clip, time)) as T, time)}</>;
};

interface WhileShownProps extends Pick<AtRedLineProps<Clip>, 'clip' | 'getTime' | 'subscribeTime'> {
  /** Of the whole video, in ticks. */
  length: number;
  children: ReactNode;
}

/** Only where the red line is on the clip, because nobody can move what isn't there. */
export const WhileShown = ({ clip: { start, duration }, length, getTime, subscribeTime, children }: WhileShownProps) => {
  const isShown = useSyncExternalStore(
    subscribeTime,
    () => {
      // The very end still shows the last picture
      const time = Math.min(getTime(), length - 1);
      return time >= start && time < start + duration;
    },
    () => false,
  );
  return isShown ? <>{children}</> : null;
};

interface MoveChipsProps {
  clip: Clip;
  onChange: (move: MoveId | null) => void;
  isRow?: boolean;
}

/** Moves that are ready to use, for what is on top of the video. */
export const MoveChips = ({ clip, onChange, isRow }: MoveChipsProps) => {
  const { t } = usePageText();
  return (
    <Chips<MoveId | null>
      isRow={isRow}
      label={t('Movement')}
      items={[{ value: null, name: t('Stands still') }, ...MOVES.map(({ id, name }) => ({ value: id, name: t(name) })), { value: 'path', name: t('Draw a path') }]}
      value={clip.move ?? (hasMovePoints(clip) ? undefined : null)}
      onChange={onChange}
    />
  );
};

interface MovePointsProps {
  clip: Clip;
  time: number;
  onSet: () => void;
  onRemove: () => void;
  onRemoveAll: () => void;
  onSeek: (time: number) => void;
}

/** Points by hand: where a clip is at one moment, and at another one. */
export const MovePoints = ({ clip, time, onSet, onRemove, onRemoveAll, onSeek }: MovePointsProps) => {
  const { t } = usePageText();
  const isOnPoint = isOnMovePoint(clip, time);
  const times = getKeyTimes({ ...clip, move: undefined }).map((at) => clip.start + at).filter((at) => at >= clip.start && at < clip.start + clip.duration);
  const margin = 5_000;
  const [before, after] = [times.findLast((at) => at < time - margin), times.find((at) => at > time + margin)];
  const jump = (label: string, Icon: typeof ChevronLeft, to: number | undefined) => (
    <Button variant="secondary-cta" size="icon" className="h-10 w-10 shrink-0" disabled={to === undefined} onClick={() => to !== undefined && onSeek(to)} aria-label={t(label)} title={t(label)}>
      <Icon />
    </Button>
  );
  return (
    <>
      <div className="flex gap-1.5">
        {jump('Keyframe before', ChevronLeft, before)}
        <Button variant="secondary-cta" className="h-10 min-w-0 flex-1" onClick={isOnPoint ? onRemove : onSet}>
          <Diamond className={cn(isOnPoint && 'fill-current')} />
          {t(isOnPoint ? 'Remove this keyframe' : 'Add a keyframe')}
        </Button>
        {jump('Next keyframe', ChevronRight, after)}
      </div>
      {hasMovePoints(clip) && (
        <button type="button" onClick={onRemoveAll} className="h-9 text-sm font-semibold text-sky-700 dark:text-sky-300">
          {t('Remove all keyframes')}
        </button>
      )}
      <p className="text-xs text-slate-600 dark:text-slate-400">{t('Add a keyframe, go to another moment, and change the position or the size there. The picture moves from one keyframe to the next.')}</p>
    </>
  );
};

interface PathDrawerProps {
  onDone: (path: { x: number; y: number }[]) => void;
  onCancel: () => void;
}

/** Over the preview, to draw where something goes. */
export const PathDrawer = ({ onDone, onCancel }: PathDrawerProps) => {
  const { t } = usePageText();
  const [path, setPath] = useState<{ x: number; y: number }[]>([]);
  const isDrawingRef = useRef(false);
  const getPoint = (event: PointerEvent<HTMLElement>) => {
    const { left, top, width, height } = event.currentTarget.getBoundingClientRect();
    return { x: (event.clientX - left) / width, y: (event.clientY - top) / height };
  };
  const finish = () => {
    if (isDrawingRef.current) {
      isDrawingRef.current = false;
      onDone(path);
    }
  };
  useEffect(() => {
    const cancel = (event: KeyboardEvent) => event.key === 'Escape' && onCancel();
    window.addEventListener('keydown', cancel);
    return () => window.removeEventListener('keydown', cancel);
  }, [onCancel]);

  return (
    <div
      data-path-drawer
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        isDrawingRef.current = true;
        setPath([getPoint(event)]);
      }}
      onPointerMove={(event) => {
        if (isDrawingRef.current) {
          const point = getPoint(event);
          setPath((current) => [...current, point]);
        }
      }}
      onPointerUp={finish}
      onPointerCancel={onCancel}
      className="absolute inset-0 z-10 cursor-crosshair touch-none border-2 border-amber-400 bg-black/35"
    >
      <svg viewBox="0 0 1 1" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden>
        <polyline points={path.map(({ x, y }) => `${x},${y}`).join(' ')} fill="none" vectorEffect="non-scaling-stroke" strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" className="stroke-amber-400" />
      </svg>
      {path.length === 0 && (
        <p className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center px-3 text-center text-sm font-semibold text-white">
          <span className="rounded-md bg-slate-950/85 px-3 py-2">{t('Draw the way it goes with your finger or the mouse')}</span>
        </p>
      )}
    </div>
  );
};
