import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { SlidingMarker } from '@/components/Editor/MotionParts';
import { usePageText } from '@/i18n/usePageText';
import { arriveInTurn, RISE, RISE_MS } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { ToolButton, type Tool } from './controls';
import { MoreButton, MoreRow } from './AdjustPanel';

/** What the tools change: every clip, one clip, or a person, a thing or a color in it. */
export const SCOPES = ['whole', 'clip', 'part'] as const;
export type WorkScope = (typeof SCOPES)[number];
const SCOPE_NAMES: Record<WorkScope, string> = { whole: 'Whole video', clip: 'This clip', part: 'Pick a thing' };

export interface WorkGroup {
  name: string;
  tools?: Tool[];
  /** Instead of tools. */
  content?: ReactNode;
}

/** Fingers get 44 pixels, also where a button looks smaller. */
const TALL_TAP = "relative before:absolute before:-inset-y-[3px] before:inset-x-0 before:content-['']";

const ScopeSwitch = ({ scope, onScope }: { scope: WorkScope; onScope: (scope: WorkScope) => void }) => {
  const { t } = usePageText();
  return (
    <div role="group" aria-label={t('What to change')} className="relative flex shrink-0 rounded-md bg-slate-100 p-[3px] dark:bg-slate-800">
      <SlidingMarker className="inset-y-[3px] w-[var(--marker-width)] translate-x-[var(--marker-x)] rounded bg-white shadow-sm dark:bg-slate-100" />
      {SCOPES.map((item) => (
        <button
          key={item}
          type="button"
          aria-pressed={item === scope}
          onClick={() => onScope(item)}
          className={cn(
            'h-[38px] flex-auto whitespace-nowrap rounded px-1.5 text-[13px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500',
            TALL_TAP,
            item === scope ? 'text-slate-950' : 'text-slate-600 hover:text-slate-950 dark:text-slate-400 dark:hover:text-white',
          )}
        >
          {t(SCOPE_NAMES[item])}
        </button>
      ))}
    </div>
  );
};

/** They are always there, whatever group is open. With room only for their icons next to the groups. */
const ActionButton = ({ label, icon: Icon, onClick, isDisabled, isOn, isRed }: Tool) => {
  const { t } = usePageText();
  return (
    <button
      type="button"
      disabled={isDisabled}
      aria-pressed={isOn}
      onClick={onClick}
      title={t(label)}
      className={cn(
        'flex h-11 min-w-11 flex-1 items-center justify-center gap-1.5 rounded-md px-2 text-[13px] font-semibold text-slate-700 transition-colors hover:bg-slate-100 disabled:pointer-events-none disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500 aria-pressed:text-sky-700 dark:text-slate-300 dark:hover:bg-slate-800 dark:aria-pressed:text-sky-300 [[data-sideways]_&]:w-11 [[data-sideways]_&]:flex-none [[data-sideways]_&]:px-0',
        isRed && 'text-red-600 dark:text-red-400',
      )}
    >
      <Icon className="h-[19px] w-[19px] shrink-0" strokeWidth={1.75} aria-hidden />
      <span className="[[data-sideways]_&]:sr-only">{t(label)}</span>
    </button>
  );
};

interface WorkPanelProps {
  scope: WorkScope;
  onScope: (scope: WorkScope) => void;
  groups: WorkGroup[];
  /** The name of the open one. */
  group: string;
  onGroup: (name: string) => void;
  /** They are steps, and this is their order. */
  isNumbered?: boolean;
  /** Every group shows, one under the other, where there's room for that. */
  isStacked?: boolean;
  actions: Tool[];
  /** For a part of the picture, which has no groups. */
  children?: ReactNode;
}

const StepNumber = ({ number, isOn }: { number: number; isOn: boolean }) => (
  <span aria-hidden className={cn('flex h-[17px] w-[17px] items-center justify-center rounded-full border-[1.5px] border-current text-[10.5px] font-bold leading-none', isOn && 'border-slate-950 bg-slate-950 text-white dark:border-white dark:bg-white dark:text-slate-950')}>
    {number}
  </span>
);

const ToolGrid = ({ tools }: { tools: Tool[] | undefined }) =>
  tools?.map((tool) => <ToolButton key={tool.label} {...tool} className="h-16 rounded-md px-0.5 hover:bg-slate-100 dark:hover:bg-slate-800 [[data-sideways]_&]:h-[3.75rem] [[data-stacked]_&]:h-14" />);

