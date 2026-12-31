import { useRef } from 'react';
import { FolderInput, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { useGlide } from '@/lib/motion';

interface OwnItem {
  id: string;
  name: string;
  hint?: string;
  isEverywhere: boolean;
}

interface OwnListProps {
  items: OwnItem[];
  /** Missing where there is nothing to choose. */
  onChoose?: (id: string) => void;
  onShare: (id: string) => void;
  onRemove: (id: string) => void;
}

/** What someone added or saved: first for this project only, and then for all of them. */
const OwnList = ({ items, onChoose, onShare, onRemove }: OwnListProps) => {
  const { t } = usePageText();
  const listRef = useRef<HTMLDivElement>(null);
  const groups = [
    { title: 'This project', items: items.filter(({ isEverywhere }) => !isEverywhere) },
    { title: 'All projects', items: items.filter(({ isEverywhere }) => isEverywhere) },
  ].filter((group) => group.items.length > 0);
  useGlide(listRef, groups.map((group) => `${group.title}:${group.items.map(({ id }) => id).join()}`).join());

  return (
    <div ref={listRef} className="relative space-y-3">
      {groups.map(({ title, items: own }) => (
        <section key={title} aria-label={t(title)}>
          <h3 className="mb-1 text-xs font-semibold text-slate-600 dark:text-slate-400">{t(title)}</h3>
          <ul className="divide-y divide-slate-200 border-y border-slate-200 dark:divide-slate-800 dark:border-slate-800">
            {own.map(({ id, name, hint, isEverywhere }) => {
              const words = (
                <>
                  <span className="block truncate text-sm">{name}</span>
                  {hint && <span className="block truncate text-xs text-slate-600 dark:text-slate-400">{hint}</span>}
                </>
              );
              return (
                <li key={id} data-glide={id} className="flex min-h-12 flex-wrap items-center gap-x-1">
                  {onChoose ? (
                    <button type="button" onClick={() => onChoose(id)} className="min-h-12 min-w-0 flex-1 basis-36 rounded-md px-2 text-left hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500 dark:hover:bg-slate-800">
                      {words}
                    </button>
                  ) : (
                    <div className="min-w-0 flex-1 basis-36">{words}</div>
                  )}
                  {!isEverywhere && (
                    <Button variant="ghost" className="h-10 shrink-0 gap-1.5 px-2 text-[13px]" onClick={() => onShare(id)} aria-label={`${name}: ${t('Use in all projects')}`}>
                      <FolderInput className="!size-4" />
                      {t('Use in all projects')}
                    </Button>
                  )}
                  <Button variant="ghost" size="icon" className="ml-auto h-10 w-10 shrink-0" onClick={() => onRemove(id)} aria-label={t('Remove {name}', { name })}>
                    <Trash2 className="!size-4" />
                  </Button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
};

export default OwnList;
