import { SlidingMarker } from '@/components/Editor/MotionParts';
import { usePageText } from '@/i18n/usePageText';
import { EDITOR_MODES, type EditorMode } from '@/lib/videoEditor/editorMode';
import { cn } from '@/lib/utils';

const MODE_NAMES: Record<EditorMode, string> = { simple: 'Simple', pro: 'Pro' };
const MODE_HINTS: Record<EditorMode, string> = {
  simple: 'Only what most videos need',
  pro: 'Every control',
};

interface ModeSwitchProps {
  mode: EditorMode;
  onChange: (mode: EditorMode) => void;
}

const ModeSwitch = ({ mode, onChange }: ModeSwitchProps) => {
  const { t } = usePageText();
  return (
    <div role="group" aria-label={t('How much to show')} className="relative flex shrink-0 rounded-md bg-slate-100 p-[3px] dark:bg-slate-800">
      <SlidingMarker className="inset-y-[3px] w-[var(--marker-width)] translate-x-[var(--marker-x)] rounded bg-white shadow-sm dark:bg-slate-100" />
      {EDITOR_MODES.map((item) => (
        <button
          key={item}
          type="button"
          aria-pressed={item === mode}
          title={t(MODE_HINTS[item])}
          onClick={() => item !== mode && onChange(item)}
          className={cn(
            'relative h-[34px] rounded px-2.5 text-[13px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 sm:px-3.5',
            item === mode
              ? 'text-slate-950'
              : 'text-slate-600 hover:text-slate-950 dark:text-slate-400 dark:hover:text-white',
          )}
        >
          {t(MODE_NAMES[item])}
        </button>
      ))}
    </div>
  );
};

export default ModeSwitch;
