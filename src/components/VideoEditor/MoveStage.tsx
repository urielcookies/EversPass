import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { usePageText } from '@/i18n/usePageText';
import { cn } from '@/lib/utils';

export interface Spot {
  x: number;
  y: number;
}

export interface StageNumber {
  label: string;
  text: string;
  /** It stuck to the middle, or to straight. */
  isStuck?: boolean;
}

interface MoveStageProps {
  /** Something moves right now. */
  isOn: boolean;
  /** The frame of the video. */
  frameRef: RefObject<HTMLElement | null>;
  /** The corners of what moves, as parts of the frame. */
  corners: Spot[] | null;
  numbers: StageNumber[];
  /** A line around it inside the frame, for what has none of its own. */
  hasOutline?: boolean;
}

/** As long as it takes to fade, in milliseconds. */
const FADE = 200;
/** The numbers need this much room at the bottom of the screen, in pixels. */
const NUMBERS = 96;

/** The number of a place, where 0 is the middle. */
const toPlaceNumber = (label: string, value: number, center: string): StageNumber => ({
  label,
  text: value === 0 ? center : String(Math.round(value * 100)),
  isStuck: value === 0,
});

/** While something moves on the video, the tools fade away. What's outside the frame shows in gray, with two numbers below. */
const MoveStage = ({ isOn, frameRef, corners, numbers, hasOutline = false }: MoveStageProps) => {
  const id = useId();
  const [area, setArea] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  /** What showed last, for while it fades. */
  const lastRef = useRef({ corners, numbers });
  if (isOn) {
    lastRef.current = { corners, numbers };
  }

  useLayoutEffect(() => {
    if (isOn && frameRef.current) {
      const { left, top, width, height } = frameRef.current.getBoundingClientRect();
      setArea({ left, top, width, height });
    }
  }, [isOn, frameRef]);
  useEffect(() => {
    if (isOn) {
      return undefined;
    }
    const timer = window.setTimeout(() => setArea(null), FADE);
    return () => window.clearTimeout(timer);
  }, [isOn]);

  if (!area) {
    return null;
  }
  const { left, top, width, height } = area;
  const { corners: shape, numbers: shown } = lastRef.current;
  const hole = `M${left} ${top}h${width}v${height}h${-width}Z`;
  const outside = `M-9999 -9999H19999V19999H-9999Z${hole}`;
  const points = shape?.map(({ x, y }) => `${left + x * width},${top + y * height}`).join(' ');
  const below = top + height;
  const place = Math.min(window.innerHeight - NUMBERS, below + Math.max(12, (window.innerHeight - below) * 0.3));
  return createPortal(
    <div
      aria-hidden
      data-move-stage={isOn ? 'on' : 'leaving'}
      className={cn('pointer-events-none fixed inset-0 z-[60] select-none duration-200', isOn ? 'motion-safe:animate-in motion-safe:fade-in' : 'animate-out fade-out fill-mode-forwards')}
    >
      <svg className="absolute inset-0 h-full w-full">
        <clipPath id={`${id}-outside`}>
          <path d={outside} clipRule="evenodd" />
        </clipPath>
        <clipPath id={`${id}-inside`}>
          <path d={hole} />
        </clipPath>
        <path d={outside} fillRule="evenodd" className="fill-white/90 dark:fill-slate-950/90" />
        {points && <polygon data-ghost points={points} clipPath={`url(#${id}-outside)`} className="fill-slate-400/80 dark:fill-slate-600/80" />}
        {points && hasOutline && <polygon points={points} clipPath={`url(#${id}-inside)`} className="fill-none stroke-white" strokeWidth={3} strokeLinejoin="round" />}
      </svg>
      <div className="absolute flex w-[min(22rem,92vw)] -translate-x-1/2 justify-between text-center text-slate-950 dark:text-slate-50" style={{ left: left + width / 2, top: place }}>
        {shown.map(({ label, text, isStuck }) => (
          <div key={label} className="w-1/2">
            <p className="text-sm font-medium">{label}</p>
            <p className={cn('text-3xl font-light tabular-nums', isStuck && 'text-amber-700 dark:text-amber-300')}>{text}</p>
          </div>
        ))}
      </div>
    </div>,
    frameRef.current?.closest('.video-layout') ?? document.body,
  );
};

/** The two numbers for moving something, and the two for changing its size and turning it. */
export const useStageNumbers = () => {
  const { t } = usePageText();
  return {
    getPlace: (x: number, y: number): StageNumber[] => [toPlaceNumber(t('X position'), x, t('Center')), toPlaceNumber(t('Y position'), y, t('Center'))],
    getShape: (size: number, turn: number): StageNumber[] => [
      { label: t('Size'), text: `${Math.round(size * 100)}%` },
      { label: t('Rotation'), text: `${Math.round(turn)}°`, isStuck: turn === 0 },
    ],
  };
};

export default MoveStage;
