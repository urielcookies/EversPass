import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { ChevronLeft, Sparkles } from 'lucide-react';
import { SlidingMarker } from '@/components/Editor/MotionParts';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { arrive, arriveInTurn } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { ToolButton, type Tool } from './controls';
import { TAB_NAMES, TABS, type ToolTab, type ToolTray } from './ToolTabs';

const SIDE_TABS: ToolTab[] = [...TABS, 'adjust'];

interface LandscapeTabsProps {
  /** None while the list of files is open. */
  tab: ToolTab | null;
  onTab: (tab: ToolTab) => void;
  onStyles: () => void;
}

/** The kinds of tools, along the left side of a phone that is held sideways. */
export const LandscapeTabs = ({ tab, onTab, onStyles }: LandscapeTabsProps) => {
  const { t } = usePageText();
  const className = 'min-h-10 w-full flex-1 gap-0.5 text-[10px] [&>svg]:h-[18px] [&>svg]:w-[18px]';
  return (
    <nav aria-label={t('Editing tools')} className="relative col-start-1 row-span-2 row-start-2 flex min-h-0 flex-col overflow-y-auto border-r border-slate-200 [scrollbar-width:none] dark:border-slate-800">
      <ToolButton label="Styles" icon={Sparkles} onClick={onStyles} className={className} />
      {tab && <SlidingMarker className="left-0 h-[calc(var(--marker-height)-0.75rem)] w-0.5 translate-y-[calc(var(--marker-y)+0.375rem)] bg-slate-950 dark:bg-white" />}
      {SIDE_TABS.map((item) => {
        const { name, icon: Icon } = TAB_NAMES[item];
        return (
          <button
            key={item}
            type="button"
            aria-pressed={item === tab}
            onClick={() => onTab(item)}
            className={cn(
              'flex shrink-0 flex-col items-center justify-center font-semibold leading-tight text-slate-600 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500 dark:text-slate-400',
              className,
              item === tab && 'text-slate-950 dark:text-white',
            )}
          >
            <Icon strokeWidth={1.75} aria-hidden />
            {t(name)}
          </button>
        );
      })}
    </nav>
  );
};

interface LandscapePanelProps {
  /** Tells one page of the panel from another. */
  page: string;
  tools: Tool[];
  tray: ToolTray | null;
  /** Something that is still going on, above everything else. */
  notice?: ReactNode;
  /** Takes the whole panel instead of the tools. */
  children?: ReactNode;
}

/** The tools and what they open, next to the video, so nothing covers it. */
export const LandscapePanel = ({ page, tools, tray, notice, children }: LandscapePanelProps) => {
  const { t } = usePageText();
  const toolsRef = useRef<HTMLDivElement>(null);
  const trayRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const shown = tray && !children ? `${page}-${tray.title}` : page;
  const lastRef = useRef(shown);

  useLayoutEffect(() => {
    if (lastRef.current === shown) {
      return;
    }
    lastRef.current = shown;
    panelRef.current?.scrollTo({ top: 0, behavior: 'instant' });
    arrive(trayRef.current, { opacity: 0, transform: 'translateX(28px)' });
    arriveInTurn(toolsRef.current?.children ?? [], { opacity: 0, transform: 'translateX(28px)' });
  }, [shown]);

  return (
    <aside ref={panelRef} data-video-values className="flex min-h-0 flex-col overflow-y-auto border-l border-slate-200 [scrollbar-width:thin] dark:border-slate-800">
      {notice}
      {children ? (
        <div ref={trayRef} className="flex min-h-0 flex-1 flex-col">
          {children}
        </div>
      ) : tray ? (
        <div ref={trayRef} className="space-y-1 px-2.5 pb-3 pt-1">
          <div className="flex min-h-10 items-center gap-1">
            {tray.onClose && (
              <Button variant="ghost" size="icon" className="-ml-1.5 h-10 w-9 shrink-0" onClick={tray.onClose} aria-label={t('Back')}>
                <ChevronLeft className="!size-5" />
              </Button>
            )}
            <h2 className="min-w-0 truncate text-sm font-bold [font-stretch:112%]">{tray.title}</h2>
          </div>
          <div role="group" aria-label={tray.title}>
            {tray.content}
          </div>
        </div>
      ) : (
        <div ref={toolsRef} className="grid grid-cols-[repeat(auto-fill,minmax(4.4rem,1fr))] p-1.5">
          {tools.map((tool) => (
            <ToolButton key={tool.label} {...tool} className="h-14" />
          ))}
        </div>
      )}
    </aside>
  );
};
