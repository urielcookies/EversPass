import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { clamp, round } from 'lodash-es';
import { prefersLessMotion } from '@/lib/preferences';
import { cn } from '@/lib/utils';

export interface DialProps {
  /** For a label that belongs to it. */
  id?: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  /** Where a double click goes back to, and where the bright ticks begin. */
  usual: number;
  /** What a screen reader says instead of the bare number. */
  text?: string;
  onChange: (value: number) => void;
  /** Someone let go and it stopped rolling, so everything since then is one step. */
  onDone: () => void;
  className?: string;
}

/** Between two ticks, in pixels. */
const GAP = 7;
/** Every tenth one is longer. */
const LONG = 10;
/** The ruler is this wide, with the line in its middle. Wider than any panel, in pixels. */
const WIDTH = 2400;
/** A finger that goes this far sideways is turning it, and up or down it's scrolling. In pixels. */
const START = { touch: 8, mouse: 2 };
/** A flick rolls on when it's faster than this, and stops when it's slower. In pixels per millisecond. */
const FLICK = 0.25;
const SLOWEST = 0.03;
const FASTEST = 4;
/** The longer, the further it rolls. In milliseconds. */
const ROLL = 260;
/** Only what a finger did in the last moment counts as a flick. In milliseconds. */
const LATEST = 80;

interface Turn {
  pointerId: number;
  x: number;
  y: number;
  way: 'turning' | 'scrolling' | null;
  /** The tick under the line when it began. */
  from: number;
  startValue: number;
  trail: { x: number; time: number }[];
}

/** Ends a step once the last value has arrived, because some only save what they were given before. */
export const useDone = (onDone: () => void): (() => void) => {
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (count > 0) {
      doneRef.current();
    }
  }, [count]);
  return () => setCount((current) => current + 1);
};

const toTicks = (color: string): string => `linear-gradient(to right, ${color} 1.5px, transparent 1.5px)`;

