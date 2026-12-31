import { usePageText } from '@/i18n/usePageText';
import { cn } from '@/lib/utils';

export const TITLE_COLORS = ['#ffffff', '#111411', '#f4c95d', '#f08a6b', '#8fd0ac', '#8fb8e8'];

/** The colors to choose from, and any other one. */
export const ColorDots = ({ color, onChange }: { color: string | null; onChange: (color: string) => void }) => {
  const { t } = usePageText();
  return (
    <div role="group" aria-label={t('Color')} className="flex flex-wrap items-center gap-2">
      {TITLE_COLORS.map((item) => (
        <button
          key={item}
          type="button"
          aria-label={item}
          aria-pressed={color === item}
          onClick={() => onChange(item)}
          style={{ backgroundColor: item }}
          className={cn(
            'h-9 w-9 rounded-full border border-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:border-slate-600',
            color === item && 'ring-2 ring-sky-600 ring-offset-2 ring-offset-white dark:ring-sky-300 dark:ring-offset-slate-900',
          )}
        />
      ))}
      <input
        type="color"
        aria-label={t('Any color')}
        title={t('Any color')}
        value={color ?? TITLE_COLORS[0]}
        onChange={(event) => onChange(event.target.value)}
        className="h-9 w-12 cursor-pointer rounded border border-slate-400 bg-transparent dark:border-slate-600"
      />
    </div>
  );
};
