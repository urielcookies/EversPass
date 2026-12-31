import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Pause, Play } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import type { Player } from '@/lib/videoEditor/player';
import { cn } from '@/lib/utils';
import { formatTime } from './formatTime';

/** What the panel needs for its choices, in pixels. The rest of the screen is for the video. */
const LEAST_HEIGHT = 340;
const MOST_HEIGHT = 520;

/** Under the video, or over the tools where those are next to it. */
const useSheetPlace = (): { place: CSSProperties; isBeside: boolean } => {
  const [state, setState] = useState<{ place: CSSProperties; isBeside: boolean }>({ place: { left: 0, right: 0, bottom: 0, height: LEAST_HEIGHT }, isBeside: false });
  // Before anything inside measures itself
  useLayoutEffect(() => {
    const preview = document.querySelector('[data-editor-area]')?.parentElement;
    const tools = document.querySelector('[data-tool-panel]');
    const measure = () => {
      const beside = tools?.getBoundingClientRect();
      if (beside?.width) {
        const { left, top, width, height } = beside;
        setState({ place: { left, top, width, height }, isBeside: true });
        return;
      }
      const under = window.innerHeight - (preview?.getBoundingClientRect().bottom ?? 0);
      setState({ place: { left: 0, right: 0, bottom: 0, height: Math.min(MOST_HEIGHT, Math.max(LEAST_HEIGHT, under)) }, isBeside: false });
    };
    measure();
    const observer = new ResizeObserver(measure);
    [preview, tools].forEach((element) => element && observer.observe(element));
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);
  return state;
};

/** What can be chosen, one topic at a time. */
export const SheetTabs = <T extends string>({ tabs, tab, onChange }: { tabs: readonly T[]; tab: T; onChange: (tab: T) => void }) => {
  const { t } = usePageText();
  const rowRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = rowRef.current;
    const button = row?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (row && button) {
      row.scrollTo({ left: button.offsetLeft - (row.clientWidth - button.clientWidth) / 2, behavior: 'smooth' });
    }
  }, [tab]);
  return (
    <div ref={rowRef} role="group" aria-label={t('What to change')} className="relative flex shrink-0 gap-5 overflow-x-auto px-4 pt-1.5 [scrollbar-width:none]">
      {tabs.map((name) => (
        <button
          key={name}
          type="button"
          aria-pressed={tab === name}
          onClick={() => onChange(name)}
          className={cn(
            'h-11 shrink-0 border-b-2 text-[15px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500',
            tab === name ? 'border-sky-600 text-slate-950 dark:border-sky-300 dark:text-white' : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200',
          )}
        >
          {t(name)}
        </button>
      ))}
    </div>
  );
};

interface TextSheetProps {
  title: string;
  player: Player | null;
  isPlaying: boolean;
  length: number;
  subscribeTime: (onTime: (time: number) => void) => () => void;
  /** What there is to choose from, above the choices. */
  tabs?: ReactNode;
  children: ReactNode;
  onCancel: () => void;
  /** Something else to do with the changes. */
  other?: { name: string; onClick: () => void };
  /** What to know before that, or before being done. */
  note?: string;
  doneName?: string;
  onDone: () => void;
}

/** Choices for something on the video, which always stays in sight. */
const TextSheet = ({ title, player, isPlaying, length, subscribeTime, tabs, children, onCancel, other, note, doneName, onDone }: TextSheetProps) => {
  const { t } = usePageText();
  const { place, isBeside } = useSheetPlace();
  const clockRef = useRef<HTMLSpanElement>(null);
  const sheetRef = useRef<HTMLElement>(null);
  const PlayIcon = isPlaying ? Pause : Play;

  useEffect(() => {
    const show = (time: number) => {
      if (clockRef.current) {
        clockRef.current.textContent = formatTime(time);
      }
    };
    show(player?.getTime() ?? 0);
    return subscribeTime(show);
  }, [player, subscribeTime]);
  // So Escape works right away
  useEffect(() => sheetRef.current?.focus({ preventScroll: true }), []);

  return createPortal(
    <section
      ref={sheetRef}
      role="dialog"
      aria-label={title}
      data-beside={isBeside || undefined}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          onCancel();
        }
      }}
      style={place}
      className={cn('fixed z-[45] flex flex-col bg-white text-slate-900 focus:outline-none dark:bg-slate-950 dark:text-slate-100', !isBeside && 'pb-[env(safe-area-inset-bottom)] duration-500 ease-[cubic-bezier(0.32,0.72,0,1)] motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-16')}
    >
      {!isBeside && (
        <div className="relative flex h-11 shrink-0 items-center px-4">
          <p className="text-[13px] tabular-nums text-slate-500 dark:text-slate-400">
            <span ref={clockRef} /> / {formatTime(length)}
          </p>
          <button
            type="button"
            onClick={() => player?.toggle()}
            aria-label={t(isPlaying ? 'Pause' : 'Play')}
            className="absolute left-1/2 flex h-11 w-11 -translate-x-1/2 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
          >
            <PlayIcon className="h-5 w-5 fill-current" aria-hidden />
          </button>
        </div>
      )}
      <div className={cn('flex min-h-0 flex-1 flex-col', !isBeside && 'rounded-t-2xl border-t border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-900')}>
        {tabs}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3 [scrollbar-width:thin]">{children}</div>
        {note && <p className="shrink-0 px-4 pt-2 text-sm text-slate-600 dark:text-slate-400">{note}</p>}
        <div className={cn('flex shrink-0 items-center py-2.5', isBeside ? 'gap-1.5 px-2 [&>button]:px-2.5 [&>button]:text-[13px]' : 'gap-2 px-3')}>
          <Button type="button" variant="ghost" className="mr-auto h-10 rounded-full bg-slate-200 px-4 dark:bg-slate-800" onClick={onCancel}>
            {t('Cancel')}
          </Button>
          {other && (
            <Button type="button" variant="ghost" className="h-10 rounded-full border border-slate-300 px-4 dark:border-slate-600" onClick={other.onClick}>
              {other.name}
            </Button>
          )}
          <Button type="button" variant="ghost" className="h-10 rounded-full bg-slate-900 px-4 text-white hover:bg-slate-700 hover:text-white dark:bg-slate-100 dark:text-slate-950 dark:hover:bg-white dark:hover:text-slate-950" onClick={onDone}>
            {doneName ?? t('Done')}
          </Button>
        </div>
      </div>
    </section>,
    document.body,
  );
};

export default TextSheet;
