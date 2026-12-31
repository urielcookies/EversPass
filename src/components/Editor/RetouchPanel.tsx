import { Eye, RefreshCw, Trash2 } from 'lucide-react';
import { usePageText } from '@/i18n/usePageText';
import type { Spot } from '@/lib/editor/types';
import AdjustmentSlider from './AdjustmentSlider';

interface RetouchPanelProps {
  spots: Spot[];
  selected: Spot | undefined;
  /** Radius as a share of the photo's longest side. */
  size: number;
  areMarksShown: boolean;
  onSizeChange: (size: number) => void;
  onMarksShownChange: (areShown: boolean) => void;
  /** Copies from the next best place. */
  onTryAnother: (spot: Spot) => void;
  onRemove: (id: string) => void;
}

export const DEFAULT_SPOT_SIZE = 0.012;
const MIN_SIZE = 0.002;
const MAX_SIZE = 0.08;
const SIZE_SLIDER = { key: 'spot-size', label: 'Size', min: 0, max: 100, step: 1 };

// Small sizes need finer steps than large ones.
const toSize = (position: number): number => MIN_SIZE + (MAX_SIZE - MIN_SIZE) * (position / 100) ** 2;
const toPosition = (size: number): number =>
  Math.round(Math.sqrt((size - MIN_SIZE) / (MAX_SIZE - MIN_SIZE)) * 100);

const buttonClass =
  'flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-md px-2.5 text-sm font-medium text-slate-700 hover:bg-slate-100 hover:text-slate-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 disabled:pointer-events-none disabled:opacity-40 aria-pressed:bg-slate-200 aria-pressed:text-slate-950 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white dark:aria-pressed:bg-slate-700 dark:aria-pressed:text-white';

const RetouchPanel = ({
  spots,
  selected,
  size,
  areMarksShown,
  onSizeChange,
  onMarksShownChange,
  onTryAnother,
  onRemove,
}: RetouchPanelProps) => {
  const { t } = usePageText('editor');
  const getHint = (): string => {
    if (selected) {
      return 'Not a good match? Drag the green outline, or try another place.';
    }
    return spots.length > 0
      ? 'Tap a dot to change or delete it.'
      : 'Tap a spot to remove it, or paint over a wire or scratch.';
  };

  return (
    <section aria-label={t('Retouch')} className="flex flex-col gap-1 px-4 lg:gap-3 lg:p-0">
      <AdjustmentSlider
        config={SIZE_SLIDER}
        value={toPosition(size)}
        usual={toPosition(DEFAULT_SPOT_SIZE)}
        onChange={(position) => onSizeChange(toSize(position))}
      />
      <div className="-mx-2 flex items-center overflow-x-auto [scrollbar-width:none]">
        <button
          type="button"
          disabled={!selected}
          onClick={() => selected && onTryAnother(selected)}
          className={buttonClass}
        >
          <RefreshCw className="h-4 w-4" />
          {t('Try another')}
        </button>
        <button
          type="button"
          disabled={!selected}
          onClick={() => selected && onRemove(selected.id)}
          className={buttonClass}
        >
          <Trash2 className="h-4 w-4" />
          {t('Delete')}
        </button>
        <button
          type="button"
          aria-pressed={areMarksShown}
          disabled={spots.length === 0}
          title={t('Show the dots on the photo')}
          onClick={() => onMarksShownChange(!areMarksShown)}
          className={buttonClass}
        >
          <Eye className="h-4 w-4" />
          {t('Dots')}
        </button>
      </div>
      <p className="text-sm text-slate-600 dark:text-slate-400">{t(getHint())}</p>
    </section>
  );
};

export default RetouchPanel;
