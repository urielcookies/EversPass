import { useRef, type PointerEvent } from 'react';
import { clamp } from 'lodash-es';
import { usePageText } from '@/i18n/usePageText';
import type { Wheel } from '@/lib/videoEditor/types';

interface ColorWheelProps {
  label: string;
  value: Wheel | undefined;
  onChange: (value: Wheel | undefined) => void;
  onDone: () => void;
}

const THIRD = (Math.PI * 2) / 3;
const NEUTRAL: Wheel = [0, 0, 0];
/** Colors at the edge of the circle are this strong. */
const REACH = 0.5;
const KEY_STEP = 0.02;

const toPlace = ([red, green, blue]: Wheel) => {
  const level = (red + green + blue) / 3;
  return {
    level,
    x: ((2 / 3) * (red + green * Math.cos(THIRD) + blue * Math.cos(2 * THIRD))) / REACH,
    y: ((2 / 3) * (green * Math.sin(THIRD) + blue * Math.sin(2 * THIRD))) / REACH,
  };
};

const toWheel = (x: number, y: number, level: number): Wheel => {
  const at = (angle: number) => level + (x * Math.cos(angle) + y * Math.sin(angle)) * REACH;
  return [at(0), at(THIRD), at(2 * THIRD)];
};

/** Adds a color to the dark, middle or bright parts. The slider under it makes them darker or brighter. */
const ColorWheel = ({ label, value = NEUTRAL, onChange, onDone }: ColorWheelProps) => {
  const { t } = usePageText();
  const circleRef = useRef<HTMLDivElement>(null);
  const { x, y, level } = toPlace(value);

  const save = (nextX: number, nextY: number, nextLevel: number) => {
    const far = Math.max(1, Math.hypot(nextX, nextY));
    onChange(toWheel(nextX / far, nextY / far, clamp(nextLevel, -1, 1)));
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const box = circleRef.current?.getBoundingClientRect();
    if (box && event.currentTarget.hasPointerCapture(event.pointerId)) {
      save(((event.clientX - box.x) / box.width) * 2 - 1, 1 - ((event.clientY - box.y) / box.height) * 2, level);
    }
  };
  const reset = () => {
    onChange(undefined);
    onDone();
  };

  return (
    <div className="min-w-0 text-center">
      <div
        ref={circleRef}
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuenow={Math.round(Math.hypot(x, y) * 100)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuetext={t('{amount}% color', { amount: Math.round(Math.hypot(x, y) * 100) })}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          move(event);
        }}
        onPointerMove={move}
        onPointerUp={onDone}
        onDoubleClick={reset}
        onKeyDown={(event) => {
          const steps: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
          const step = steps[event.key];
          if (step) {
            event.preventDefault();
            save(x + step[0] * KEY_STEP, y + step[1] * KEY_STEP, level);
          }
        }}
        onKeyUp={onDone}
        className="relative mx-auto aspect-square w-full max-w-[6.5rem] cursor-crosshair touch-none rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
        style={{ background: 'radial-gradient(circle, #8b8f94 0%, #8b8f94cc 18%, transparent 72%), conic-gradient(from 90deg, #d44, #c4c, #45d, #3bc, #3b5, #cb3, #d44)' }}
      >
        <span
          aria-hidden
          className="absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-slate-950 shadow"
          style={{ left: `${50 + x * 50}%`, top: `${50 - y * 50}%` }}
        />
      </div>
      <input
        type="range"
        aria-label={t('Brightness of {name}', { name: label })}
        min={-1}
        max={1}
        step={0.01}
        value={level}
        onChange={(event) => onChange(toWheel(x, y, Number(event.target.value)))}
        onPointerUp={onDone}
        onKeyUp={onDone}
        onDoubleClick={reset}
        className="mt-1.5 h-5 w-full cursor-pointer accent-sky-600 dark:accent-sky-300"
      />
      <p className="truncate text-xs">{label}</p>
    </div>
  );
};

export default ColorWheel;
