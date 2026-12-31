import { useId, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react';
import { clamp } from 'lodash-es';
import { useFingerSlide } from '@/components/VideoEditor/controls';
import Dial from '@/components/VideoEditor/Dial';
import { useMediaQuery } from '@/components/VideoEditor/useMediaQuery';
import { usePageText } from '@/i18n/usePageText';
import type { SliderConfig } from '@/lib/editor/types';
import { cn } from '@/lib/utils';

interface AdjustmentValueProps {
  config: Omit<SliderConfig, 'key'> & { key: string };
  value: number;
  /** Replaces the label for screen readers, when the label alone is not clear. */
  name?: string;
  /** Moving it would change nothing right now. */
  isDisabled?: boolean;
  onChange: (value: number) => void;
  className?: string;
}

interface AdjustmentSliderProps extends Omit<AdjustmentValueProps, 'className'> {
  /** Only the slider, thicker for fingers, for places that show the label and value themselves. */
  isBare?: boolean;
  /** Where a double click goes back to. */
  usual?: number;
  /** Stays a dial on every screen, for settings where the smallest steps matter. */
  isAlwaysDial?: boolean;
}

interface DragAnchor {
  raw: number;
  value: number;
  speed: number;
}

const FINE_SPEED = 0.1;

export const formatValue = (value: number, { min, step }: Pick<SliderConfig, 'min' | 'step'>): string => {
  const text = step < 1 ? value.toFixed(2) : String(Math.round(value));
  return min < 0 && Number(text) > 0 ? `+${text}` : text;
};

const roundToStep = (value: number, step: number): number =>
  Number((Math.round(value / step) * step).toFixed(2));

/** The number, which can be clicked to type a new one. */
export const AdjustmentValue = ({ config, value, name, isDisabled = false, onChange, className }: AdjustmentValueProps) => {
  const { t } = usePageText('editor');
  const { label, min, max, step } = config;
  const [draft, setDraft] = useState<string | null>(null);

  const commitDraft = () => {
    const typed = draft?.trim().replace(',', '.');
    setDraft(null);
    if (typed && Number.isFinite(Number(typed))) {
      onChange(clamp(roundToStep(Number(typed), step), min, max));
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      commitDraft();
    } else if (event.key === 'Escape') {
      setDraft(null);
    }
  };

  return (
    <input
      type="text"
      value={draft ?? formatValue(value, config)}
      disabled={isDisabled}
      aria-label={t('{name} value', { name: name ?? t(label) })}
      onFocus={(event) => {
        setDraft(formatValue(value, config));
        event.target.select();
      }}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commitDraft}
      onKeyDown={handleKeyDown}
      className={cn(
        'rounded bg-transparent py-0.5 tabular-nums disabled:pointer-events-none disabled:opacity-40 hover:bg-slate-100 focus:bg-slate-100 focus:outline-none focus:ring-1 focus:ring-sky-500 dark:hover:bg-slate-800 dark:focus:bg-slate-800',
        className,
      )}
    />
  );
};

const thumbClass =
  '[&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-white [&::-moz-range-thumb]:bg-slate-900 dark:[&::-moz-range-thumb]:border-slate-950 dark:[&::-moz-range-thumb]:bg-slate-50 [&::-moz-range-track]:bg-transparent [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-solid [&::-webkit-slider-thumb]:border-white [&::-webkit-slider-thumb]:bg-slate-900 dark:[&::-webkit-slider-thumb]:border-slate-950 dark:[&::-webkit-slider-thumb]:bg-slate-50 focus-visible:[&::-webkit-slider-thumb]:ring-2 focus-visible:[&::-webkit-slider-thumb]:ring-sky-500';
const smallThumbClass =
  '[&::-moz-range-thumb]:h-4 [&::-moz-range-thumb]:w-4 [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:w-4 [@media(pointer:coarse)]:[&::-moz-range-thumb]:h-6 [@media(pointer:coarse)]:[&::-moz-range-thumb]:w-6 [@media(pointer:coarse)]:[&::-webkit-slider-thumb]:h-6 [@media(pointer:coarse)]:[&::-webkit-slider-thumb]:w-6';
const largeThumbClass =
  '[&::-moz-range-thumb]:h-7 [&::-moz-range-thumb]:w-7 [&::-webkit-slider-thumb]:h-7 [&::-webkit-slider-thumb]:w-7';

interface BarProps extends Omit<AdjustmentSliderProps, 'isAlwaysDial'> {
  /** For a label that belongs to it. */
  inputId?: string;
  /** What a screen reader says instead of the bare number. */
  text?: string;
}

