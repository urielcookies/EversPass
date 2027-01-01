import { useEffect, useRef, useState, type ChangeEvent, type ComponentProps, type PointerEvent, type ReactNode } from 'react';
import { clamp } from 'lodash-es';
import { RotateCcw, type LucideIcon } from 'lucide-react';
import { usePageText } from '@/i18n/usePageText';
import { cn } from '@/lib/utils';
import Dial, { useDone } from './Dial';
import { getToolColors } from './toolColors';

export interface Tool {
  label: string;
  icon: LucideIcon;
  onClick: () => void;
  isDisabled?: boolean;
  /** Dimmed, but a tap says that it needs internet. */
  needsInternet?: boolean;
  isRed?: boolean;
  isOn?: boolean;
  /** Its values are the ones on top at the right. */
  isShown?: boolean;
  /** It can be dragged to the timeline with a mouse. */
  onDrag?: (isDragging: boolean) => void;
  /** In the list of tools, where that isn't what its button says. */
  name?: string;
}

export const getDragProps = (name: string, onDrag: Tool['onDrag']): Pick<ComponentProps<'button'>, 'draggable' | 'onDragStart' | 'onDragEnd'> =>
  onDrag
    ? {
        draggable: true,
        onDragStart: ({ dataTransfer }) => {
          dataTransfer.effectAllowed = 'copy';
          dataTransfer.setData('text/plain', name);
          onDrag(true);
        },
        onDragEnd: () => onDrag(false),
      }
    : {};

/** A button with its name under it. */
export const ToolButton = ({ label, icon: Icon, onClick, isDisabled, needsInternet, isRed, isOn, isShown, onDrag, className }: Tool & { className?: string }) => {
  const { t } = usePageText();
  const colors = isRed ? undefined : getToolColors(label);
  return (
    <button
      type="button"
      disabled={isDisabled}
      aria-disabled={needsInternet || undefined}
      aria-pressed={isOn}
      aria-current={isShown || undefined}
      onClick={onClick}
      {...getDragProps(t(label), isDisabled ? undefined : onDrag)}
      className={cn(
        'flex shrink-0 flex-col items-center justify-center gap-1 text-center text-[11px] font-medium leading-tight text-slate-700 transition active:scale-95 disabled:pointer-events-none disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500 dark:text-slate-300',
        needsInternet && 'opacity-50',
        isRed && !isDisabled && 'text-red-600 dark:text-red-400',
        isShown && 'rounded-md bg-slate-200 text-slate-950 dark:bg-slate-800 dark:text-white',
        isOn && cn('rounded-md font-semibold', colors ? [colors.icon, colors.on] : 'bg-sky-700/15 text-sky-700 dark:bg-sky-300/20 dark:text-sky-300'),
        className,
      )}
    >
      <Icon className={cn('h-[21px] w-[21px]', colors?.icon)} strokeWidth={1.75} aria-hidden />
      {t(label)}
    </button>
  );
};

interface ChipsProps<T extends string | number | null> {
  label: string;
  items: readonly { value: T; name: string }[];
  value: T | undefined;
  onChange: (value: T) => void;
  /** One row that can be swiped, for phones. Where there's more height, it's several. */
  isRow?: boolean;
}

export const Chips = <T extends string | number | null>({ label, items, value, onChange, isRow }: ChipsProps<T>) => (
  <div role="group" aria-label={label} className={cn('flex gap-1.5', isRow ? 'overflow-x-auto [scrollbar-width:none] [[data-tool-panel]_&]:flex-wrap [[data-tool-panel]_&]:overflow-visible' : 'flex-wrap')}>
    {items.map((item) => (
      <button
        key={String(item.value)}
        type="button"
        aria-pressed={item.value === value}
        onClick={() => onChange(item.value)}
        className={cn(
          'h-9 shrink-0 rounded-md border px-3 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500',
          item.value === value
            ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-950'
            : 'border-slate-200 bg-slate-50 hover:border-slate-400 dark:border-slate-700 dark:bg-slate-900 dark:hover:border-slate-500',
        )}
      >
        {item.name}
      </button>
    ))}
  </div>
);

