import type { ReactNode } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { ArrowDownUp, Check, SlidersHorizontal, type LucideIcon } from 'lucide-react';
import { usePageText } from '@/i18n/usePageText';
import { countFilters, MAX_RATING, NO_FILTERS, type LibraryFilters, type SortKey } from '@/lib/editor/library';
import { cn } from '@/lib/utils';

export const barButtonClass =
  'flex h-10 items-center gap-2 rounded-md border border-slate-300 px-3 text-sm font-medium text-slate-800 hover:border-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 disabled:pointer-events-none disabled:opacity-40 dark:border-slate-700 dark:text-slate-200 dark:hover:border-slate-500 sm:h-9';

interface BarPanelProps {
  title: string;
  icon: LucideIcon;
  /** Shown on the button while something is on. */
  count?: number;
  isDisabled: boolean;
  children: ReactNode;
}

/** Opens under its button, or from the bottom of the screen on phones. */
const BarPanel = ({ title, icon: Icon, count = 0, isDisabled, children }: BarPanelProps) => {
  const { t } = usePageText('editor');
  return (
    <DialogPrimitive.Root modal={false}>
      <div className="relative shrink-0">
        <DialogPrimitive.Trigger
          disabled={isDisabled}
          aria-label={count > 0 ? t('{name}, {count} on', { name: title, count }) : title}
          className={cn(
            barButtonClass,
            'max-sm:w-10 max-sm:justify-center max-sm:px-0',
            count > 0 && 'border-sky-600 text-sky-800 dark:border-sky-400 dark:text-sky-200',
          )}
        >
          <Icon className="h-4 w-4 shrink-0" strokeWidth={1.75} />
          <span className="max-sm:hidden">{title}</span>
          {count > 0 && <span className="text-xs tabular-nums max-sm:hidden">{count}</span>}
        </DialogPrimitive.Trigger>
        <DialogPrimitive.Content
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            (event.currentTarget as HTMLElement).focus();
          }}
          className="group/panel z-30 focus:outline-none max-sm:fixed max-sm:inset-0 max-sm:bottom-[var(--tabs-height)] max-sm:flex max-sm:flex-col max-sm:justify-end sm:absolute sm:right-0 sm:top-full sm:mt-1.5"
        >
          <DialogPrimitive.Close aria-hidden tabIndex={-1} className="absolute inset-0 bg-black/60 sm:hidden" />
          <div className="relative max-h-[85%] overflow-y-auto border-slate-200 bg-white p-5 pb-[calc(1.25rem+var(--safe-bottom))] text-slate-900 shadow-xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 max-sm:rounded-t-xl max-sm:border-t sm:w-80 sm:rounded-lg sm:border sm:p-4">
            <div className="mb-4 flex items-center justify-between sm:hidden">
              <DialogPrimitive.Title className="text-lg font-semibold">{title}</DialogPrimitive.Title>
              <DialogPrimitive.Close className="-mr-2 h-10 px-2 text-sm font-semibold">{t('Done')}</DialogPrimitive.Close>
            </div>
            {children}
          </div>
        </DialogPrimitive.Content>
      </div>
    </DialogPrimitive.Root>
  );
};

interface ChoiceRowProps<T extends string | number | boolean> {
  label: string;
  value: T;
  choices: { value: T; label: string }[];
  onChange: (value: T) => void;
}

const ChoiceRow = <T extends string | number | boolean>({ label, value, choices, onChange }: ChoiceRowProps<T>) => (
  <div role="group" aria-label={label}>
    <p className="mb-1.5 text-xs text-slate-600 dark:text-slate-400">{label}</p>
    <div className="flex gap-px overflow-hidden rounded-md bg-slate-200 p-0.5 dark:bg-slate-950">
      {choices.map((choice) => (
        <button
          key={String(choice.value)}
          type="button"
          aria-pressed={choice.value === value}
          onClick={() => onChange(choice.value)}
          className={cn(
            'h-10 min-w-0 flex-auto truncate rounded px-2 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500 sm:h-8',
            choice.value === value
              ? 'bg-white text-slate-950 dark:bg-slate-700 dark:text-white'
              : 'text-slate-600 hover:text-slate-950 dark:text-slate-400 dark:hover:text-white',
          )}
        >
          {choice.label}
        </button>
      ))}
    </div>
  </div>
);

