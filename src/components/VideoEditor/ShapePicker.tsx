import { usePageText } from '@/i18n/usePageText';
import { OFFERED_SHAPES, type Shape } from '@/lib/videoEditor/types';
import { cn } from '@/lib/utils';

interface ShapePickerProps {
  shape?: Shape;
  onChange: (shape: Shape) => void;
  className?: string;
}

const LABELS: Record<Shape, string> = { landscape: 'Landscape', portrait: 'Portrait', square: 'Square' };
const FRAMES: Record<Shape, string> = { landscape: 'h-7 w-12', portrait: 'h-12 w-7', square: 'h-9 w-9' };

const ShapePicker = ({ shape, onChange, className }: ShapePickerProps) => {
  const { t } = usePageText();
  return (
    <div className={cn('grid grid-cols-2 gap-2 sm:gap-3', className)}>
      {OFFERED_SHAPES.map((item) => (
        <button
          key={item}
          type="button"
          aria-pressed={shape ? item === shape : undefined}
          onClick={() => onChange(item)}
          className={cn(
            'flex h-28 flex-col items-center justify-end gap-3 rounded-lg border pb-3 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500',
            item === shape
              ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-950'
              : 'border-slate-200 bg-slate-50 text-slate-900 hover:border-slate-400 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100 dark:hover:border-slate-600',
          )}
        >
          <span aria-hidden className={cn('rounded-[3px] border-2 border-current', FRAMES[item])} />
          {t(LABELS[item])}
        </button>
      ))}
    </div>
  );
};

export default ShapePicker;
