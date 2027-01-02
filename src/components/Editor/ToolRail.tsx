import { Bandage, Blend, CircleDashed, Crop, Images, Sparkles, SunMedium, SwatchBook, type LucideIcon } from 'lucide-react';
import { usePageText } from '@/i18n/usePageText';
import { SlidingMarker } from './MotionParts';
import { cn } from '@/lib/utils';

export type Tool = 'Photos' | 'Presets' | 'Light' | 'Color' | 'Detail' | 'Masks' | 'Retouch' | 'Crop';

interface ToolRailProps {
  tool: Tool;
  /** Tools that have changed this photo. */
  changed: Tool[];
  onChange: (tool: Tool) => void;
  isLocked: boolean;
  className?: string;
}

export const TOOLS: { tool: Tool; icon: LucideIcon }[] = [
  { tool: 'Photos', icon: Images },
  { tool: 'Presets', icon: SwatchBook },
  { tool: 'Light', icon: SunMedium },
  { tool: 'Color', icon: Blend },
  { tool: 'Detail', icon: Sparkles },
  { tool: 'Masks', icon: CircleDashed },
  { tool: 'Retouch', icon: Bandage },
  { tool: 'Crop', icon: Crop },
];

/** Along the bottom on phones, and down the right side on larger screens. */
const ToolRail = ({ tool, changed, onChange, isLocked, className }: ToolRailProps) => {
  const { t } = usePageText('editor');
  return (
  <nav inert={isLocked} aria-label={t('Editing tools')} className={cn('relative flex overflow-x-auto [scrollbar-width:none] lg:flex-col lg:pt-2', className)}>
    <SlidingMarker className="top-0 z-10 h-0.5 w-[calc(var(--marker-width)-2rem)] translate-x-[calc(var(--marker-x)+1rem)] bg-sky-600 dark:bg-sky-300 lg:left-auto lg:right-0 lg:h-[calc(var(--marker-height)-1.5rem)] lg:w-0.5 lg:translate-x-0 lg:translate-y-[calc(var(--marker-y)+0.75rem)]" />
    {TOOLS.map(({ tool: item, icon: Icon }) => {
      const isChanged = changed.includes(item);
      return (
        <button
          key={item}
          type="button"
          aria-pressed={item === tool}
          onClick={() => onChange(item)}
          className={cn(
            'group relative flex h-16 min-w-[2.875rem] flex-1 flex-col items-center justify-center gap-1 text-[11px] sm:text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500 lg:flex-none',
            // Larger screens always show the photos below the open one, so they need no tool for it.
            item === 'Photos' && 'lg:hidden',
            // They fall back to Presets if the window grows while a phone-only tool is open.
            tool === 'Photos' && item === 'Presets' && 'lg:text-slate-950 lg:dark:text-white',
            item === tool
              ? 'text-slate-950 dark:text-white'
              : 'text-slate-600 hover:text-slate-950 dark:text-slate-400 dark:hover:text-white',
          )}
        >
          <span className="relative">
            <Icon className={cn('h-[21px] w-[21px]', item === 'Retouch' && '-rotate-45')} strokeWidth={1.75} />
            {isChanged && (
              <span className="absolute -right-1.5 -top-1 h-1.5 w-1.5 rounded-full bg-amber-500 dark:bg-amber-300" />
            )}
          </span>
          {t(item)}
          {isChanged && <span className="sr-only">{t(', changed')}</span>}
        </button>
      );
    })}
  </nav>
  );
};

export default ToolRail;
