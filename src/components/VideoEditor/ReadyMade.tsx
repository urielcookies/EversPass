import { useEffect, useMemo, useRef, useState } from 'react';
import { clamp } from 'lodash-es';
import { usePageText } from '@/i18n/usePageText';
import { READY_GROUPS, type ReadyTitle } from '@/lib/videoEditor/readyTitles';
import type { TitleText } from '@/lib/videoEditor/types';
import { cn } from '@/lib/utils';
import TitlePreview from './TitlePreview';

/** The words that show what a finished title is for, in the language of the page. */
export const useSample = () => {
  const { t } = usePageText();
  return ({ sample }: ReadyTitle): Pick<TitleText, 'title' | 'subtitle'> => ({ title: t(sample.title), subtitle: t(sample.subtitle) });
};

const ReadyButton = ({ ready, isChosen, onChoose }: { ready: ReadyTitle; isChosen: boolean; onChoose: () => void }) => {
  const { t } = usePageText();
  const { id, color, name, sample } = ready;
  const [title, subtitle] = [t(sample.title), t(sample.subtitle)];
  const text = useMemo<TitleText>(() => ({ title, subtitle, design: id, color }), [color, id, subtitle, title]);
  return (
    <button
      type="button"
      aria-label={t(name)}
      aria-pressed={isChosen}
      onClick={onChoose}
      className={cn('overflow-hidden rounded-md border border-slate-700 bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500', isChosen && 'border-amber-400 ring-1 ring-inset ring-amber-400')}
    >
      <TitlePreview text={text} moves="start" className="h-[5.25rem]" />
    </button>
  );
};

/** Finished titles, one group at a time. */
const ReadyMade = ({ design, onChoose }: { design: string | undefined; onChoose: (ready: ReadyTitle) => void }) => {
  const { t } = usePageText();
  const [group, setGroup] = useState(() => Math.max(0, READY_GROUPS.findIndex(({ titles }) => titles.some(({ id }) => id === design))));
  const pagesRef = useRef<HTMLDivElement>(null);
  const namesRef = useRef<HTMLDivElement>(null);
  const firstRef = useRef(group);

  useEffect(() => {
    const pages = pagesRef.current;
    pages?.scrollTo({ left: firstRef.current * pages.clientWidth });
  }, []);
  useEffect(() => {
    const names = namesRef.current;
    const button = names?.children[group] as HTMLElement | undefined;
    if (names && button) {
      names.scrollTo({ left: button.offsetLeft - (names.clientWidth - button.clientWidth) / 2, behavior: 'smooth' });
    }
  }, [group]);

  return (
    <div className="space-y-3">
      <div ref={namesRef} role="group" aria-label={t('What it is for')} className="relative -mx-4 flex gap-1.5 overflow-x-auto px-4 [scrollbar-width:none]">
        {READY_GROUPS.map(({ name }, index) => (
          <button
            key={name}
            type="button"
            aria-pressed={group === index}
            onClick={() => pagesRef.current?.scrollTo({ left: index * pagesRef.current.clientWidth, behavior: 'smooth' })}
            className={cn(
              'h-9 shrink-0 rounded-full border px-3.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500',
              group === index ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-950' : 'border-slate-300 dark:border-slate-700',
            )}
          >
            {t(name)}
          </button>
        ))}
      </div>
      <div
        ref={pagesRef}
        onScroll={({ currentTarget: { scrollLeft, clientWidth } }) => setGroup(clamp(Math.round(scrollLeft / Math.max(1, clientWidth)), 0, READY_GROUPS.length - 1))}
        className="-mx-4 flex snap-x snap-mandatory items-start overflow-x-auto overscroll-x-contain [scrollbar-width:none]"
      >
        {READY_GROUPS.map(({ name, titles }) => (
          <div key={name} role="group" aria-label={t(name)} className="grid w-full shrink-0 snap-start snap-always grid-cols-[repeat(auto-fill,minmax(max(7rem,min(50%-0.25rem,11rem)),1fr))] gap-2 px-4">
            {titles.map((ready) => (
              <ReadyButton key={ready.id} ready={ready} isChosen={ready.id === design} onChoose={() => onChoose(ready)} />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
};

export default ReadyMade;