/** A ruler that moves under a line. It's a slider for keys and screen readers. */
const Dial = ({ id, label, value, min, max, step, usual, text, onChange, onDone, className }: DialProps) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const turnRef = useRef<Turn | null>(null);
  const rollRef = useRef<number | null>(null);
  /** What this dial said last. Another value came from somewhere else, like Undo. */
  const sentRef = useRef(value);
  const latestRef = useRef({ onChange, onDone });
  latestRef.current = { onChange, onDone };
  const finish = useDone(onDone);
  /** Between two ticks while it moves, so it goes along with the finger. */
  const [loose, setLoose] = useState<number | null>(null);

  const last = (max - min) / step;
  const toTick = (of: number) => (clamp(of, min, max) - min) / step;
  const toValue = (tick: number) => (tick >= last ? max : round(min + Math.round(tick) * step, 6));
  const shown = loose ?? toTick(value);

  const go = (tick: number) => {
    const next = clamp(tick, 0, last);
    setLoose(next);
    const nextValue = toValue(next);
    if (nextValue !== sentRef.current) {
      sentRef.current = nextValue;
      latestRef.current.onChange(nextValue);
    }
    return next;
  };
  const settle = () => {
    rollRef.current = null;
    setLoose(null);
    finish();
  };
  const stopRolling = () => {
    if (rollRef.current !== null) {
      cancelAnimationFrame(rollRef.current);
      rollRef.current = null;
    }
  };
  // Whatever someone does next, like Undo, is about the number they see
  const isRolling = loose !== null;
  useEffect(() => {
    if (!isRolling) {
      return undefined;
    }
    const stop = (event: Event) => {
      if (rollRef.current !== null && !inputRef.current?.parentElement?.contains(event.target as Node)) {
        stopRolling();
        settle();
      }
    };
    const names = ['pointerdown', 'keydown'] as const;
    names.forEach((name) => window.addEventListener(name, stop, true));
    return () => names.forEach((name) => window.removeEventListener(name, stop, true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRolling]);
  // The panel can close while it still rolls
  useEffect(
    () => () => {
      if (rollRef.current !== null) {
        cancelAnimationFrame(rollRef.current);
        latestRef.current.onDone();
      }
    },
    [],
  );

  const roll = (from: number, speed: number) => {
    let [tick, pace, before] = [from, speed, performance.now()];
    const next = (now: number) => {
      const passed = Math.min(50, now - before);
      before = now;
      const wanted = tick - (pace * passed) / GAP;
      tick = go(wanted);
      pace *= Math.exp(-passed / ROLL);
      if (tick !== wanted || Math.abs(pace) < SLOWEST) {
        settle();
        return;
      }
      rollRef.current = requestAnimationFrame(next);
    };
    rollRef.current = requestAnimationFrame(next);
  };

  const press = (event: PointerEvent<HTMLElement>) => {
    if (turnRef.current || (event.pointerType === 'mouse' && event.button !== 0)) {
      return;
    }
    // A mouse would also select text
    event.preventDefault();
    inputRef.current?.focus({ preventScroll: true });
    const wasRolling = rollRef.current !== null;
    stopRolling();
    if (!wasRolling) {
      sentRef.current = value;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    turnRef.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      way: wasRolling ? 'turning' : null,
      from: shown,
      startValue: value,
      trail: [{ x: event.clientX, time: event.timeStamp }],
    };
  };
  const move = (event: PointerEvent<HTMLElement>) => {
    const turn = turnRef.current;
    if (turn?.pointerId !== event.pointerId || turn.way === 'scrolling') {
      return;
    }
    if (!turn.way) {
      const start = event.pointerType === 'mouse' ? START.mouse : START.touch;
      const [across, down] = [event.clientX - turn.x, Math.abs(event.clientY - turn.y)];
      if (Math.max(Math.abs(across), down) < start) {
        return;
      }
      if (Math.abs(across) <= down && event.pointerType !== 'mouse') {
        turn.way = 'scrolling';
        return;
      }
      turn.way = 'turning';
      // Without this it would jump by what it took to be sure
      turn.x += Math.sign(across) * Math.min(start, Math.abs(across));
    }
    turn.trail = [...turn.trail.filter(({ time }) => event.timeStamp - time < LATEST), { x: event.clientX, time: event.timeStamp }];
    go(turn.from - (event.clientX - turn.x) / GAP);
  };
  const lift = (event: PointerEvent<HTMLElement>) => {
    const turn = turnRef.current;
    if (turn?.pointerId !== event.pointerId) {
      return;
    }
    turnRef.current = null;
    if (turn.way !== 'turning') {
      return;
    }
    // Between the moves themselves, because a busy phone tells about them late
    const latest = turn.trail[turn.trail.length - 1];
    const first = turn.trail[0];
    const passed = latest.time - first.time;
    const hasRested = event.timeStamp - latest.time > LATEST;
    const speed = hasRested || passed <= 0 ? 0 : clamp((latest.x - first.x) / passed, -FASTEST, FASTEST);
    if (Math.abs(speed) > FLICK && !prefersLessMotion()) {
      roll(clamp(turn.from - (event.clientX - turn.x) / GAP, 0, last), speed);
      return;
    }
    settle();
  };
  const cancel = (event: PointerEvent<HTMLElement>) => {
    const turn = turnRef.current;
    if (turn?.pointerId !== event.pointerId) {
      return;
    }
    turnRef.current = null;
    if (turn.way === 'turning') {
      go(toTick(turn.startValue));
      settle();
    }
  };

  const middle = WIDTH / 2;
  const toPlace = (tick: number) => middle + (tick - shown) * GAP;
  const cut = (from: number, to: number) => `inset(0 ${Math.max(0, WIDTH - toPlace(to) - 1)}px 0 ${Math.max(0, toPlace(from) - 1)}px)`;
  const usualTick = toTick(usual);
  // The long ones count from the usual value, so it's always one of them
  const place = (every: number) => `${toPlace(Math.round(usualTick)) - 0.75 - every * GAP * Math.ceil(middle / GAP / every)}px`;
  const getRuler = (from: number, to: number): CSSProperties => ({
    width: WIDTH,
    marginLeft: -middle,
    backgroundImage: `${toTicks('currentColor')}, ${toTicks('currentColor')}`,
    backgroundRepeat: 'repeat-x',
    backgroundSize: `${GAP * LONG}px 16px, ${GAP}px 9px`,
    backgroundPosition: `${place(LONG)} 50%, ${place(1)} 50%`,
    clipPath: cut(from, to),
  });
  const rulerClass = cn('absolute inset-y-0 left-1/2', loose === null && 'motion-safe:transition-[clip-path,background-position] motion-safe:duration-150');

  return (
    <span
      data-dial
      onPointerDown={press}
      onPointerMove={move}
      onPointerUp={lift}
      onPointerCancel={cancel}
      onDoubleClick={() => {
        stopRolling();
        sentRef.current = usual;
        onChange(usual);
        settle();
      }}
      className={cn(
        'relative block h-7 cursor-ew-resize touch-pan-y select-none overflow-hidden rounded-md has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-sky-500 [@media(pointer:coarse)]:h-9',
        className,
      )}
    >
      <span aria-hidden className="absolute inset-0 [mask-image:linear-gradient(to_right,transparent,black_18%,black_82%,transparent)]">
        <span className={cn(rulerClass, 'text-slate-400 dark:text-slate-600')} style={getRuler(0, last)} />
        <span className={cn(rulerClass, 'text-sky-600 dark:text-sky-300')} style={getRuler(Math.min(usualTick, shown), Math.max(usualTick, shown))} />
      </span>
      <span aria-hidden className="absolute left-1/2 top-1/2 h-[22px] w-[3px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-slate-950 dark:bg-white" />
      <input
        ref={inputRef}
        id={id}
        type="range"
        aria-label={label}
        aria-valuetext={text}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => {
          stopRolling();
          setLoose(null);
          sentRef.current = event.target.valueAsNumber;
          onChange(event.target.valueAsNumber);
        }}
        onKeyDown={(event) => {
          // The editor would go to the next picture of the video with them
          if (event.key.startsWith('Arrow') && !event.metaKey && !event.ctrlKey && !event.altKey) {
            event.stopPropagation();
          }
        }}
        onKeyUp={onDone}
        // Fingers and the mouse turn the ruler. This is for everything else
        className="pointer-events-none absolute inset-0 m-0 h-full w-full opacity-0"
      />
    </span>
  );
};

export default Dial;
