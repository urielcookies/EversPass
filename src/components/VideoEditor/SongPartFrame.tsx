import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { clamp } from 'lodash-es';
import { usePageText } from '@/i18n/usePageText';
import { findSpots, getBars, getOutline, snapToBar } from '@/lib/videoEditor/songPart';
import { toSeconds, toTicks, type Media } from '@/lib/videoEditor/types';
import { Chips } from './controls';
import { formatTime } from './formatTime';

interface SongPartFrameProps {
  song: Media;
  /** Where in the song it begins, and how much of it the video needs. Both in seconds. */
  offset: number;
  length: number;
  /** The shortest and longest the video can be, in seconds. */
  shortest: number;
  longest: number;
  onPause: () => void;
  onChange: (offset: number) => void;
  /** Two fingers made it longer or shorter. */
  onLength: (length: number, offset: number) => void;
}

/** How much of the width the frame takes. The rest shows what comes before and after. */
const FRAME_PART = 0.6;
const BAR_WIDTH = 5;
const MOST_BARS = 1500;
const LENGTH_STEP = 0.5;
/** In seconds. */
const SAME_PLACE = 3;
/** Fingers this close would change it far too fast. */
const MIN_DISTANCE = 24;

/** Two fingers, as they began. */
interface Pinch {
  distance: number;
  length: number;
  /** The moment that is between them. */
  time: number;
}

interface PartFrameOptions {
  /** All of these are in seconds of the file. */
  seconds: number;
  offset: number;
  length: number;
  /** The nearest length that is possible. */
  fitLength: (wanted: number) => number;
  onPause: () => void;
  onMove?: (offset: number) => void;
  /** One finger let go. */
  onDrop: (offset: number, perSecond: number) => void;
  /** Two fingers let go. */
  onLength: (length: number, offset: number, perSecond: number) => void;
}

/** The frame stays and is always as long as the part, so what's in the file moves and stretches under it. */
export const usePartFrame = ({ seconds, offset, length: usual, fitLength, onPause, onMove, onDrop, onLength }: PartFrameOptions) => {
  const boxRef = useRef<HTMLDivElement>(null);
  const grabRef = useRef<{ x: number; from: number } | null>(null);
  const fingersRef = useRef(new Map<number, number>());
  const pinchRef = useRef<Pinch | null>(null);
  const [width, setWidth] = useState(0);
  const [place, setPlace] = useState(offset);
  /** While two fingers change it. */
  const [pinched, setPinched] = useState<number | null>(null);
  useEffect(() => setPlace(offset), [offset]);

  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) {
      return;
    }
    const measure = () => setWidth(box.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, []);

  const length = pinched ?? usual;
  const last = Math.max(0, seconds - length);
  const frame = width * FRAME_PART;
  const side = (width - frame) / 2;
  const perSecond = frame / length;

  const measureFingers = () => {
    const [a, b] = [...fingersRef.current.values()];
    const left = boxRef.current?.getBoundingClientRect().left ?? 0;
    return { distance: Math.max(MIN_DISTANCE, Math.abs(a - b)), middle: (a + b) / 2 - left };
  };
  const press = (event: PointerEvent<HTMLElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    onPause();
    const fingers = fingersRef.current;
    fingers.set(event.pointerId, event.clientX);
    if (fingers.size === 1) {
      grabRef.current = { x: event.clientX, from: place };
    } else if (fingers.size === 2 && perSecond > 0) {
      grabRef.current = null;
      const { distance, middle } = measureFingers();
      pinchRef.current = { distance, length, time: place + (middle - side) / perSecond };
    }
  };
  const drag = (event: PointerEvent<HTMLElement>) => {
    const fingers = fingersRef.current;
    if (fingers.has(event.pointerId)) {
      fingers.set(event.pointerId, event.clientX);
    }
    const pinch = pinchRef.current;
    if (pinch && fingers.size === 2) {
      const { distance, middle } = measureFingers();
      const next = fitLength((pinch.length * pinch.distance) / distance);
      setPinched(next);
      setPlace(clamp(pinch.time - ((middle - side) * next) / frame, 0, Math.max(0, seconds - next)));
      return;
    }
    const grab = grabRef.current;
    if (grab && perSecond > 0) {
      const next = clamp(grab.from - (event.clientX - grab.x) / perSecond, 0, last);
      setPlace(next);
      onMove?.(next);
    }
  };
  const lift = (event: PointerEvent<HTMLElement>) => {
    fingersRef.current.delete(event.pointerId);
    if (pinchRef.current) {
      // The finger that is still there doesn't move anything
      pinchRef.current = null;
      setPinched(null);
      if (pinched !== null && Math.abs(pinched - usual) > 0.01) {
        onLength(pinched, place, perSecond);
      } else {
        setPlace(offset);
      }
      return;
    }
    if (grabRef.current) {
      grabRef.current = null;
      onDrop(place, perSecond);
    }
  };

  return { boxRef, width, frame, side, perSecond, place, setPlace, pinched, length, last, handlers: { onPointerDown: press, onPointerMove: drag, onPointerUp: lift, onPointerCancel: lift } };
};

