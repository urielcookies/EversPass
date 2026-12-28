import { useEffect, useRef, useState } from 'react';
import { usePageText } from '@/i18n/usePageText';
import type { Player } from '@/lib/videoEditor/player';
import type { VideoPart } from '@/lib/videoEditor/timeline';
import { toSeconds, type Media } from '@/lib/videoEditor/types';
import ClipPicture from './ClipPicture';
import { formatTime } from './formatTime';
import ToolHeader from './ToolHeader';

interface TapCutsProps {
  /** The clips that fill the cuts, in order. */
  sources: VideoPart[];
  byId: Record<string, Media | undefined>;
  length: number;
  player: Player | null;
  isPlaying: boolean;
  subscribeTime: (onTime: (time: number) => void) => () => void;
  onCancel: () => void;
  /** Every cut, and where the video ends, in ticks. */
  onFinish: (cuts: number[]) => void;
}

const PICTURE = { width: 288, height: 162 };

/** The song plays, and every tap is a cut. */
const TapCuts = ({ sources, byId, length, player, isPlaying, subscribeTime, onCancel, onFinish }: TapCutsProps) => {
  const { t } = usePageText();
  const [taps, setTaps] = useState<number[]>([]);
  const [hasStarted, setHasStarted] = useState(false);
  const clockRef = useRef<HTMLSpanElement>(null);
  const flashRef = useRef<HTMLSpanElement>(null);
  const next = sources[(taps.length + (hasStarted ? 1 : 0)) % Math.max(1, sources.length)];
  const media = next && byId[next.mediaId];

  useEffect(
    () =>
      subscribeTime((time) => {
        if (clockRef.current) {
          clockRef.current.textContent = formatTime(time, true);
        }
      }),
    [subscribeTime],
  );

  const tap = () => {
    if (!player) {
      return;
    }
    if (!isPlaying) {
      setHasStarted(true);
      void player.play();
      return;
    }
    const time = player.getTime();
    setTaps((before) => [...before, time]);
    navigator.vibrate?.(8);
    flashRef.current?.animate([{ opacity: 0.45 }, { opacity: 0 }], { duration: 220, easing: 'ease-out' });
  };

  const finish = () => {
    const time = player?.getTime() ?? 0;
    player?.pause();
    onFinish([...taps, Math.max(time, taps.at(-1) ?? 0)]);
  };

  const keysRef = useRef({ tap, onCancel });
  keysRef.current = { tap, onCancel };
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === ' ' || event.key === 'Escape') {
        event.preventDefault();
        if (!event.repeat) {
          (event.key === ' ' ? keysRef.current.tap : keysRef.current.onCancel)();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  return (
    <section aria-label={t('Tap your cuts')} className="flex min-h-0 flex-1 flex-col gap-3 px-4 pb-4 pt-3">
      <ToolHeader title={t('Tap your cuts')} canFinish={taps.length > 0} finishLabel={t('Done')} onCancel={onCancel} onFinish={finish}>
        {hasStarted
          ? taps.length === 1
            ? t('1 cut')
            : t('{count} cuts', { count: taps.length })
          : t('Your song plays. Tap each time you want the next clip.')}
      </ToolHeader>
      <button
        type="button"
        onPointerDown={(event) => event.button === 0 && tap()}
        onContextMenu={(event) => event.preventDefault()}
        className="relative flex min-h-0 w-full flex-1 touch-none select-none flex-col items-center justify-center gap-6 [[data-sideways]_&]:flex-row overflow-hidden rounded-lg bg-sky-600 px-4 text-white [-webkit-touch-callout:none] active:bg-sky-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-950"
      >
        <span ref={flashRef} aria-hidden className="absolute inset-0 bg-white opacity-0" />
        {media && (
          <span className="relative shrink-0 overflow-hidden rounded bg-slate-950/40" style={PICTURE}>
            <ClipPicture key={`${next.mediaId}-${next.offset}`} media={media} offset={toSeconds(next.offset)} pixelsPerSecond={20} width={PICTURE.width} height={PICTURE.height} from={0} to={PICTURE.width} />
          </span>
        )}
        <span className="text-center">
          <span className="block text-2xl font-bold [font-stretch:112%]">{!hasStarted ? t('Start the song') : isPlaying ? t('Tap for the next clip') : t('Go on')}</span>
          <span className="mt-0.5 block text-base font-medium tabular-nums opacity-90">
            <span ref={clockRef}>0:00.0</span> / {formatTime(length)}
          </span>
        </span>
      </button>
    </section>
  );
};

export default TapCuts;
