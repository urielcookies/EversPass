import { ImagePlus } from 'lucide-react';
import { cn } from '@/lib/utils';

interface StartScreenProps {
  isDragging: boolean;
  isOpening: boolean;
  onChoose: () => void;
}

const StartScreen = ({ isDragging, isOpening, onChoose }: StartScreenProps) => (
  <button
    type="button"
    onClick={onChoose}
    disabled={isOpening}
    className={cn(
      'flex h-full w-full flex-col items-center justify-center rounded-lg border-2 border-dashed px-6 text-center transition-colors',
      isDragging
        ? 'border-sky-500 bg-sky-500/10'
        : 'border-slate-300 hover:border-slate-400 hover:bg-slate-50 dark:border-slate-700 dark:hover:border-slate-500 dark:hover:bg-slate-900',
    )}
  >
    <ImagePlus className="h-8 w-8 text-slate-400" />
    <span className="mt-3 font-medium text-slate-900 dark:text-white">
      {isDragging ? 'Drop to open' : 'Choose photos, or drop them here'}
    </span>
    <span className="mt-1 text-sm text-slate-500 dark:text-slate-400">
      JPEG, PNG, WebP or camera RAW. Photos stay in this browser until you choose to share them.
    </span>
  </button>
);

export default StartScreen;