/** Dims what's outside of the frame, and says how long it is while two fingers change it. */
export const PartFrameCover = ({ side, frame, pinched }: { side: number; frame: number; pinched: number | null }) => {
  const { t } = usePageText();
  return (
    <>
      <span aria-hidden className="absolute inset-y-0 left-0 bg-white/70 dark:bg-slate-950/70" style={{ width: side }} />
      <span aria-hidden className="absolute inset-y-0 right-0 bg-white/70 dark:bg-slate-950/70" style={{ width: side }} />
      <span aria-hidden className="absolute inset-y-0 rounded-md border-2 border-amber-500 dark:border-amber-300" style={{ left: side, width: frame }} />
      {pinched !== null && (
        <span className="absolute inset-0 flex items-center justify-center">
          <span className="rounded-md bg-slate-950/85 px-3 py-1 text-xl font-bold tabular-nums text-white">{t('{count} s', { count: pinched.toFixed(1) })}</span>
        </span>
      )}
    </>
  );
};

/** The frame stays, and the song moves under it. */
const SongPartFrame = ({ song, offset, length: wanted, shortest, longest, onPause, onChange, onLength }: SongPartFrameProps) => {
  const { t } = usePageText();
  const seconds = toSeconds(song.duration);
  const usual = clamp(wanted, Math.min(1, seconds), seconds);
  const bars = useMemo(() => getBars(song), [song]);
  const spots = useMemo(() => findSpots(song, usual), [song, usual]);
  const snap = (time: number, perSecond: number) => snapToBar(time, bars, 12 / Math.max(1, perSecond));
  const { boxRef, width, frame, side, perSecond, place, setPlace, pinched, length, last, handlers } = usePartFrame({
    seconds,
    offset,
    length: usual,
    fitLength: (next) => clamp(Math.round(next / LENGTH_STEP) * LENGTH_STEP, shortest, Math.max(shortest, Math.min(longest, seconds))),
    onPause,
    onDrop: (time, scale) => use(snap(time, scale)),
    onLength: (next, time, scale) => {
      const from = clamp(snap(time, scale), 0, Math.max(0, seconds - next));
      setPlace(from);
      onLength(next, from);
    },
  });
  const songWidth = seconds * perSecond;
  // They only stretch while two fingers move
  const count = clamp(Math.round((seconds * frame) / usual / BAR_WIDTH), 1, MOST_BARS);
  const outline = useMemo(() => getOutline(song.peaks, count), [count, song.peaks]);

  const use = (next: number) => {
    const snapped = clamp(next, 0, last);
    setPlace(snapped);
    onChange(snapped);
  };
  const pressKey = (event: KeyboardEvent) => {
    const step = bars.length > 1 ? bars[1] - bars[0] : 1;
    const way = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
    if (way !== 0) {
      event.preventDefault();
      event.stopPropagation();
      use(snapToBar(place + way * step, bars, step / 2));
    }
  };

  const items = [
    { value: 0, name: t('The beginning') },
    { value: spots.rise, name: t('Where it takes off') },
    { value: spots.loudest, name: t('The loudest part') },
    { value: spots.calm, name: t('The calm part') },
    { value: last, name: t('The ending') },
  ].reduce<{ value: number; name: string }[]>((all, { value, name }) => {
    // Two that are nearly the same place would only be confusing
    const isNew = value !== null && value <= last && all.every((item) => Math.abs(item.value - value) > SAME_PLACE);
    return isNew ? [...all, { value, name }] : all;
  }, []);

  return (
    <div className="space-y-2">
      <div
        ref={boxRef}
        role="slider"
        tabIndex={0}
        aria-label={t('Where the song begins')}
        aria-valuemin={0}
        aria-valuemax={Math.round(last)}
        aria-valuenow={Math.round(place)}
        aria-valuetext={formatTime(toTicks(place))}
        {...handlers}
        onKeyDown={pressKey}
        className="relative h-16 cursor-grab touch-none select-none overflow-hidden rounded-md bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 active:cursor-grabbing dark:bg-slate-900"
      >
        {width > 0 && (
          <svg
            aria-hidden
            viewBox={`0 0 ${count} 100`}
            preserveAspectRatio="none"
            className="absolute inset-y-0 left-0 h-full max-w-none fill-sky-700 will-change-transform dark:fill-sky-300"
            style={{ width: songWidth, transform: `translateX(${side - place * perSecond}px)` }}
          >
            {outline.map((loud, index) => (
              <rect key={index} x={index + 0.2} width={0.6} y={50 - loud * 40 - 2} height={loud * 80 + 4} />
            ))}
          </svg>
        )}
        <PartFrameCover side={side} frame={frame} pinched={pinched} />
      </div>
      <p className="flex justify-between text-sm tabular-nums text-slate-600 dark:text-slate-400">
        <span>{t('From {from} to {to}', { from: formatTime(toTicks(place)), to: formatTime(toTicks(place + length)) })}</span>
        <span>{formatTime(song.duration)}</span>
      </p>
      <p className="hidden text-sm text-slate-600 dark:text-slate-400 [@media(any-pointer:coarse)]:block">{t('Drag to move, pinch to change the length.')}</p>
      {items.length > 1 && <Chips<number> isRow label={t('Good places to begin')} items={items} value={items.find(({ value }) => Math.abs(value - place) < 0.05)?.value} onChange={use} />}
    </div>
  );
};

export default SongPartFrame;