/** A finger that goes this far sideways is sliding, and up or down it's scrolling. In pixels. */
const SLIDE_START = 8;
/** Its button for fingers, so it keeps up with them. In pixels. */
const THUMB_WIDTH = 24;
/** A tap still changes the slider for this long after the finger is gone. In milliseconds. */
const TAP_LATE = 700;

interface FingerSlide {
  pointerId: number;
  startValue: number;
  /** Where it began, and then where the sliding began. */
  x: number;
  y: number;
  way: 'sliding' | 'scrolling' | null;
}

/** Browsers move a slider to wherever a finger touches it. With this it only follows a finger that goes sideways, from the value it had. A mouse and keys work as always. */
export const useFingerSlide = (value: number, onChange?: (event: ChangeEvent<HTMLInputElement>) => void) => {
  const slideRef = useRef<FingerSlide | null>(null);
  const liftedAtRef = useRef(-Infinity);
  const isOursRef = useRef(false);

  const setValue = (input: HTMLInputElement, next: number) => {
    isOursRef.current = true;
    // React only notices a change that didn't go through `value`
    input.valueAsNumber = next;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    isOursRef.current = false;
  };

  const lift = ({ pointerId, timeStamp }: PointerEvent<HTMLInputElement>) => {
    if (slideRef.current?.pointerId === pointerId) {
      slideRef.current = null;
      liftedAtRef.current = timeStamp;
    }
  };

  return {
    onPointerDown: ({ pointerId, pointerType, clientX, clientY }: PointerEvent<HTMLInputElement>) => {
      if (pointerType === 'mouse') {
        slideRef.current = null;
        liftedAtRef.current = -Infinity;
      } else if (!slideRef.current) {
        slideRef.current = { pointerId, startValue: value, x: clientX, y: clientY, way: null };
      }
    },
    onPointerMove: ({ pointerId, clientX, clientY, currentTarget }: PointerEvent<HTMLInputElement>) => {
      const slide = slideRef.current;
      if (slide?.pointerId !== pointerId || slide.way === 'scrolling') {
        return;
      }
      if (!slide.way) {
        const [across, down] = [Math.abs(clientX - slide.x), Math.abs(clientY - slide.y)];
        if (Math.max(across, down) < SLIDE_START) {
          return;
        }
        slide.way = across > down ? 'sliding' : 'scrolling';
        slide.x = clientX;
        return;
      }
      const [min, max] = [Number(currentTarget.min), Number(currentTarget.max)];
      const moved = (clientX - slide.x) / Math.max(1, currentTarget.clientWidth - THUMB_WIDTH);
      setValue(currentTarget, clamp(slide.startValue + moved * (max - min), min, max));
    },
    onPointerUp: lift,
    onPointerCancel: (event: PointerEvent<HTMLInputElement>) => {
      const slide = slideRef.current;
      if (slide?.pointerId === event.pointerId && slide.way === 'sliding') {
        setValue(event.currentTarget, slide.startValue);
      }
      lift(event);
    },
    onChange: (event: ChangeEvent<HTMLInputElement>) => {
      if (isOursRef.current || (!slideRef.current && event.timeStamp - liftedAtRef.current > TAP_LATE)) {
        onChange?.(event);
      }
    },
  };
};

