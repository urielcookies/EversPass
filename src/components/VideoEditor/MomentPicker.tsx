import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { clamp } from 'lodash-es';
import { usePageText } from '@/i18n/usePageText';
import { getSpeed } from '@/lib/videoEditor/timeline';
import { toSeconds, toTicks, type Clip, type Media } from '@/lib/videoEditor/types';
import ClipPicture from './ClipPicture';
import { formatTime } from './formatTime';

interface MomentPickerProps {
  clip: Clip;
  media: Media;
  /** Where in the file the clip begins now, in ticks. */
  onChange: (offset: number) => void;
  onDone: () => void;
}

const HEIGHT = 44;
/** A short clip of a long file still needs something to hold on to. */
const NARROWEST = 14;

/** The whole file, with a frame around the part that shows. The clip keeps its length and its place. */
const MomentPicker = ({ clip, media, onChange, onDone }: MomentPickerProps) => {
  const { t } = usePageText();
  const boxRef = useRef<HTMLDivElement>(null);
  const grabRef = useRef<number | null>(null);
  const [width, setWidth] = useState(0);
  const seconds = toSeconds(media.duration);
  const length = Math.min(seconds, toSeconds(clip.duration) * getSpeed(clip));
  const offset = toSeconds(clip.offset);
  const last = Math.max(0, seconds - length);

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

  const move = (next: number) => onChange(toTicks(clamp(next, 0, last)));
  const getSeconds = (event: PointerEvent) => {
    const { left, width: wide } = boxRef.current?.getBoundingClientRect() ?? { left: 0, width: 1 };
    return ((event.clientX - left) / wide) * seconds;
  };
  const press = (event: PointerEvent<HTMLElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    const at = getSeconds(event);
    const slack = (NARROWEST / Math.max(1, width)) * seconds;
    const isInside = at >= offset - slack && at <= offset + length + slack;
    grabRef.current = isInside ? at - offset : length / 2;
    if (!isInside) {
      move(at - grabRef.current);
    }
  };
  const drag = (event: PointerEvent<HTMLElement>) => {
    if (grabRef.current !== null) {
      move(getSeconds(event) - grabRef.current);
    }
  };
  const lift = () => {
    if (grabRef.current !== null) {
      grabRef.current = null;
      onDone();
    }
  };
  const pressKey = (event: KeyboardEvent) => {
    const way = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
    if (way !== 0) {
      event.preventDefault();
      event.stopPropagation();
      move(offset + way * (event.shiftKey ? 1 : 0.1));
      onDone();
    }
  };

  const shown = Math.max(NARROWEST, (length / seconds) * width);
  const left = clamp((offset / seconds) * width - (shown - (length / seconds) * width) / 2, 0, Math.max(0, width - shown));
  return (
    <div
      ref={boxRef}
      role="slider"
      tabIndex={0}
      aria-label={t('Where the clip begins in its file')}
      aria-valuemin={0}
      aria-valuemax={Math.round(last * 10) / 10}
      aria-valuenow={Math.round(offset * 10) / 10}
      aria-valuetext={formatTime(clip.offset)}
      onPointerDown={press}
      onPointerMove={drag}
      onPointerUp={lift}
      onPointerCancel={lift}
      onKeyDown={pressKey}
      className="relative w-full cursor-grab touch-none select-none overflow-hidden rounded-md bg-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 active:cursor-grabbing dark:bg-slate-800"
      style={{ height: HEIGHT }}
    >
      {width > 0 && <ClipPicture media={media} offset={0} pixelsPerSecond={width / seconds} width={width} height={HEIGHT} from={0} to={width} />}
      <span aria-hidden className="absolute inset-y-0 left-0 bg-slate-950/60" style={{ width: left }} />
      <span aria-hidden className="absolute inset-y-0 right-0 bg-slate-950/60" style={{ left: left + shown }} />
      <span aria-hidden className="absolute inset-y-0 rounded-md border-2 border-amber-400" style={{ left, width: shown }} />
      <span className="pointer-events-none absolute bottom-0.5 right-1 rounded-[3px] bg-slate-950/70 px-1 text-[11px] font-semibold tabular-nums text-white">{formatTime(media.duration)}</span>
    </div>
  );
};

export default MomentPicker;
