import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type PointerEvent, type Ref } from 'react';
import { clamp } from 'lodash-es';
import { ArrowRightToLine, AudioLines, Pause, Play, Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { findFileRate } from '@/lib/videoEditor/frameRates';
import type { OpenMedia } from '@/lib/videoEditor/media';
import { createPainter } from '@/lib/videoEditor/painter';
import { Player } from '@/lib/videoEditor/player';
import { findStripCell } from '@/lib/videoEditor/strips';
import { addMedia, createTimeline, getLength, MIN_DURATION, updateClip, type FilePart } from '@/lib/videoEditor/timeline';
import { SHAPE_RATIOS, TICKS_PER_SECOND, toSeconds, type Media, type Timeline } from '@/lib/videoEditor/types';
import { cn } from '@/lib/utils';
import ClipPicture from './ClipPicture';
import { formatFrames } from './formatTime';

const FASTEST = 4;
/** Holding one of these down doesn't press it again. */
const PRESSED_ONCE = [' ', 'j', 'k', 'l', 'home', 'end'];

/** The keys that every editing program has for playing. Says whether this was one of them. */
export const pressPlayerKey = (player: Player | null, { key, shiftKey, repeat }: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'repeat'>, frame: number): boolean => {
  const name = key.toLowerCase();
  const rate = player?.getRate() ?? 0;
  const step = shiftKey ? TICKS_PER_SECOND : frame;
  const actions: Record<string, (() => void) | undefined> = {
    ' ': () => player?.toggle(),
    k: () => player?.pause(),
    // Pressing it again goes twice as fast
    l: () => player?.shuttle(rate >= 1 ? Math.min(FASTEST, rate * 2) : 1),
    j: () => player?.shuttle(rate <= -1 ? Math.max(-FASTEST, rate * 2) : -1),
    arrowleft: () => player?.seek(player.getTime() - step),
    arrowright: () => player?.seek(player.getTime() + step),
    home: () => player?.seek(0),
    end: () => player?.seek(Infinity),
  };
  const action = actions[name];
  if (!repeat || !PRESSED_ONCE.includes(name)) {
    action?.();
  }
  return action !== undefined;
};

const LONGEST_SIDE = 1280;
const BAR_HEIGHT = 44;
/** How close to an edge a press moves that edge, in pixels. */
const GRAB = 12;

const PANE_CLASS = 'flex w-[min(24rem,40%)] shrink-0 flex-col border-l border-slate-200 dark:border-slate-800';

/** Keeps the place, so the files don't move away under a double click. */
export const EmptyPreview = () => {
  const { t } = usePageText();
  return (
    <aside className={cn(PANE_CLASS, 'items-center justify-center px-8 text-center text-sm leading-relaxed text-slate-600 dark:text-slate-400')}>
      {t('Click a file to watch it here and choose the good part.')}
    </aside>
  );
};

export interface FilePreviewHandle {
  /** Says whether the key meant something here. */
  pressKey: (event: KeyboardEvent) => boolean;
}

interface FilePreviewProps {
  ref: Ref<FilePreviewHandle>;
  media: Media;
  /** The piece someone chose. Without one, all of the file is meant. */
  part: FilePart | undefined;
  onPart: (part: FilePart | undefined) => void;
  getOpen: (id: string) => OpenMedia | undefined;
  /** The keys work here, and not on the timeline. */
  isActive: boolean;
  onActive: () => void;
  onPlay: () => void;
  onAdd: () => void;
  onAddAtHead: () => void;
  onClose: () => void;
}

/** One file by itself, always with all of its picture. */
const makeTimeline = (media: Media): Timeline => {
  const { timeline, ids } = addMedia(createTimeline(media.height > media.width ? 'portrait' : 'landscape'), [media], 0);
  return updateClip(timeline, ids[0], { fit: 'fit' });
};

/** Plays a file from the list, to choose the good part before it goes into the video. */
const FilePreview = ({ ref, media, part, onPart, getOpen, isActive, onActive, onPlay, onAdd, onAddAtHead, onClose }: FilePreviewProps) => {
  const { t } = usePageText();
  const [player, setPlayer] = useState<Player | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [rate, setRate] = useState(30);
  const [barWidth, setBarWidth] = useState(0);
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const clockRef = useRef<HTMLSpanElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLSpanElement>(null);
  const grabRef = useRef<'start' | 'end' | 'time' | null>(null);

  const mediaRef = useRef(media);
  mediaRef.current = media;
  // Its small pictures come later, and it's still the same file then
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const timeline = useMemo(() => makeTimeline(mediaRef.current), [media.id]);
  const length = getLength(timeline);
  const ratio = SHAPE_RATIOS[timeline.shape];
  const frame = TICKS_PER_SECOND / rate;
  const from = part?.offset ?? 0;
  const to = part ? part.offset + part.duration : length;
  const canChoose = media.kind !== 'picture';
  const isGone = !getOpen(media.id);
  const isWaiting = media.isUnreadable === true && !media.copy;

  const lengthRef = useRef(length);
  lengthRef.current = length;
  const rateRef = useRef(rate);
  rateRef.current = rate;
  const showTime = (time: number) => {
    if (clockRef.current) {
      clockRef.current.textContent = formatFrames(time, rateRef.current);
    }
    if (headRef.current) {
      headRef.current.style.left = `${(time / Math.max(1, lengthRef.current)) * 100}%`;
    }
  };
  const showTimeRef = useRef(showTime);
  showTimeRef.current = showTime;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }
    const painter = createPainter(canvas);
    const created = new Player(painter, getOpen, createTimeline('landscape'), {
      onTime: (time) => showTimeRef.current(time),
      onPlayingChange: setIsPlaying,
      onMovingChange: () => undefined,
      findCell: (id, seconds) => (id === mediaRef.current.id ? findStripCell(mediaRef.current, seconds, toSeconds(mediaRef.current.duration)) : null),
      onHeavy: () => undefined,
    });
    setPlayer(created);
    return () => {
      created.dispose();
      painter.dispose();
    };
  }, [getOpen]);

  const startRef = useRef(from);
  startRef.current = from;
  useEffect(() => {
    player?.setTimeline(timeline);
    player?.seek(startRef.current);
  }, [player, timeline]);

  // Some clips only show once their copy is there
  useEffect(() => player?.redraw(), [media.copy, player]);

  const onPlayRef = useRef(onPlay);
  onPlayRef.current = onPlay;
  useEffect(() => {
    if (isPlaying) {
      onPlayRef.current();
    }
  }, [isPlaying]);

  useEffect(() => {
    let isCurrent = true;
    void findFileRate(getOpen(media.id)).then((found) => isCurrent && setRate(found));
    return () => {
      isCurrent = false;
    };
  }, [getOpen, media.id]);
  useLayoutEffect(() => showTimeRef.current(player?.getTime() ?? 0), [player, rate]);

  useLayoutEffect(() => {
    const [stage, canvas, bar] = [stageRef.current, canvasRef.current, barRef.current];
    if (!stage || !canvas) {
      return;
    }
    const fit = () => {
      setBarWidth(bar?.clientWidth ?? 0);
      const width = Math.max(1, Math.min(stage.clientWidth, stage.clientHeight * ratio));
      const height = width / ratio;
      Object.assign(canvas.style, { width: `${width}px`, height: `${height}px` });
      const density = Math.min(window.devicePixelRatio || 1, LONGEST_SIDE / Math.max(width, height));
      const next = { width: Math.round(width * density), height: Math.round(height * density) };
      if (canvas.width !== next.width || canvas.height !== next.height) {
        Object.assign(canvas, next);
        player?.redraw();
      }
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [player, ratio]);

  const choose = (start: number, end: number) => {
    const [offset, stop] = [Math.round(clamp(start, 0, length - MIN_DURATION)), Math.round(Math.min(end, length))];
    const isWhole = offset === 0 && stop === length;
    onPart(isWhole ? undefined : { offset, duration: Math.max(MIN_DURATION, stop - offset) });
  };
  // A start after the end means that someone looks for another part
  const startHere = (time: number) => choose(time, time > to - MIN_DURATION ? length : to);
  const endHere = (time: number) => choose(time < from + MIN_DURATION ? 0 : from, Math.max(MIN_DURATION, time));
  const markStart = () => startHere(player?.getTime() ?? 0);
  // The picture that shows is still in it
  const markEnd = () => endHere((player?.getTime() ?? 0) + frame);

  const pressKey = (event: KeyboardEvent): boolean => {
    const key = event.key.toLowerCase();
    if (event.metaKey || event.ctrlKey || event.altKey) {
      return false;
    }
    if (canChoose && (key === 'i' || key === 'o')) {
      (key === 'i' ? markStart : markEnd)();
      return true;
    }
    if (key === 'escape') {
      onClose();
      return true;
    }
    return pressPlayerKey(player, event, frame);
  };
  useImperativeHandle(ref, () => ({ pressKey }));

  const getTicks = (event: PointerEvent) => {
    const { left, width } = barRef.current?.getBoundingClientRect() ?? { left: 0, width: 1 };
    return clamp((event.clientX - left) / width, 0, 1) * length;
  };
  const follow = (event: PointerEvent) => {
    const time = getTicks(event);
    if (grabRef.current === 'start') {
      choose(Math.min(time, to - MIN_DURATION), to);
    } else if (grabRef.current === 'end') {
      choose(from, Math.max(time, from + MIN_DURATION));
    }
    if (grabRef.current) {
      player?.seek(Math.min(time, length - 1));
    }
  };
  const press = (event: PointerEvent<HTMLElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    const near = (GRAB / Math.max(1, barWidth)) * length;
    const time = getTicks(event);
    const [toStart, toEnd] = [Math.abs(time - from), Math.abs(time - to)];
    grabRef.current = canChoose && Math.min(toStart, toEnd) <= near ? (toStart <= toEnd ? 'start' : 'end') : 'time';
    follow(event);
  };

  const [left, right] = [(from / length) * 100, 100 - (to / length) * 100];
  const markButton = (label: string, key: string, onClick: () => void) => (
    <Button variant="ghost" className="h-10 min-w-0 flex-1 gap-1.5 px-2 text-[13px]" onClick={onClick}>
      <span className="truncate">{t(label)}</span>
      <kbd className="font-sans text-xs opacity-60 [@media(hover:none)]:hidden">{key}</kbd>
    </Button>
  );

  return (
    <aside data-file-preview aria-label={media.name} onPointerDownCapture={onActive} className={cn(PANE_CLASS, 'gap-2 p-3')}>
      <div className="flex h-8 shrink-0 items-center gap-2">
        <h2 className="min-w-0 flex-1 truncate text-sm font-bold">{media.name.replace(/\.[^.]+$/, '')}</h2>
        <Button variant="ghost" size="icon" className="-mr-1.5 h-9 w-9 shrink-0" onClick={onClose} aria-label={t('Close')}>
          <X className="!size-[18px]" />
        </Button>
      </div>
      <div ref={stageRef} className={cn('relative flex min-h-16 flex-1 items-center justify-center overflow-hidden rounded-md bg-black', isActive && 'ring-2 ring-amber-500 dark:ring-amber-300')}>
        <canvas ref={canvasRef} aria-label={t('Video preview')} onClick={() => player?.toggle()} className="block shrink-0" />
        {media.kind === 'music' && <AudioLines aria-hidden className="pointer-events-none absolute h-12 w-12 text-slate-400" />}
        {(isGone || isWaiting) && <p className="pointer-events-none absolute px-4 text-center text-sm text-slate-300">{t(isGone ? 'Missing file' : 'This clip is still getting ready.')}</p>}
      </div>
      <div
        ref={barRef}
        data-file-bar
        onPointerDown={press}
        onPointerMove={follow}
        onPointerUp={() => {
          grabRef.current = null;
        }}
        onPointerCancel={() => {
          grabRef.current = null;
        }}
        className="relative shrink-0 cursor-ew-resize touch-none select-none overflow-hidden rounded-md bg-slate-200 dark:bg-slate-800"
        style={{ height: BAR_HEIGHT }}
      >
        {barWidth > 0 && <ClipPicture media={media} offset={0} pixelsPerSecond={barWidth / toSeconds(length)} width={barWidth} height={BAR_HEIGHT} from={0} to={barWidth} isSound={media.kind === 'music'} />}
        {canChoose && (
          <>
            <span aria-hidden className="absolute inset-y-0 left-0 bg-slate-950/65" style={{ width: `${left}%` }} />
            <span aria-hidden className="absolute inset-y-0 right-0 bg-slate-950/65" style={{ width: `${right}%` }} />
            <span aria-hidden className="absolute inset-y-0 rounded-md border-x-[6px] border-y-2 border-amber-500 dark:border-amber-300" style={{ left: `${left}%`, right: `${right}%` }} />
          </>
        )}
        <span ref={headRef} aria-hidden className="absolute inset-y-0 -ml-px w-0.5 bg-red-500" />
      </div>
      <div className="flex shrink-0 items-center">
        {canChoose && markButton('Start here', 'I', markStart)}
        <Button variant="ghost" size="icon" rounded="full" className="mx-auto h-10 w-10 shrink-0" onClick={() => player?.toggle()} aria-label={t(isPlaying ? 'Pause' : 'Play')}>
          {isPlaying ? <Pause className="!size-5 fill-current" /> : <Play className="!size-5 fill-current" />}
        </Button>
        {canChoose && markButton('End here', 'O', markEnd)}
      </div>
      <p className="flex shrink-0 justify-between px-1 text-xs tabular-nums text-slate-600 dark:text-slate-400">
        <span ref={clockRef} className="font-semibold text-slate-950 dark:text-white" />
        <span>{part ? t('{time} chosen', { time: formatFrames(part.duration, rate) }) : canChoose && formatFrames(length, rate)}</span>
      </p>
      <div className="flex shrink-0 gap-2">
        {media.kind !== 'music' && (
          <Button variant="primary-cta" className="h-10 min-w-0 flex-1 px-2 text-[13px]" onClick={onAdd}>
            <Plus />
            <span className="truncate">{t('Add at the end')}</span>
          </Button>
        )}
        <Button variant={media.kind === 'music' ? 'primary-cta' : 'secondary-cta'} className="h-10 min-w-0 flex-1 px-2 text-[13px]" onClick={onAddAtHead}>
          <ArrowRightToLine />
          <span className="truncate">{t('At the red line')}</span>
        </Button>
      </div>
    </aside>
  );
};

export default FilePreview;