const GRID = '-mx-1.5 grid grid-cols-[repeat(auto-fill,minmax(4.4rem,1fr))]';

/** All tools of a tab: first what they change, then groups of a few tools. */
const WorkPanel = ({ scope, onScope, groups, group, onGroup, isNumbered, isStacked, actions, children }: WorkPanelProps) => {
  const { t } = usePageText();
  const toolsRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const open = groups.find(({ name }) => name === group) ?? groups[0];
  const shown = `${scope} ${children ? '' : isStacked ? isNumbered : open?.name}`;
  const lastRef = useRef(shown);
  useLayoutEffect(() => {
    if (lastRef.current !== shown) {
      lastRef.current = shown;
      contentRef.current?.scrollTo({ top: 0, behavior: 'instant' });
      arriveInTurn((toolsRef.current ?? contentRef.current)?.children ?? [], { opacity: 0, transform: 'translateY(20px)' }, { duration: RISE_MS, easing: RISE });
    }
  }, [shown]);

  return (
    <>
      <div className="shrink-0 px-3 pt-2">
        <ScopeSwitch scope={scope} onScope={onScope} />
        {!children && isStacked && actions.length > 0 && (
          <div className="flex pt-1">
            {actions.map((tool) => (
              <ActionButton key={tool.label} {...tool} />
            ))}
          </div>
        )}
        {!children && !isStacked && (
          <div className="mt-1 flex flex-wrap items-center border-b border-slate-200 dark:border-slate-800">
            <div role="group" aria-label={t('Tools')} className="relative flex min-w-0 flex-1 basis-full [[data-sideways]_&]:basis-0">
              <SlidingMarker className="-bottom-px h-0.5 w-[var(--marker-width)] translate-x-[var(--marker-x)] bg-slate-950 dark:bg-white" />
              {groups.map(({ name }, index) => (
                <button
                  key={name}
                  type="button"
                  aria-pressed={name === open?.name}
                  onClick={() => onGroup(name)}
                  className={cn(
                    'relative flex h-11 flex-auto items-center justify-center gap-1.5 whitespace-nowrap px-1 text-[13px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500',
                    name === open?.name ? 'text-slate-950 dark:text-white' : 'text-slate-600 hover:text-slate-950 dark:text-slate-400 dark:hover:text-white',
                  )}
                >
                  {isNumbered && <StepNumber number={index + 1} isOn={name === open?.name} />}
                  {t(name)}
                </button>
              ))}
            </div>
            {actions.length > 0 && (
              <div className="flex shrink-0 basis-full border-t border-slate-200 dark:border-slate-800 [[data-sideways]_&]:basis-auto [[data-sideways]_&]:border-0">
                {actions.map((tool) => (
                  <ActionButton key={tool.label} {...tool} />
                ))}
              </div>
            )}
          </div>
        )}
      </div>
      <div ref={contentRef} data-work-tools data-stacked={isStacked || undefined} className="min-h-0 flex-1 overflow-y-auto px-3 pb-3 [scrollbar-width:thin] [[data-sideways]_&]:pb-1">
        {children ||
          (isStacked
            ? groups.map(({ name, tools, content }, index) => (
                <section key={name} data-group={name} aria-label={t(name)} className="border-t border-slate-200 pb-1.5 pt-2.5 first:border-0 first:pt-2 dark:border-slate-800">
                  <h3 className="flex items-center gap-1.5 pb-0.5 text-[13px] font-semibold">
                    {isNumbered && <StepNumber isOn number={index + 1} />}
                    {t(name)}
                  </h3>
                  {content ??
                    (isNumbered ? (
                      <MoreRow>
                        {tools?.map((tool) => (
                          <MoreButton key={tool.label} {...tool} />
                        ))}
                      </MoreRow>
                    ) : (
                      <div className={GRID}>
                        <ToolGrid tools={tools} />
                      </div>
                    ))}
                </section>
              ))
            : (open?.content ?? (
                <div ref={toolsRef} className={cn(GRID, 'pt-0.5')}>
                  <ToolGrid tools={open?.tools} />
                </div>
              )))}
      </div>
    </>
  );
};

export default WorkPanel;
