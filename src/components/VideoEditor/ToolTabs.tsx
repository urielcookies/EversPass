import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Images, Palette, Scissors, Upload, X, type LucideIcon } from 'lucide-react';
import { SlidingMarker } from '@/components/Editor/MotionParts';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { arriveInTurn, RISE, RISE_MS } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { getDragProps, ToolButton, type Tool } from './controls';
import { getToolColors } from './toolColors';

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
  /** Buttons next to the title. */
  actions?: ReactNode;
}

/** A tool that says what it does, where there's room for that. */
export interface HintedTool extends Tool {
  hint?: string;
}

/** Tools under each other, with a few words about each one. */
export const ToolList = ({ tools }: { tools: HintedTool[] }) => {
  const { t } = usePageText();
  return (
    <ul className="divide-y divide-slate-200 dark:divide-slate-800">
      {tools.map(({ label, hint, icon: Icon, onClick, isDisabled, needsInternet, isRed, isOn, onDrag }) => (
        <li key={label}>
          <button
            type="button"
            disabled={isDisabled}
            aria-disabled={needsInternet || undefined}
            aria-pressed={isOn}
            onClick={onClick}
            {...getDragProps(t(label), isDisabled ? undefined : onDrag)}
            className={cn(
              'flex min-h-14 w-full items-center gap-3.5 rounded-md px-1.5 py-2 text-left transition-colors hover:bg-slate-100 disabled:pointer-events-none disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500 dark:hover:bg-slate-800',
              needsInternet && 'opacity-50',
              isRed && 'text-red-600 dark:text-red-400',
            )}
          >
            <Icon className={cn('h-[21px] w-[21px] shrink-0', !isRed && getToolColors(label)?.icon)} strokeWidth={1.75} aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold leading-tight">{t(label)}</span>
              {hint && <span className="mt-0.5 block truncate text-[13px] leading-tight text-slate-600 dark:text-slate-400">{t(hint)}</span>}
            </span>
            <ChevronRight className="h-4 w-4 shrink-0 text-slate-500" aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  );
};

/** What the tools belong to, or the open tool with the way back. */
export const ToolHeading = ({ heading, tray, onClear, className }: { heading: string; tray: ToolTray | null; onClear: (() => void) | null; className?: string }) => {
  const { t } = usePageText();
  return (
    <div className={cn('flex h-9 shrink-0 items-center gap-1', tray?.actions && '[[data-tool-panel]_&]:h-auto [[data-tool-panel]_&]:flex-wrap', className)}>
      {tray?.onClose && (
        <Button variant="ghost" size="icon" className="-ml-2 h-9 w-9 shrink-0" onClick={tray.onClose} aria-label={t('Back')}>
          <ChevronLeft className="!size-5" />
        </Button>
      )}
      <h2 className={cn('min-w-0 flex-1 truncate text-sm font-bold [font-stretch:112%]', tray?.actions && '[[data-tool-panel]_&]:basis-full [[data-tool-panel]_&]:pt-2')}>{tray?.title ?? t(heading)}</h2>
      {tray?.actions}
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
  /** Whether it was opened from a tool, and leads back to all of them. */
  const isInside = Boolean(tray?.onClose);
  const lastRef = useRef({ shown, isInside });

  // The tools glide up from their tab, and come back down from what someone leaves
  useLayoutEffect(() => {
    const last = lastRef.current;
    lastRef.current = { shown, isInside };
    if (last.shown !== shown && toolsRef.current) {
      const isLeaving = last.isInside && !isInside;
      arriveInTurn(toolsRef.current.children, { opacity: 0, transform: `translateY(${isLeaving ? -20 : 32}px)` }, { duration: RISE_MS, easing: RISE });
      toolsRef.current.scrollLeft = 0;
    }
  });

  return (
    <>
      <div
        data-comes-up
        className={cn(
          'shrink-0 border-t border-slate-200 px-3 dark:border-slate-800 [&:has([data-tall])]:h-[12.75rem] [@media(max-height:639px)]:flex [@media(max-height:639px)]:h-16 [@media(max-height:639px)]:items-center [@media(max-height:639px)]:[&:has([data-two-rows])]:h-[6.25rem]',
          !tray && tools.length <= 5 ? 'h-[6.25rem]' : 'h-[8.75rem]',
          // What opens from a tool can be longer than the room above the tabs, so it scrolls
          tray?.onClose && '[@media(min-height:640px)]:flex [@media(min-height:640px)]:h-auto [@media(min-height:640px)]:max-h-[42dvh] [@media(min-height:640px)]:min-h-[8.75rem] [@media(min-height:640px)]:flex-col',
        )}
      >
        <ToolHeading heading={heading} tray={tray} onClear={onClear} className="[@media(max-height:639px)]:[&>h2]:hidden" />
        {tray ? (
          <div ref={toolsRef} className={cn('min-w-0 flex-1 pt-1.5 [@media(max-height:639px)]:pt-0', tray.onClose && '-mx-3 max-h-full min-h-0 overflow-y-auto overscroll-contain px-3 pb-2 [scrollbar-width:none] [@media(max-height:639px)]:pb-0')}>
            <div role="group" aria-label={tray.title} data-tall={(page === 'color' && !tray.onClose) || undefined}>
              {tray.content}
            </div>
          </div>
        ) : (
          <div
            ref={toolsRef}
            className={cn(
              'grid min-w-0 flex-1 auto-rows-[3.1rem] sm:grid-cols-[repeat(auto-fit,minmax(5.5rem,1fr))] [@media(max-height:639px)]:flex [@media(max-height:639px)]:overflow-x-auto [@media(max-height:639px)]:[scrollbar-width:none]',
              tools.length <= 5 && 'auto-rows-[3.75rem]',
              tools.length === 5 ? 'grid-cols-5' : tools.length > 6 || tools.length === 4 ? 'grid-cols-4' : 'grid-cols-3',
            )}
          >
            {tools.map((tool) => (
              <ToolButton key={tool.label} {...tool} className={cn('[@media(max-height:639px)]:h-14 [@media(max-height:639px)]:min-w-[4.4rem] [@media(max-height:639px)]:flex-1', tools.length <= 5 && 'text-xs [@media(min-height:640px)]:[&>svg]:h-6 [@media(min-height:640px)]:[&>svg]:w-6')} />
            ))}
          </div>
        )}
      </div>
      <nav aria-label={t('Editing tools')} className="relative flex shrink-0 border-t border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950">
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
