import { useEffect, useState } from 'react';
import { Minimize2, Pause, Play } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { usePageText } from '@/i18n/usePageText';
import type { Player } from '@/lib/videoEditor/player';
import { toSeconds, toTicks } from '@/lib/videoEditor/types';
import { Range } from './controls';
import { formatTime } from './formatTime';

interface WatchBarProps {
  player: Player | null;
  isPlaying: boolean;
  /** Of the whole video, in ticks. */
  length: number;
  getTime: () => number;
  subscribeTime: (onTime: (time: number) => void) => () => void;
  onClose: () => void;
}

/** Without a move or a touch for this long, only the video is left. */
const IDLE_MS = 2_500;

/** All that is left while only the video shows. It goes away while the video plays. */
const WatchBar = ({ player, isPlaying, length, getTime, subscribeTime, onClose }: WatchBarProps) => {
  const { t } = usePageText();
  const [time, setTime] = useState(getTime);
  useEffect(() => subscribeTime(setTime), [subscribeTime]);
  const [isIdle, setIsIdle] = useState(false);
  const isHidden = isPlaying && isIdle;
  useEffect(() => {
    let timer: number | undefined;
    const wake = () => {
      setIsIdle(false);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setIsIdle(true), IDLE_MS);
    };
    wake();
    const events = ['pointermove', 'pointerdown', 'keydown'] as const;
    events.forEach((name) => window.addEventListener(name, wake, true));
    return () => {
      window.clearTimeout(timer);
      events.forEach((name) => window.removeEventListener(name, wake, true));
    };
  }, [isPlaying]);
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    // Before the editor, which would forget the selected clip
    window.addEventListener('keydown', press, true);
    return () => window.removeEventListener('keydown', press, true);
  }, [onClose]);

  return (
    <div
      data-watch-bar
      className={cn(
        'dark absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-slate-950 via-slate-950/80 to-transparent px-4 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-6 text-white transition-opacity duration-300 has-[:focus-visible]:opacity-100',
        isHidden && 'pointer-events-none opacity-0',
      )}
    >
      <Range
        aria-label={t('Place in the video')}
        aria-valuetext={formatTime(time)}
        min={0}
        max={Math.max(0.1, toSeconds(length))}
        step={0.05}
        value={toSeconds(time)}
        onChange={(event) => player?.seek(toTicks(Number(event.target.value)))}
        className="h-9 w-full"
      />
      <div className="flex items-center justify-between">
        <Button variant="ghost" size="icon" rounded="full" className="h-11 w-11" aria-label={t(isPlaying ? 'Pause' : 'Play')} onClick={() => player?.toggle()}>
          {isPlaying ? <Pause className="!size-6 fill-current" /> : <Play className="!size-6 fill-current" />}
        </Button>
        <p className="text-sm tabular-nums text-slate-300">
          <span className="font-semibold text-white">{formatTime(time)}</span> / {formatTime(length)}
        </p>
        <Button variant="ghost" size="icon" rounded="full" className="h-11 w-11" aria-label={t('Back to editing')} title={t('Back to editing')} onClick={onClose}>
          <Minimize2 className="!size-5" />
        </Button>
      </div>
    </div>
  );
};

export default WatchBar;
