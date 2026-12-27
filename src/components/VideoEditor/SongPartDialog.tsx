import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { clamp, compact } from 'lodash-es';
import { Pause, Play } from 'lucide-react';
import EditorDialog from '@/components/Editor/EditorDialog';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { findSpots, getBars, getOutline, getPartLength, setSongPart, snapToBar } from '@/lib/videoEditor/songPart';
import { toSeconds, toTicks, type Clip, type Media, type Timeline } from '@/lib/videoEditor/types';
import { Chips } from './controls';
import { formatTime } from './formatTime';

interface SongPartDialogProps {
  timeline: Timeline;
  songClip: Clip;
  song: Media;
  isPlaying: boolean;
  /** Shows a try on the timeline. All of them together are one step to undo. */
  onTry: (timeline: Timeline) => void;
  onListen: (timeline: Timeline) => void;
  onPause: () => void;
  onDone: () => void;
  onCancel: () => void;
}

const BARS = 120;

/** Picks which part of a song plays, also parts far after the end of the video. */
const SongPartDialog = ({ timeline, songClip, song, isPlaying, onTry, onListen, onPause, onDone, onCancel }: SongPartDialogProps) => {
  const { t } = usePageText();
  /** Every try starts from the song as it was. */
  const [before] = useState(timeline);
  const [offset, setOffset] = useState(toSeconds(songClip.offset));
  const boxRef = useRef<HTMLDivElement>(null);
  const grabRef = useRef<number | null>(null);
  const seconds = toSeconds(song.duration);
  const length = useMemo(() => toSeconds(getPartLength(before, songClip.id, song)), [before, song, songClip.id]);
  const bars = useMemo(() => getBars(song), [song]);
  const outline = useMemo(() => getOutline(song.peaks, BARS), [song.peaks]);
  const spots = useMemo(() => findSpots(song, length), [length, song]);
  const last = Math.max(0, seconds - Math.min(length, 1));

  const move = (next: number) => setOffset(clamp(next, 0, last));
  const use = (next: number, listens = true) => {
    const place = clamp(next, 0, last);
    setOffset(place);
    const tried = setSongPart(before, songClip.id, song, toTicks(place));
    onTry(tried);
    if (listens) {
      onListen(tried);
    }
  };
  const getSeconds = (event: PointerEvent) => {
    const { left, width } = boxRef.current?.getBoundingClientRect() ?? { left: 0, width: 1 };
    return ((event.clientX - left) / width) * seconds;
  };
  const press = (event: PointerEvent<HTMLElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    onPause();
    const at = getSeconds(event);
    // Holding the part itself moves it from there, and anywhere else brings it to the finger
    const isInside = at >= offset && at <= offset + length;
    grabRef.current = isInside ? at - offset : Math.min(length / 2, 2);
    if (!isInside) {
      move(at - grabRef.current);
    }
  };
  const drag = (event: PointerEvent<HTMLElement>) => {
    if (grabRef.current !== null) {
      move(snapToBar(getSeconds(event) - grabRef.current, bars, seconds * 0.006));
    }
  };
  const lift = () => {
    if (grabRef.current !== null) {
      grabRef.current = null;
      use(snapToBar(offset, bars, seconds * 0.012));
    }
  };
  const pressKey = (event: KeyboardEvent) => {
    const step = bars.length > 1 ? bars[1] - bars[0] : 1;
    const way = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
    if (way !== 0) {
      event.preventDefault();
      use(snapToBar(offset + way * step, bars, step / 2), false);
    }
  };

  const items = compact([
    { value: 0, name: t('The beginning') },
    spots.rise !== null && { value: spots.rise, name: t('Where it takes off') },
    spots.loudest !== null && Math.abs(spots.loudest - (spots.rise ?? -9)) > 3 && spots.loudest > 3 && { value: spots.loudest, name: t('The loudest part') },
  ]);

  return (
    <EditorDialog title={t('Choose the part')} description={t('Drag the frame to the part of the song you want. It plays when you let go.')} onClose={onCancel}>
      <Chips<number> label={t('Good places to begin')} items={items} value={items.find(({ value }) => Math.abs(value - offset) < 0.05)?.value} onChange={(value) => use(value)} />
      <div>
        <div
          ref={boxRef}
          role="slider"
          tabIndex={0}
          aria-label={t('Where the song begins')}
          aria-valuemin={0}
          aria-valuemax={Math.round(last)}
          aria-valuenow={Math.round(offset)}
          aria-valuetext={formatTime(toTicks(offset))}
          onPointerDown={press}
          onPointerMove={drag}
          onPointerUp={lift}
          onPointerCancel={lift}
          onKeyDown={pressKey}
          className="relative h-20 cursor-grab touch-none select-none overflow-hidden rounded-md bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 active:cursor-grabbing dark:bg-slate-900"
        >
          <svg aria-hidden viewBox={`0 0 ${BARS} 100`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full fill-sky-700 dark:fill-sky-300">
            {outline.map((loud, index) => (
              <rect key={index} x={index + 0.15} width={0.7} y={50 - loud * 42 - 1} height={loud * 84 + 2} />
            ))}
          </svg>
          <span aria-hidden className="absolute inset-y-0 left-0 bg-white/70 dark:bg-slate-950/70" style={{ width: `${(offset / seconds) * 100}%` }} />
          <span aria-hidden className="absolute inset-y-0 right-0 bg-white/70 dark:bg-slate-950/70" style={{ width: `${Math.max(0, 1 - (offset + length) / seconds) * 100}%` }} />
          <span
            aria-hidden
            className="absolute inset-y-0 rounded-md border-2 border-amber-500 dark:border-amber-300"
            style={{ left: `${(offset / seconds) * 100}%`, width: `${(Math.min(length, seconds - offset) / seconds) * 100}%` }}
          />
        </div>
        <p className="mt-2 flex justify-between text-sm tabular-nums text-slate-600 dark:text-slate-400">
          <span>{t('From {from} to {to}', { from: formatTime(toTicks(offset)), to: formatTime(toTicks(Math.min(seconds, offset + length))) })}</span>
          <span>{formatTime(song.duration)}</span>
        </p>
      </div>
      <div className="flex gap-2">
        <Button variant="secondary-cta" className="h-11 flex-1" onClick={() => (isPlaying ? onPause() : use(offset))}>
          {isPlaying ? <Pause className="fill-current" /> : <Play className="fill-current" />}
          {t(isPlaying ? 'Pause' : 'Listen')}
        </Button>
        <Button
          variant="primary-cta"
          className="h-11 flex-1"
          onClick={() => {
            use(offset, false);
            onDone();
          }}
        >
          {t('Use this part')}
        </Button>
      </div>
    </EditorDialog>
  );
};

export default SongPartDialog;
