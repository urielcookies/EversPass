import { useEffect, useState } from 'react';
import { Minimize2, Pause, Play } from 'lucide-react';
import { Button } from '@/components/ui/button';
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

/** All that is left while only the video shows. */
const WatchBar = ({ player, isPlaying, length, getTime, subscribeTime, onClose }: WatchBarProps) => {
  const { t } = usePageText();
  const [time, setTime] = useState(getTime);
  useEffect(() => subscribeTime(setTime), [subscribeTime]);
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
    <div data-watch-bar className="shrink-0 bg-white px-4 pb-2 pt-1 dark:bg-slate-950">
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
        <p className="text-sm tabular-nums text-slate-600 dark:text-slate-400">
          <span className="font-semibold text-slate-950 dark:text-white">{formatTime(time)}</span> / {formatTime(length)}
        </p>
        <Button variant="ghost" size="icon" rounded="full" className="h-11 w-11" aria-label={t('Back to editing')} title={t('Back to editing')} onClick={onClose}>
          <Minimize2 className="!size-5" />
        </Button>
      </div>
    </div>
  );
};

export default WatchBar;