interface FilterMenuProps {
  filters: LibraryFilters;
  isDisabled: boolean;
  onChange: (filters: LibraryFilters) => void;
}

const FilterMenu = ({ filters, isDisabled, onChange }: FilterMenuProps) => {
  const { t } = usePageText('editor');
  const count = countFilters(filters);
  return (
    <BarPanel title={t('Filter')} icon={SlidersHorizontal} count={count} isDisabled={isDisabled}>
      <div className="space-y-4">
        <ChoiceRow
          label={t('Favorites')}
          value={filters.onlyFavorites}
          choices={[
            { value: false, label: t('Any') },
            { value: true, label: t('Only favorites') },
          ]}
          onChange={(onlyFavorites) => onChange({ ...filters, onlyFavorites })}
        />
        <ChoiceRow
          label={t('Stars')}
          value={filters.minRating}
          choices={[
            { value: 0, label: t('Any') },
            ...Array.from({ length: MAX_RATING }, (_, index) => ({
              value: index + 1,
              label: index + 1 < MAX_RATING ? `${index + 1}+` : String(MAX_RATING),
            })),
          ]}
          onChange={(minRating) => onChange({ ...filters, minRating })}
        />
        <ChoiceRow
          label={t('Edits')}
          value={filters.edits}
          choices={[
            { value: 'any', label: t('Any') },
            { value: 'edited', label: t('Edited') },
            { value: 'unedited', label: t('Not edited') },
          ]}
          onChange={(edits) => onChange({ ...filters, edits })}
        />
        <ChoiceRow
          label={t('File type')}
          value={filters.type}
          choices={[
            { value: 'any', label: t('Any') },
            { value: 'raw', label: 'RAW' },
            { value: 'other', label: 'JPEG, PNG' },
          ]}
          onChange={(type) => onChange({ ...filters, type })}
        />
        <button
          type="button"
          disabled={count === 0}
          onClick={() => onChange(NO_FILTERS)}
          className="h-9 text-sm font-medium text-slate-700 underline underline-offset-4 disabled:opacity-40 dark:text-slate-200"
        >
          {t('Clear filters')}
        </button>
      </div>
    </BarPanel>
  );
};

const SORTS: { sort: SortKey; label: string }[] = [
  { sort: 'added', label: 'Date added' },
  { sort: 'taken', label: 'Date taken' },
  { sort: 'name', label: 'Name' },
  { sort: 'rating', label: 'Stars' },
];

/** What each order starts with, then the same reversed. */
const DIRECTIONS: Record<SortKey, [string, string]> = {
  added: ['Newest first', 'Oldest first'],
  taken: ['Newest first', 'Oldest first'],
  name: ['A to Z', 'Z to A'],
  rating: ['Most first', 'Fewest first'],
};

interface SortMenuProps {
  sort: SortKey;
  isReversed: boolean;
  isDisabled: boolean;
  onChange: (sort: SortKey, isReversed: boolean) => void;
}

export const SortMenu = ({ sort, isReversed, isDisabled, onChange }: SortMenuProps) => {
  const { t } = usePageText('editor');
  return (
    <BarPanel title={t('Sort')} icon={ArrowDownUp} isDisabled={isDisabled}>
      <div role="group" aria-label={t('Sort')} className="mb-4">
        {SORTS.map((item) => (
          <button
            key={item.sort}
            type="button"
            aria-pressed={item.sort === sort}
            onClick={() => onChange(item.sort, false)}
            className={cn(
              'flex h-11 w-full items-center justify-between rounded text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 sm:h-9',
              item.sort === sort
                ? 'font-semibold text-slate-950 dark:text-white'
                : 'text-slate-700 hover:text-slate-950 dark:text-slate-300 dark:hover:text-white',
            )}
          >
            {t(item.label)}
            {item.sort === sort && <Check aria-hidden className="h-4 w-4" />}
          </button>
        ))}
      </div>
      <ChoiceRow
        label={t('Order')}
        value={isReversed}
        choices={DIRECTIONS[sort].map((label, index) => ({ value: index === 1, label: t(label) }))}
        onChange={(next) => onChange(sort, next)}
      />
    </BarPanel>
  );
};

export default FilterMenu;