/** The bar and the button are drawn here, because every browser draws its own differently. */
const RANGE_CLASS =
  'cursor-pointer touch-pan-y appearance-none rounded-full bg-transparent [--bar:theme(colors.slate.300)] [--fill:theme(colors.sky.500)] [--thumb:1rem] focus-visible:outline-none dark:[--bar:theme(colors.slate.700)] [@media(pointer:coarse)]:[--thumb:1.5rem] [&::-moz-range-thumb]:box-border [&::-moz-range-thumb]:h-[--thumb] [&::-moz-range-thumb]:w-[--thumb] [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-solid [&::-moz-range-thumb]:border-white [&::-moz-range-thumb]:bg-slate-900 dark:[&::-moz-range-thumb]:border-slate-950 dark:[&::-moz-range-thumb]:bg-slate-50 [&::-moz-range-track]:bg-transparent [&::-webkit-slider-runnable-track]:bg-transparent [&::-webkit-slider-thumb]:box-border [&::-webkit-slider-thumb]:h-[--thumb] [&::-webkit-slider-thumb]:w-[--thumb] [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-solid [&::-webkit-slider-thumb]:border-white [&::-webkit-slider-thumb]:bg-slate-900 dark:[&::-webkit-slider-thumb]:border-slate-950 dark:[&::-webkit-slider-thumb]:bg-slate-50 focus-visible:[&::-moz-range-thumb]:ring-2 focus-visible:[&::-moz-range-thumb]:ring-sky-500 focus-visible:[&::-webkit-slider-thumb]:ring-2 focus-visible:[&::-webkit-slider-thumb]:ring-sky-500';

type RangeProps = Omit<ComponentProps<'input'>, 'type' | 'value' | 'min' | 'max'> & { value: number; min: number; max: number };

/** Only the slider itself. Its color begins at zero, which is in the middle when it goes both ways. */
export const Range = ({ value, min, max, className, style, onChange, onPointerUp, ...rest }: RangeProps) => {
  const finger = useFingerSlide(value, onChange);
  // The button never leaves the bar, so its middle can't reach the ends
  const toPlace = (of: number) => `calc(var(--thumb) / 2 + (100% - var(--thumb)) * ${(clamp(of, min, max) - min) / (max - min)})`;
  const zero = clamp(0, min, max);
  const [from, to] = [zero === min ? '0%' : toPlace(Math.min(zero, value)), toPlace(Math.max(zero, value))];
  return (
    <input
      {...rest}
      {...finger}
      onPointerUp={(event) => {
        finger.onPointerUp(event);
        onPointerUp?.(event);
      }}
      type="range"
      min={min}
      max={max}
      value={value}
      className={cn(RANGE_CLASS, className)}
      style={{ ...style, background: `linear-gradient(to right, var(--bar) ${from}, var(--fill) ${from}, var(--fill) ${to}, var(--bar) ${to}) center / 100% 3px no-repeat` }}
    />
  );
};

interface TipProps {
  text: string;
  /** Which side of the button it lines up with, for buttons next to the edge of the screen. */
  side?: 'left' | 'middle' | 'right';
  children: ReactNode;
}

const TIP_SIDES = { left: 'left-0', middle: 'left-1/2 -translate-x-1/2', right: 'right-0' };

/** Says what a button does, right away. The button needs a name of its own for screen readers. */
export const Tip = ({ text, side = 'middle', children }: TipProps) => (
  <span className="group/tip relative inline-flex shrink-0">
    {children}
    <span
      aria-hidden
      className={cn(
        'pointer-events-none invisible absolute bottom-full z-[60] mb-1 whitespace-nowrap rounded-md bg-slate-900 px-2 py-1 text-xs font-medium text-white opacity-0 shadow-md transition-opacity delay-150 group-has-[:focus-visible]/tip:visible group-has-[:focus-visible]/tip:opacity-100 group-hover/tip:visible group-hover/tip:opacity-100 dark:bg-slate-100 dark:text-slate-900 [@media(hover:none)]:hidden',
        TIP_SIDES[side],
      )}
    >
      {text}
    </span>
  </span>
);

interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  /** Where a double click goes back to. */
  usual: number;
  format: (value: number) => string;
  onChange: (value: number) => void;
  /** Someone let go, so everything since then is one step. */
  onDone: () => void;
  /** A button next to its number. */
  extra?: ReactNode;
  /** It's a moment in the video, which people look for on a bar as long as the video. */
  isMoment?: boolean;
  /** For under the timeline on phones, where there is little room below each other. */
  isLow?: boolean;
  /** Says why it can't be more, after someone typed too much. */
  why?: string;
}