/** The whole range fits on it, so one move goes from nothing to full. */
export const Bar = ({
  config,
  value,
  name,
  isDisabled = false,
  onChange,
  isBare = false,
  usual = 0,
  inputId,
  text,
}: BarProps) => {
  const { t } = usePageText('editor');
  const { key, label, min, max, step, track } = config;

  const isShiftHeldRef = useRef(false);
  const rawRef = useRef(value);
  const anchorRef = useRef<DragAnchor | null>(null);
  const startValueRef = useRef(value);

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
  const finger = useFingerSlide(value, handleSlide);

  const toPlace = (of: number): number => ((of - min) / (max - min)) * 100;
  const zero = toPlace(clamp(0, min, max));
  const place = toPlace(value);

  return (
    <div className={cn('relative', isBare ? 'h-11' : 'h-8 [@media(pointer:coarse)]:h-10', isDisabled && 'opacity-40')}>
      {/* Inset by half the thumb, so the fill always ends under its center. */}
      <div
        className={cn('pointer-events-none absolute top-1/2 -translate-y-1/2', isBare ? 'inset-x-3.5' : 'inset-x-2 [@media(pointer:coarse)]:inset-x-3')}
      >
        <div
          className={cn('-mx-2 h-[5px] rounded-full', !track && 'bg-slate-300 dark:bg-slate-700')}
          style={{ background: track }}
        />
        {!track && (
          <div
            className={cn('absolute inset-y-0 bg-sky-600 dark:bg-sky-300', min >= 0 && '-ml-2 rounded-l-full pl-2')}
            style={{ left: `${Math.min(zero, place)}%`, width: `${Math.abs(place - zero)}%` }}
          />
        )}
        {min < 0 && (
          <div
            className="absolute -inset-y-1 w-px -translate-x-1/2 bg-slate-500"
            style={{ left: `${zero}%` }}
          />
        )}
      </div>
      <input
        id={inputId}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={isDisabled}
        aria-label={name ?? t(label)}
        aria-valuetext={text}
        data-slider={key}
        title={t('Double-click to reset. Hold Shift for fine control.')}
        onPointerDown={(event) => {
          startValueRef.current = value;
          startDrag(event.shiftKey);
          finger.onPointerDown(event);
        }}
        // The finger was scrolling the panel, not sliding
        onPointerCancel={(event) => {
          finger.onPointerCancel(event);
          onChange(startValueRef.current);
        }}
        onPointerMove={(event) => {
          isShiftHeldRef.current = event.shiftKey;
          finger.onPointerMove(event);
        }}
        onPointerUp={finger.onPointerUp}
        onKeyDown={() => startDrag(false)}
        onChange={finger.onChange}
        onDoubleClick={() => onChange(usual)}
        className={cn(
          'absolute inset-0 h-full w-full cursor-pointer disabled:pointer-events-none touch-pan-y appearance-none bg-transparent focus:outline-none',
          thumbClass,
          isBare ? largeThumbClass : smallThumbClass,
        )}
      />
    </div>
  );
};

/** The undo step begins when it's pressed, so nothing has to happen when it stops. */
const noStep = () => undefined;

const AdjustmentSlider = (props: AdjustmentSliderProps) => {
  const { isAlwaysDial = false, ...barProps } = props;
  const { config, value, name, isDisabled = false, onChange, isBare = false, usual = 0 } = barProps;
  const { t } = usePageText('editor');
  const { label, min, max, step, track } = config;
  const inputId = useId();
  const isWide = useMediaQuery('(min-width: 1024px)');
  // A dial has room for small steps on a small screen. A bar gets from one end to the other in one move.
  const isBar = !isAlwaysDial && (isWide || min >= 0 || track !== undefined);

  const slider = isBar ? (
    <Bar {...barProps} inputId={inputId} />
  ) : (
    <Dial
      id={inputId}
      label={name ?? t(label)}
      text={formatValue(value, config)}
      value={value}
      min={min}
      max={max}
      step={step}
      usual={usual}
      onChange={onChange}
      onDone={noStep}
      className={cn('h-8 lg:[@media(pointer:coarse)]:h-10', isBare && 'h-11 [@media(pointer:coarse)]:h-11')}
    />
  );

  if (isBare) {
    return slider;
  }
  // Side by side leaves a tablet's finger too little to slide, so there the slider gets its own row.
  return (
    <div className="grid grid-cols-[5.5rem_minmax(0,1fr)_3rem] items-center gap-x-2 lg:[@media(pointer:coarse)]:grid-cols-[minmax(0,1fr)_3.5rem] lg:[@media(pointer:coarse)]:pt-1">
      <label
        htmlFor={inputId}
        onDoubleClick={() => !isDisabled && onChange(usual)}
        className={cn('line-clamp-2 select-none text-sm leading-tight text-slate-600 dark:text-slate-300', isDisabled && 'opacity-40')}
      >
        {t(label)}
      </label>
      <div className="lg:[@media(pointer:coarse)]:order-last lg:[@media(pointer:coarse)]:col-span-2">{slider}</div>
      <AdjustmentValue
        config={config}
        value={value}
        name={name}
        isDisabled={isDisabled}
        onChange={onChange}
        className={cn(
          'w-full px-1 text-right text-base lg:text-sm',
          value === 0 ? 'text-slate-500 dark:text-slate-400' : 'font-medium text-slate-900 dark:text-slate-50',
        )}
      />
    </div>
  );
};

export default AdjustmentSlider;
