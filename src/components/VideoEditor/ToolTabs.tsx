import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { ChevronLeft, Images, Palette, Scissors, Upload, X, type LucideIcon } from 'lucide-react';
import { SlidingMarker } from '@/components/Editor/MotionParts';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { arriveInTurn } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { ToolButton, type Tool } from './controls';

export const TABS = ['media', 'edit', 'color', 'export'] as const;
export type ToolTab = (typeof TABS)[number];
/** Export opens a window, so it's never the page someone is on. */
export type ToolPage = Exclude<ToolTab, 'export'>;

export const TAB_NAMES: Record<ToolTab, { name: string; icon: LucideIcon }> = {
  media: { name: 'Media', icon: Images },
  edit: { name: 'Edit', icon: Scissors },
  color: { name: 'Color', icon: Palette },
  export: { name: 'Export', icon: Upload },
};

/** The choices of one tool, instead of the row of tools. */
export interface ToolTray {
  title: string;
  content: ReactNode;
  /** Only when there's a row of tools to go back to. */
  onClose?: () => void;
}

/** What the tools belong to, or the open tool with the way back. */
export const ToolHeading = ({ heading, tray, onClear, className }: { heading: string; tray: ToolTray | null; onClear: (() => void) | null; className?: string }) => {
  const { t } = usePageText();
  return (
    <div className={cn('flex h-9 shrink-0 items-center gap-1', className)}>
      {tray?.onClose && (
        <Button variant="ghost" size="icon" className="-ml-2 h-9 w-9 shrink-0" onClick={tray.onClose} aria-label={t('Back')}>
          <ChevronLeft className="!size-5" />
        </Button>
      )}
      <h2 className="min-w-0 flex-1 truncate text-sm font-bold [font-stretch:112%]">{tray?.title ?? t(heading)}</h2>
      {!tray && onClear && (
        <Button variant="ghost" size="icon" className="-mr-2 h-9 w-9 shrink-0" onClick={onClear} aria-label={t('Select nothing')} title={t('Select nothing')}>
          <X className="!size-[18px]" />
        </Button>
      )}
    </div>
  );
};

interface ToolTabsProps {
  page: ToolPage;
  heading: string;
  tools: Tool[];
  tray: ToolTray | null;
  onClear: (() => void) | null;
  canExport: boolean;
  onTab: (tab: ToolTab) => void;
}

/** The tools of a phone that is held upright, under the timeline. */
const ToolTabs = ({ page, heading, tools, tray, onClear, canExport, onTab }: ToolTabsProps) => {
  const { t } = usePageText();
  const toolsRef = useRef<HTMLDivElement>(null);
  const shown = `${page}-${tray?.title ?? heading}`;
  /** How far to the right it is. What opens from a tool is further than all of them. */
  const position = tray?.onClose ? TABS.length : TABS.indexOf(page);
  const lastRef = useRef({ shown, position });

  // The tools come from the side their tab is on
  useLayoutEffect(() => {
    const last = lastRef.current;
    lastRef.current = { shown, position };
    if (last.shown !== shown && toolsRef.current) {
      const side = position >= last.position ? 28 : -28;
      arriveInTurn(toolsRef.current.children, { opacity: 0, transform: `translateX(${side}px)` });
      toolsRef.current.scrollLeft = 0;
    }
  });

  return (
    <>
      <div className="h-[8.75rem] shrink-0 border-t border-slate-200 px-3 dark:border-slate-800 [@media(max-height:639px)]:flex [@media(max-height:639px)]:h-16 [@media(max-height:639px)]:items-center">
        <ToolHeading heading={heading} tray={tray} onClear={onClear} className="[@media(max-height:639px)]:[&>h2]:hidden" />
        {tray ? (
          <div ref={toolsRef} className="min-w-0 flex-1 pt-1.5 [@media(max-height:639px)]:pt-0">
            <div role="group" aria-label={tray.title}>
              {tray.content}
            </div>
          </div>
        ) : (
          <div
            ref={toolsRef}
            className={cn(
              'grid min-w-0 flex-1 auto-rows-[3.1rem] sm:grid-cols-[repeat(auto-fit,minmax(5.5rem,1fr))] [@media(max-height:639px)]:flex [@media(max-height:639px)]:overflow-x-auto [@media(max-height:639px)]:[scrollbar-width:none]',
              tools.length > 6 ? 'grid-cols-4' : 'grid-cols-3',
            )}
          >
            {tools.map((tool) => (
              <ToolButton key={tool.label} {...tool} className="[@media(max-height:639px)]:h-14 [@media(max-height:639px)]:min-w-[4.4rem] [@media(max-height:639px)]:flex-1" />
            ))}
          </div>
        )}
      </div>
      <nav aria-label={t('Editing tools')} className="relative flex shrink-0 border-t border-slate-200 dark:border-slate-800">
        <SlidingMarker className="top-0 h-0.5 w-[calc(var(--marker-width)-2.5rem)] translate-x-[calc(var(--marker-x)+1.25rem)] bg-slate-950 dark:bg-white" />
        <TabButtons page={page} canExport={canExport} onTab={onTab} className="h-14 flex-1" />
      </nav>
    </>
  );
};

interface TabButtonsProps {
  page: ToolPage;
  canExport: boolean;
  onTab: (tab: ToolTab) => void;
  className: string;
}

export const TabButtons = ({ page, canExport, onTab, className }: TabButtonsProps) => {
  const { t } = usePageText();
  return TABS.map((item) => {
    const { name, icon: Icon } = TAB_NAMES[item];
    return (
      <button
        key={item}
        type="button"
        aria-pressed={item === page}
        disabled={item === 'export' && !canExport}
        onClick={() => onTab(item)}
        className={cn(
          'relative flex shrink-0 flex-col items-center justify-center gap-1 text-[11px] font-semibold leading-tight text-slate-600 transition-colors hover:text-slate-950 disabled:pointer-events-none disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500 dark:text-slate-400 dark:hover:text-white',
          item === page && 'text-slate-950 dark:text-white',
          className,
        )}
      >
        <Icon className="h-[21px] w-[21px]" strokeWidth={1.75} aria-hidden />
        {t(name)}
      </button>
    );
  });
};

export default ToolTabs;
