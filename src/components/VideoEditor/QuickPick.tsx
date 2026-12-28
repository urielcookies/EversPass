import { useCallback, useEffect, useRef, useState } from 'react';
import { Pause, Play, SkipForward, Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import type { Player } from '@/lib/videoEditor/player';
import { getVideoClips, type VideoPart } from '@/lib/videoEditor/timeline';
import { toSeconds, toTicks, type Media, type Timeline } from '@/lib/videoEditor/types';
import { cn } from '@/lib/utils';
import ClipPicture from './ClipPicture';
import { formatDuration, formatTime } from './formatTime';
import ToolHeader from './ToolHeader';

interface QuickPickProps {
  /** Every clip from start to end, which is what plays. */
  reel: Timeline;
  byId: Record<string, Media | undefined>;
  player: Player | null;
  isPlaying: boolean;
  subscribeTime: (onTime: (time: number) => void) => () => void;
  onCancel: () => void;
  onFinish: (parts: VideoPart[]) => void;
}

/** A press this short keeps a few seconds, so nobody has to hold. */
const TAP_MS = 350;
const TAP_LENGTH = toTicks(3);
/** People press a moment after they see something good. */
const LEAD = toTicks(0.2);
const SHORTEST = toTicks(0.3);
const PICTURE_HEIGHT = 44;
const PICTURE_ZOOM = 26;

interface Pick extends VideoPart {
  id: string;
  /** Parts that came from the same press are undone together. */
  press: number;
}

/** Clips play one after another, and holding a button keeps the good parts. */
const QuickPick = ({ reel, byId, player, isPlaying, subscribeTime, onCancel, onFinish }: QuickPickProps) => {
  const { t } = usePageText();
  const [picks, setPicks] = useState<Pick[]>([]);
  const [held, setHeld] = useState<number | null>(null);
  const [current, setCurrent] = useState(0);
  const [hasStarted, setHasStarted] = useState(false);
  const holdRef = useRef<{ from: number; at: number } | null>(null);
  const barRef = useRef<HTMLSpanElement>(null);
  const lengthRef = useRef<HTMLSpanElement>(null);
  const trayRef = useRef<HTMLUListElement>(null);
  const clips = getVideoClips(reel);
  const clip = clips[current];
  const media = clip && byId[clip.mediaId];

  useEffect(
    () =>
      subscribeTime((time) => {
        const index = clips.findLastIndex(({ start }) => time >= start);
        setCurrent(Math.max(0, index));
        const playing = clips[Math.max(0, index)];
        if (barRef.current && playing) {
          barRef.current.style.transform = `scaleX(${Math.min(1, (time - playing.start) / playing.duration)})`;
        }
        if (lengthRef.current && holdRef.current) {
          lengthRef.current.textContent = formatDuration(Math.max(0, time - holdRef.current.from));
        }
      }),
    // The clips only change when the tool opens again
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [subscribeTime, reel],
  );

  useEffect(() => {
    trayRef.current?.scrollTo({ left: trayRef.current.scrollWidth, behavior: 'smooth' });
  }, [picks.length]);

  const press = useCallback(() => {
    if (!player || holdRef.current) {
      return;
    }
    if (!isPlaying) {
      // Nothing moves yet, so there's nothing to keep
      setHasStarted(true);
      void player.play();
      return;
    }
    const from = Math.max(0, player.getTime() - LEAD);
    holdRef.current = { from, at: performance.now() };
    setHeld(from);
    navigator.vibrate?.(8);
  }, [isPlaying, player]);

  const release = useCallback(() => {
    const hold = holdRef.current;
    holdRef.current = null;
    setHeld(null);
    if (!hold || !player) {
      return;
    }
    const isTap = performance.now() - hold.at < TAP_MS;
    const first = clips.findLast(({ start }) => hold.from + LEAD >= start) ?? clips[0];
    const getRange = () => {
      if (!isTap) {
        return { from: hold.from, to: player.getTime() };
      }
      // Near the end of a clip, the few seconds begin earlier instead of going on into the next one
      const end = first.start + first.duration;
      const to = Math.min(end, hold.from + TAP_LENGTH);
      return { from: Math.max(first.start, to - TAP_LENGTH), to };
    };
    const { from, to } = getRange();
    const parts = clips.flatMap((item): Pick[] => {
      const begins = Math.max(from, item.start);
      const duration = Math.min(to, item.start + item.duration) - begins;
      return duration < SHORTEST
        ? []
        : [{ id: `${hold.at}-${item.id}`, press: hold.at, mediaId: item.mediaId, offset: item.offset + begins - item.start, duration, fit: item.fit }];
    });
    setPicks((before) => [...before, ...parts]);
    // Only reads the clips, which don't change while this is open
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [player, reel]);

  // The last clip can end while someone still holds
  const wasPlayingRef = useRef(false);
  useEffect(() => {
    if (wasPlayingRef.current && !isPlaying && holdRef.current) {
      release();
    }
    wasPlayingRef.current = isPlaying;
  }, [isPlaying, release]);

  const undo = () => setPicks((before) => before.filter((pick) => pick.press !== before.at(-1)?.press));

  const skip = () => {
    const next = clips[current + 1];
    if (next && player) {
      setHasStarted(true);
      player.seek(next.start);
      void player.play();
    }
  };

  const toggle = () => {
    setHasStarted(true);
    player?.toggle();
  };

  const keysRef = useRef({ press, release, undo, skip, onCancel });
  keysRef.current = { press, release, undo, skip, onCancel };
  useEffect(() => {
    const handleDown = (event: KeyboardEvent) => {
      const keys = keysRef.current;
      const actions: Record<string, (() => void) | undefined> = { ' ': keys.press, ArrowRight: keys.skip, Backspace: keys.undo, Escape: keys.onCancel };
      const action = actions[event.key];
      if (action) {
        event.preventDefault();
        if (!event.repeat) {
          action();
        }
      }
    };
    const handleUp = (event: KeyboardEvent) => {
      if (event.key === ' ') {
        event.preventDefault();
        keysRef.current.release();
      }
    };
    window.addEventListener('keydown', handleDown);
    window.addEventListener('keyup', handleUp);
    return () => {
      window.removeEventListener('keydown', handleDown);
      window.removeEventListener('keyup', handleUp);
    };
  }, []);

  const total = picks.reduce((sum, { duration }) => sum + duration, 0);
  return (
    <section aria-label={t('Quick Pick')} className="shrink-0 space-y-3 border-t border-slate-200 px-4 pb-4 pt-3 dark:border-slate-800 [[data-sideways]_&]:w-[21rem] [[data-sideways]_&]:overflow-y-auto [[data-sideways]_&]:border-l [[data-sideways]_&]:border-t-0">
      <ToolHeader
        title={t('Quick Pick')}
        canFinish={picks.length > 0}
        finishLabel={t('Done')}
        onCancel={onCancel}
        onFinish={() => onFinish(picks.map(({ mediaId, offset, duration, fit }) => ({ mediaId, offset, duration, fit })))}
      >
        {hasStarted
          ? `${t('Clip {number} of {count}', { number: current + 1, count: clips.length })}, ${media?.name.replace(/\.[^.]+$/, '') ?? ''}`
          : t('Your clips play one after another. Hold the button during the good parts.')}
      </ToolHeader>
      <div aria-hidden className="h-1 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
        <span ref={barRef} className="block h-full origin-left scale-x-0 bg-slate-500 dark:bg-slate-400" />
      </div>
      <div className="flex items-stretch gap-2">
        <Button variant="ghost" size="icon" className="h-auto w-12 shrink-0" onClick={toggle} aria-label={t(isPlaying ? 'Pause' : 'Play')}>
          {isPlaying ? <Pause className="!size-6 fill-current" /> : <Play className="!size-6 fill-current" />}
        </Button>
        <button
          type="button"
          onPointerDown={(event) => {
            if (event.button === 0) {
              event.currentTarget.setPointerCapture(event.pointerId);
              press();
            }
          }}
          onPointerUp={release}
          onPointerCancel={release}
          onContextMenu={(event) => event.preventDefault()}
          className={cn(
            'flex h-20 min-w-0 flex-1 touch-none select-none flex-col items-center justify-center rounded-lg text-lg font-bold text-white transition-[transform,background-color] [font-stretch:112%] [-webkit-touch-callout:none] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-950',
            held === null ? 'bg-sky-600 hover:bg-sky-700' : 'scale-[0.98] bg-red-600',
          )}
        >
          {held !== null ? t('Keeping') : isPlaying ? t('Hold to keep') : hasStarted ? t('Go on') : t('Start')}
          <span className="text-sm font-medium tabular-nums opacity-90 [font-stretch:100%]">
            {held !== null ? <span ref={lengthRef}>{formatDuration(0)}</span> : isPlaying && t('Or tap for 3 seconds')}
          </span>
        </button>
        <Button variant="ghost" size="icon" className="h-auto w-12 shrink-0" disabled={current >= clips.length - 1} onClick={skip} aria-label={t('Next clip')} title={t('Next clip')}>
          <SkipForward className="!size-6 fill-current" />
        </Button>
      </div>
      <div className="flex h-11 items-center gap-2">
        {picks.length === 0 ? (
          <p className="text-sm text-slate-600 dark:text-slate-400">{t('What you keep shows up here.')}</p>
        ) : (
          <>
            <ul ref={trayRef} aria-label={t('What you kept')} className="flex min-w-0 flex-1 gap-1 overflow-x-auto [scrollbar-width:none]">
              {picks.map((pick) => {
                const item = byId[pick.mediaId];
                const width = Math.max(40, toSeconds(pick.duration) * PICTURE_ZOOM);
                return (
                  <li key={pick.id} className="relative shrink-0 overflow-hidden rounded bg-slate-200 dark:bg-slate-800" style={{ width, height: PICTURE_HEIGHT }}>
                    {item && (
                      <ClipPicture media={item} offset={toSeconds(pick.offset)} pixelsPerSecond={PICTURE_ZOOM} width={width} height={PICTURE_HEIGHT} from={0} to={width} />
                    )}
                    <span className="absolute bottom-0.5 right-0.5 rounded-[3px] bg-slate-950/70 px-1 text-[11px] font-semibold tabular-nums text-white">
                      {formatDuration(pick.duration)}
                    </span>
                  </li>
                );
              })}
            </ul>
            <span className="shrink-0 text-sm font-semibold tabular-nums">{formatTime(total)}</span>
            <Button variant="ghost" size="icon" className="h-11 w-11 shrink-0" onClick={undo} aria-label={t('Undo the last one')} title={t('Undo the last one')}>
              <Undo2 className="!size-5" />
            </Button>
          </>
        )}
      </div>
    </section>
  );
};

export default QuickPick;
