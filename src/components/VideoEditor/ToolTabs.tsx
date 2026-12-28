import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { ChevronLeft, Palette, Scissors, SlidersHorizontal, Sparkles, Type, Volume2, type LucideIcon } from 'lucide-react';
import { SlidingMarker } from '@/components/Editor/MotionParts';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { arriveInTurn } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { ToolButton, type Tool } from './controls';

export const TABS = ['cut', 'text', 'look', 'sound'] as const;
/** Adjust is only for phones in the pro mode. Computers have room to show it all the time. */
export type ToolTab = (typeof TABS)[number] | 'adjust';

export const TAB_NAMES: Record<ToolTab, { name: string; icon: LucideIcon }> = {
  cut: { name: 'Cut', icon: Scissors },
  text: { name: 'Text', icon: Type },
  look: { name: 'Color', icon: Palette },
  sound: { name: 'Sound', icon: Volume2 },
  adjust: { name: 'Adjust', icon: SlidersHorizontal },
};

/** The choices of one tool, instead of the row of tools. */
export interface ToolTray {
  title: string;
  content: ReactNode;
  /** Only when there's a row of tools to go back to. */
  onClose?: () => void;
}

interface ToolTabsProps {
  tab: ToolTab;
  tools: Tool[];
  tray: ToolTray | null;
  isCompact: boolean;
  hasAdjust?: boolean;
  onTab: (tab: ToolTab) => void;
  onStyles: () => void;
  /** More to put next to the tabs on a computer. */
  before?: ReactNode;
  after?: ReactNode;
}

/** Everything in the simple mode, sorted by what people want to do. */
const ToolTabs = ({ tab, tools, tray, isCompact, hasAdjust = false, onTab, onStyles, before, after }: ToolTabsProps) => {
  const { t } = usePageText();
  const rowRef = useRef<HTMLDivElement>(null);
  const shown = tray ? `${tab}-${tray.title}` : tab;
  /** How far to the right it is. What opens from a tool is further than all of them. */
  const position = tray?.onClose ? TABS.length : [...TABS, 'adjust'].indexOf(tab);
  const lastRef = useRef({ shown, position });

  // The tools come from the side their tab is on
  useLayoutEffect(() => {
    const last = lastRef.current;
    lastRef.current = { shown, position };
    const row = rowRef.current;
    if (last.shown !== shown && row) {
      const side = position >= last.position ? 28 : -28;
      arriveInTurn((tray ? row.firstElementChild : row)?.children ?? [], { opacity: 0, transform: `translateX(${side}px)` });
      row.scrollLeft = 0;
    }
  });

  const row = (
    <div ref={rowRef} className={cn('flex h-16 shrink-0 items-center', isCompact ? 'overflow-x-auto [scrollbar-width:none]' : 'gap-1 px-3')}>
      {tray ? (
        <div className="flex h-full w-full min-w-0 items-center gap-1 px-1.5">
          {tray.onClose && (
            <Button variant="ghost" size="icon" className="h-11 w-9 shrink-0" onClick={tray.onClose} aria-label={t('Back')}>
              <ChevronLeft className="!size-5" />
            </Button>
          )}
          <div role="group" aria-label={tray.title} className="min-w-0 flex-1">
            {tray.content}
          </div>
        </div>
      ) : (
        tools.map((tool) => <ToolButton key={tool.label} {...tool} className={cn('h-full', isCompact ? 'min-w-[4.4rem] flex-1' : 'h-14 w-[5.4rem] rounded-md text-xs hover:bg-slate-100 dark:hover:bg-slate-800')} />)
      )}
    </div>
  );

  if (isCompact) {
    return (
      <>
        {tab !== 'adjust' && <div className="border-t border-slate-200 dark:border-slate-800">{row}</div>}
        <nav aria-label={t('Editing tools')} className="relative flex shrink-0 border-t border-slate-200 dark:border-slate-800">
          <ToolButton label="Styles" icon={Sparkles} onClick={onStyles} className="h-14 flex-1" />
          <SlidingMarker className="top-0 h-0.5 w-[calc(var(--marker-width)-2rem)] translate-x-[calc(var(--marker-x)+1rem)] bg-slate-950 dark:bg-white" />
          {[...TABS, ...(hasAdjust ? (['adjust'] as const) : [])].map((item) => (
            <button
              key={item}
              type="button"
              aria-pressed={item === tab}
              onClick={() => onTab(item)}
              className={cn(
                'relative h-14 flex-1 text-[13px] font-semibold transition-colors text-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500 dark:text-slate-400',
                item === tab && 'text-slate-950 dark:text-white',
              )}
            >
              {t(TAB_NAMES[item].name)}
            </button>
          ))}
        </nav>
      </>
    );
  }

  return (
    <div className="shrink-0 border-y border-slate-200 dark:border-slate-800">
      <div className="relative flex h-12 items-center gap-1 px-3">
        <SlidingMarker className="top-1.5 h-9 w-[var(--marker-width)] translate-x-[var(--marker-x)] rounded-md bg-slate-100 dark:bg-slate-800" />
        {before}
        <Button variant="secondary-cta" className="mx-2 h-9 px-3" onClick={onStyles}>
          <Sparkles />
          {t('Styles')}
        </Button>
        {TABS.map((item) => {
          const { name, icon: Icon } = TAB_NAMES[item];
          return (
            <button
              key={item}
              type="button"
              aria-pressed={item === tab}
              onClick={() => onTab(item)}
              className={cn(
                'relative flex h-9 items-center gap-1.5 rounded-md px-3 text-sm font-semibold text-slate-600 transition-colors hover:text-slate-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:text-slate-400 dark:hover:text-white',
                item === tab && 'text-slate-950 dark:text-white',
              )}
            >
              <Icon className="h-4 w-4" aria-hidden />
              {t(name)}
            </button>
          );
        })}
        <div className="ml-auto flex items-center gap-2">{after}</div>
      </div>
      {row}
    </div>
  );
};

export default ToolTabs;
