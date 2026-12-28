import type { KeyboardEvent } from 'react';
import { clamp } from 'lodash-es';
import { usePageText } from '@/i18n/usePageText';
import { getSpan } from '@/lib/videoEditor/timeline';
import { toSeconds, toTicks, type Clip, type Media } from '@/lib/videoEditor/types';
import ClipPicture from './ClipPicture';
import { formatTime } from './formatTime';
import { PartFrameCover, usePartFrame } from './SongPartFrame';

interface ClipPartFrameProps {
  clip: Clip;
  media: Media;
  /** One step longer or shorter, and how long it can be. All in ticks. */
  step: number;
  shortest: number;
  longest: number;
  onPause: () => void;
  /** Where in the file the clip begins now, in ticks. */
  onMoment: (offset: number) => void;
  onMomentDone: () => void;
  /** Two fingers made it longer or shorter. */
  onLength: (duration: number, offset: number) => void;
}

const HEIGHT = 48;

/** The frame stays, and the clip moves under it, like the song does. */
const ClipPartFrame = ({ clip, media, step, shortest, longest, onPause, onMoment, onMomentDone, onLength }: ClipPartFrameProps) => {
  const { t } = usePageText();
  const seconds = toSeconds(media.duration);
  const offset = toSeconds(clip.offset);
  /** A faster clip shows more of its file in the same time. */
  const speed = getSpan(clip) / clip.duration;
  const toFile = (ticks: number) => toSeconds(ticks) * speed;
  const { boxRef, width, frame, side, perSecond, place, setPlace, pinched, length, last, handlers } = usePartFrame({
    seconds,
    offset,
    length: clamp(toFile(clip.duration), 0.01, seconds),
    fitLength: (wanted) => {
      const steps = Math.round((toTicks(wanted / speed) - clip.duration) / step);
      return Math.min(seconds, toFile(clamp(clip.duration + steps * step, shortest, longest)));
    },
    onPause,
    onMove: (next) => onMoment(toTicks(next)),
    onDrop: onMomentDone,
    onLength: (next, from) => onLength(toTicks(next / speed), toTicks(from)),
  });

  const pressKey = (event: KeyboardEvent) => {
    const way = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
    if (way !== 0) {
      event.preventDefault();
      event.stopPropagation();
      const next = clamp(place + way * (event.shiftKey ? 1 : 0.1), 0, last);
      setPlace(next);
      onMoment(toTicks(next));
      onMomentDone();
    }
  };

  const from = place * perSecond - side;
  return (
    <div
      ref={boxRef}
      role="slider"
      tabIndex={0}
      aria-label={t('Where the clip begins in its file')}
      aria-valuemin={0}
      aria-valuemax={Math.round(last * 10) / 10}
      aria-valuenow={Math.round(place * 10) / 10}
      aria-valuetext={formatTime(toTicks(place))}
      {...handlers}
      onKeyDown={pressKey}
      className="relative w-full cursor-grab touch-none select-none overflow-hidden rounded-md bg-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 active:cursor-grabbing dark:bg-slate-800"
      style={{ height: HEIGHT }}
    >
      {width > 0 && (
        <div className="absolute inset-y-0 left-0 will-change-transform" style={{ transform: `translateX(${-from}px)` }}>
          <ClipPicture media={media} offset={0} pixelsPerSecond={perSecond} width={seconds * perSecond} height={HEIGHT} from={from} to={from + width} />
        </div>
      )}
      <PartFrameCover side={side} frame={frame} pinched={pinched === null ? null : pinched / speed} />
      {last > 0 && (
        <span aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-1 bg-slate-950/60">
          <span className="absolute inset-y-0 rounded-full bg-white" style={{ left: `${(place / seconds) * 100}%`, width: `${(length / seconds) * 100}%`, minWidth: 4 }} />
        </span>
      )}
    </div>
  );
};

export default ClipPartFrame;
