import { useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react';
import { clamp } from 'lodash-es';
import type { SliderConfig } from '@/lib/editor/types';

interface AdjustmentSliderProps {
  config: Omit<SliderConfig, 'key'> & { key: string };
  value: number;
  onChange: (value: number) => void;
}

interface DragAnchor {
  raw: number;
  value: number;
  speed: number;
}

const FINE_SPEED = 0.1;

const formatValue = (value: number, step: number): string => {
  const text = step < 1 ? value.toFixed(2) : String(Math.round(value));
  return Number(text) > 0 ? `+${text}` : text;
};

const roundToStep = (value: number, step: number): number =>
  Number((Math.round(value / step) * step).toFixed(2));

const AdjustmentSlider = ({ config, value, onChange }: AdjustmentSliderProps) => {
  const { key, label, min, max, step } = config;
  const inputId = `editor-${key}`;

  const [draft, setDraft] = useState<string | null>(null);
  const isShiftHeldRef = useRef(false);
  const rawRef = useRef(value);
  const anchorRef = useRef<DragAnchor | null>(null);

  const startDrag = (isShiftHeld: boolean) => {
    isShiftHeldRef.current = isShiftHeld;
    rawRef.current = value;
    anchorRef.current = null;
  };

  const handleSlide = (event: ChangeEvent<HTMLInputElement>) => {
    const raw = event.target.valueAsNumber;
    const speed = isShiftHeldRef.current ? FINE_SPEED : 1;
    // Re-anchoring when Shift changes keeps the value from jumping back to the pointer.
    if (speed !== (anchorRef.current?.speed ?? 1)) {
      anchorRef.current = { raw: rawRef.current, value, speed };
    }
    rawRef.current = raw;

    const anchor = anchorRef.current;
    const next = anchor ? anchor.value + (raw - anchor.raw) * anchor.speed : raw;
    onChange(clamp(roundToStep(next, step), min, max));
  };

  const commitDraft = () => {
    const typed = draft?.trim().replace(',', '.');
    setDraft(null);
    if (typed && Number.isFinite(Number(typed))) {
      onChange(clamp(roundToStep(Number(typed), step), min, max));
    }
  };

  const handleValueKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      commitDraft();
    } else if (event.key === 'Escape') {
      setDraft(null);
    }
  };

  const zero = ((0 - min) / (max - min)) * 100;
  const position = ((value - min) / (max - min)) * 100;

  return (
    <div>
      <div className="flex items-center justify-between text-sm">
        <label
          htmlFor={inputId}
          onDoubleClick={() => onChange(0)}
          className="select-none text-slate-600 dark:text-slate-300"
        >
          {label}
        </label>
        <input
          type="text"
          value={draft ?? formatValue(value, step)}
          aria-label={`${label} value`}
          onFocus={(event) => {
            setDraft(formatValue(value, step));
            event.target.select();
          }}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commitDraft}
          onKeyDown={handleValueKeyDown}
          className="w-16 rounded bg-transparent px-1 py-0.5 text-right text-base tabular-nums text-slate-900 hover:bg-slate-100 focus:bg-slate-100 focus:outline-none focus:ring-1 focus:ring-sky-500 dark:text-slate-100 dark:hover:bg-slate-800 dark:focus:bg-slate-800 lg:text-sm"
        />
      </div>
      <div className="relative h-6">
        <div className="pointer-events-none absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-slate-300 dark:bg-slate-700" />
        {/* Inset by half the thumb, so the fill always ends under its center. */}
        <div className="pointer-events-none absolute inset-x-2 top-1/2 h-1 -translate-y-1/2">
          <div
            className="absolute inset-y-0 bg-sky-500"
            style={{ left: `${Math.min(zero, position)}%`, width: `${Math.abs(position - zero)}%` }}
          />
          <div
            className="absolute -inset-y-1 w-px -translate-x-1/2 bg-slate-400 dark:bg-slate-500"
            style={{ left: `${zero}%` }}
          />
        </div>
        <input
          id={inputId}
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          title="Double-click to reset. Hold Shift for fine control."
          onPointerDown={(event) => startDrag(event.shiftKey)}
          onPointerMove={(event) => {
            isShiftHeldRef.current = event.shiftKey;
          }}
          onKeyDown={() => startDrag(false)}
          onChange={handleSlide}
          onDoubleClick={() => onChange(0)}
          className="absolute inset-0 h-full w-full cursor-pointer touch-pan-y appearance-none bg-transparent focus:outline-none [&::-moz-range-thumb]:h-4 [&::-moz-range-thumb]:w-4 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-sky-600 [&::-moz-range-thumb]:bg-white [&::-moz-range-track]:bg-transparent [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-solid [&::-webkit-slider-thumb]:border-sky-600 [&::-webkit-slider-thumb]:bg-white focus-visible:[&::-webkit-slider-thumb]:ring-2 focus-visible:[&::-webkit-slider-thumb]:ring-sky-400"
        />
      </div>
    </div>
  );
};

export default AdjustmentSlider;
