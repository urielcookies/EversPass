import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { usePageText } from '@/i18n/usePageText';
import { cn } from '@/lib/utils';

export interface Tool {
  label: string;
  icon: LucideIcon;
  onClick: () => void;
  isDisabled?: boolean;
  isRed?: boolean;
  isOn?: boolean;
}

/** A button with its name under it. */
export const ToolButton = ({ label, icon: Icon, onClick, isDisabled, isRed, isOn, className }: Tool & { className?: string }) => {
  const { t } = usePageText();
  return (
    <button
      type="button"
      disabled={isDisabled}
      aria-pressed={isOn}
      onClick={onClick}
      className={cn(
        'flex shrink-0 flex-col items-center justify-center gap-1 text-center text-[11px] font-medium leading-tight text-slate-700 transition active:scale-95 disabled:pointer-events-none disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500 dark:text-slate-300',
        isRed && !isDisabled && 'text-red-600 dark:text-red-400',
        isOn && 'text-sky-700 dark:text-sky-300',
        className,
      )}
    >
      <Icon className="h-[21px] w-[21px]" strokeWidth={1.75} aria-hidden />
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
}

export const Slider = ({ label, value, min, max, step, usual, format, onChange, onDone }: SliderProps) => (
  <label className="block text-sm">
    <span className="flex justify-between gap-3">
      <span>{label}</span>
      <span className="tabular-nums text-slate-600 dark:text-slate-400">{format(value)}</span>
    </span>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(event) => onChange(Number(event.target.value))}
      onPointerUp={onDone}
      onKeyUp={onDone}
      onDoubleClick={() => {
        onChange(usual);
        onDone();
      }}
      className="mt-1 h-6 w-full cursor-pointer accent-sky-600 dark:accent-sky-300"
    />
  </label>
);

/** For what stands next to each other in a row, and below each other in a panel. */
export const TRAY_ROW = 'flex items-center gap-3 [[data-tool-panel]_&]:flex-col [[data-tool-panel]_&]:items-stretch';

export const Section = ({ title, part, children }: { title: string; /** To find it again. */ part?: string; children: ReactNode }) => (
  <section data-part={part} className="space-y-3 border-b border-slate-200 px-4 py-4 last:border-0 dark:border-slate-800 [[data-tool-values]_&]:border-0 [[data-tool-values]_&]:px-0 [[data-tool-values]_&]:py-1.5 [[data-tool-values]_&]:[&>h3+*]:!mt-0">
    <h3 className="text-sm font-bold [[data-tool-values]_&]:hidden">{title}</h3>
    {children}
  </section>
);

export const toPercent = (value: number): string => `${Math.round(value * 100)}%`;