/** The number in what someone typed or in what is written there, also as minutes and seconds. */
const readNumber = (text: string): number => {
  const clean = text.replace(',', '.').replace('−', '-').replace(/[^\d.:-]/g, '');
  const [minutes, seconds] = clean.split(':');
  return seconds === undefined ? Number.parseFloat(clean) : Number.parseFloat(minutes) * 60 + Number.parseFloat(seconds);
};

/** People type what they see, like 50 for half of it. This finds the value that is written like that. */
const toTypedValue = (typed: string, { min, max, format }: Pick<SliderProps, 'min' | 'max' | 'format'>): number => {
  const number = readNumber(typed);
  const factor = (readNumber(format(max)) - readNumber(format(min))) / (max - min);
  // What is written is rounded, so the factor is never exact
  return number / (factor > 50 ? 100 : 1);
};

/** The number of a slider. A tap lets people type another one. */
export const TypedNumber = ({ label, value, min, max, format, onChange, onDone, onTooMuch }: Pick<SliderProps, 'label' | 'value' | 'min' | 'max' | 'format' | 'onChange' | 'onDone'> & { onTooMuch: (isTooMuch: boolean) => void }) => {
  const { t } = usePageText();
  const [typed, setTyped] = useState<string | null>(null);
  const isCanceledRef = useRef(false);
  const written = format(value).replace(/[^\d.,:+-]/g, '');
  const numberClass = '-my-1 h-8 min-w-14 rounded px-1.5 text-right text-sm tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500';
  if (typed === null) {
    return (
      <button
        type="button"
        aria-label={t('{name}: type a number', { name: label })}
        onClick={() => {
          isCanceledRef.current = false;
          setTyped(written);
        }}
        className={cn(numberClass, 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800')}
      >
        {format(value)}
      </button>
    );
  }
  const save = () => {
    const next = toTypedValue(typed, { min, max, format });
    setTyped(null);
    // The number that was there is rounded, so it isn't saved again
    if (!isCanceledRef.current && Number.isFinite(next) && typed !== written) {
      onTooMuch(next > max + 0.005);
      onChange(clamp(next, min, max));
      onDone();
    }
  };
  return (
    <input
      autoFocus
      type="text"
      // The number keys of iPhones have no minus
      inputMode={min < 0 ? 'text' : 'decimal'}
      enterKeyHint="done"
      aria-label={label}
      value={typed}
      onChange={(event) => setTyped(event.target.value)}
      onFocus={(event) => event.target.select()}
      onBlur={save}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          isCanceledRef.current = event.key === 'Escape';
          event.currentTarget.blur();
        }
      }}
      className={cn(numberClass, 'w-16 bg-slate-100 text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-500 dark:bg-slate-800 dark:text-slate-100 [@media(pointer:coarse)]:text-base')}
    />
  );
};

