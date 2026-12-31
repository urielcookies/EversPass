import { useLayoutEffect, useRef, type ReactNode, type Ref } from 'react';
import { groupBy } from 'lodash-es';
import { SlidingMarker } from '@/components/Editor/MotionParts';
import { usePageText } from '@/i18n/usePageText';
import { arrive, arriveInTurn } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { ToolButton, type Tool } from './controls';
import { TabButtons, ToolHeading, ToolList, type ToolPage, type ToolTab, type ToolTray } from './ToolTabs';

interface SideTabsProps {
  ref?: Ref<HTMLElement>;
  page: ToolPage;
  canExport: boolean;
  onTab: (tab: ToolTab) => void;
}

/** The tabs along the left side, on computers and on phones that are held sideways. */
export const SideTabs = ({ ref, page, canExport, onTab }: SideTabsProps) => {
  const { t } = usePageText();
  return (
    <nav ref={ref} aria-label={t('Editing tools')} className="relative col-start-1 row-span-2 row-start-2 flex min-h-0 flex-col overflow-y-auto border-r border-slate-200 [scrollbar-width:none] dark:border-slate-800">
      <SlidingMarker className="left-0 h-[calc(var(--marker-height)-1.25rem)] w-0.5 translate-y-[calc(var(--marker-y)+0.625rem)] bg-slate-950 dark:bg-white" />
      <TabButtons page={page} canExport={canExport} onTab={onTab} className="min-h-12 w-full flex-1 lg:h-[4.5rem] lg:flex-none" />
    </nav>
  );
};

/** Tools next to each other, under their titles where they have some. */
const ToolSections = ({ tools }: { tools: Tool[] }) => {
  const { t } = usePageText();
  return Object.entries(groupBy(tools, ({ section }) => section ?? '')).map(([section, items]) => (
    <div key={section} role={section ? 'group' : undefined} aria-label={section ? t(section) : undefined} className="[&+&]:mt-2 [&+&]:border-t [&+&]:border-slate-200 [&+&]:pt-2 dark:[&+&]:border-slate-800">
      {section && <h3 className="pb-0.5 text-xs font-semibold text-slate-600 dark:text-slate-400">{t(section)}</h3>}
      <div className="-mx-1.5 grid grid-cols-[repeat(auto-fill,minmax(4.4rem,1fr))]">
        {items.map((tool) => (
          <ToolButton key={tool.label} {...tool} className="h-14 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 lg:h-16" />
        ))}
      </div>
    </div>
  ));
};

interface SidePanelProps {
  side: 'left' | 'right';
  /** Tells one page of the panel from another. */
  page: string;
  heading: string;
  tools: Tool[];
  tray: ToolTray | null;
  onClear: (() => void) | null;
  /** Under each other with a few words, instead of next to each other. */
  isList?: boolean;
  /** Something that is still going on, above everything else. */
  notice?: ReactNode;
  /** Takes the whole panel instead of the tools. */
  children?: ReactNode;
}

/** The tools and what they open, next to the video, so nothing covers it. */
export const SidePanel = ({ side, page, heading, tools, tray, onClear, isList, notice, children }: SidePanelProps) => {
  const toolsRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const shown = children ? page : `${page}-${tray?.title ?? heading}`;
  const lastRef = useRef(shown);

  useLayoutEffect(() => {
    if (lastRef.current === shown) {
      return;
    }
    lastRef.current = shown;
    const from = { opacity: 0, transform: `translateX(${side === 'left' ? -28 : 28}px)` };
    panelRef.current?.scrollTo({ top: 0, behavior: 'instant' });
    arrive(contentRef.current, from);
    arriveInTurn(toolsRef.current?.querySelectorAll('button') ?? [], from);
  }, [shown, side]);

  const getContent = () => {
    if (children) {
      return (
        <div ref={contentRef} className="flex min-h-0 flex-1 flex-col">
          {children}
        </div>
      );
    }
    return (
      <div className="px-3 pb-3">
        <ToolHeading heading={heading} tray={tray} onClear={onClear} className="sticky top-0 z-10 bg-white dark:bg-slate-950 lg:h-12" />
        {tray ? (
          <div ref={contentRef} role="group" aria-label={tray.title} className="pt-1">
            {tray.content}
          </div>
        ) : isList ? (
          <div ref={contentRef}>
            <ToolList tools={tools} />
          </div>
        ) : (
          <div ref={toolsRef}>
            <ToolSections tools={tools} />
          </div>
        )}
      </div>
    );
  };

  return (
    <aside
      ref={panelRef}
      data-tool-panel
      data-video-media={side === 'left' || undefined}
      data-video-values={side === 'right' || undefined}
      className={cn('flex min-h-0 flex-col overflow-y-auto border-slate-200 [scrollbar-width:thin] dark:border-slate-800', side === 'left' ? 'border-r' : 'border-l')}
    >
      {notice}
      {getContent()}
    </aside>
  );
};