/** A value with its name and its number. Everything that moves here can also be typed. */
export const Slider = ({ label, value, min, max, step, usual, format, onChange, onDone, extra, isMoment, isLow, why }: SliderProps) => {
  const { t } = usePageText();
  const [wasTooMuch, setWasTooMuch] = useState(false);
  const change = (next: number) => {
    setWasTooMuch(false);
    onChange(next);
  };
  const finish = useDone(onDone);
  const reset = () => {
    change(usual);
    finish();
  };
  return (
    <div className="text-sm">
      <div className="flex min-h-7 flex-wrap items-center gap-1">
        <span className="min-w-0 flex-1">{label}</span>
        {!isMoment && format(value) !== format(usual) && (
          <button
            type="button"
            aria-label={t('{name}: back to {value}', { name: label, value: format(usual) })}
            title={t('Reset')}
            onClick={reset}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500 motion-safe:animate-in motion-safe:fade-in dark:text-slate-400 dark:hover:bg-slate-800"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden />
          </button>
        )}
        {isMoment ? (
          <span className="tabular-nums text-slate-600 dark:text-slate-400">{format(value)}</span>
        ) : (
          <TypedNumber label={label} value={value} min={min} max={max} format={format} onChange={onChange} onDone={finish} onTooMuch={setWasTooMuch} />
        )}
        {extra}
      </div>
      {isMoment ? (
        <Range aria-label={label} aria-valuetext={format(value)} min={min} max={max} step={step} value={value} onChange={(event) => onChange(Number(event.target.value))} onPointerUp={onDone} onKeyUp={onDone} onDoubleClick={reset} className="mt-1 h-6 w-full" />
      ) : (
        <Dial label={label} text={format(value)} value={value} min={min} max={max} step={step} usual={usual} onChange={change} onDone={onDone} className={cn(isLow && '[@media(pointer:coarse)]:h-7')} />
      )}
      {why && (
        <p role="status" className="text-xs text-slate-600 dark:text-slate-400">
          {wasTooMuch && why}
        </p>
      )}
    </div>
  );
};

interface NumberFieldProps {
  label: string;
  value: number;
  min: number;
  max: number;
  unit: string;
  /** Shows when someone types more than the most there can be. */
  why?: string;
  onChange: (value: number) => void;
}

/** For an exact number. It counts when someone presses Enter or leaves the field. */
export const NumberField = ({ label, value, min, max, unit, why, onChange }: NumberFieldProps) => {
  const shown = String(Number(value.toFixed(2)));
  const [text, setText] = useState(shown);
  const [wasTooMuch, setWasTooMuch] = useState(false);
  useEffect(() => setText(shown), [shown]);

  const save = () => {
    // Some keyboards only have a comma
    const typed = Number.parseFloat(text.replace(',', '.'));
    const next = Number.isFinite(typed) ? clamp(typed, min, max) : value;
    setText(String(Number(next.toFixed(2))));
    setWasTooMuch(typed > max + 0.005);
    if (Math.abs(next - value) >= 0.005) {
      onChange(next);
    }
  };

  const field = (
    <label className="flex items-center justify-between gap-3 text-sm">
      <span>{label}</span>
      <span className="flex items-center gap-2 text-slate-600 dark:text-slate-400">
        <input
          type="text"
          inputMode="decimal"
          enterKeyHint="done"
          value={text}
          onChange={(event) => setText(event.target.value)}
          onFocus={(event) => event.target.select()}
          onBlur={save}
          onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
          className="h-10 w-20 rounded border border-slate-300 bg-transparent px-2 text-right text-base tabular-nums text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-500 dark:border-slate-700 dark:text-slate-100"
        />
        {unit}
      </span>
    </label>
  );
  return why ? (
    <div>
      {field}
      <p role="status" className="text-xs text-slate-600 dark:text-slate-400">
        {wasTooMuch && why}
      </p>
    </div>
  ) : (
    field
  );
};

/** For what stands next to each other in a row, and below each other in a panel. */
export const TRAY_ROW = 'flex items-center gap-3 [[data-tool-panel]_&]:flex-col [[data-tool-panel]_&]:items-stretch';

export const Section = ({ title, part, children }: { title: string; /** To find it again. */ part?: string; children: ReactNode }) => (
  <section data-part={part} className="space-y-3 border-b border-slate-200 px-4 py-4 last:border-0 dark:border-slate-800 [[data-wide-color]_&]:space-y-2 [[data-wide-color]_&]:py-2.5 [[data-tool-values]_&]:border-0 [[data-tool-values]_&]:px-0 [[data-tool-values]_&]:py-1.5 [[data-tool-values]_&]:[&>h3+*]:!mt-0">
    <h3 className="text-sm font-bold [[data-tool-values]_&]:hidden">{title}</h3>
    {children}
  </section>
);

export const toPercent = (value: number): string => `${Math.round(value * 100)}%`;
