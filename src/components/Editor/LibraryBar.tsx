import { Search, X } from 'lucide-react';
import FilterMenu, { barButtonClass, SortMenu } from '@/components/Editor/FilterMenu';
import FolderMenu, { type FolderActions } from '@/components/Editor/FolderMenu';
import { usePageText } from '@/i18n/usePageText';
import type { LibraryView } from '@/lib/editor/library';
import type { EditorProject, Folder } from '@/lib/editor/storage';
import { cn } from '@/lib/utils';

export interface LibraryBarProps extends FolderActions {
  /** Every saved photo, shown or not. */
  allProjects: EditorProject[];
  view: LibraryView;
  isDisabled: boolean;
  onViewChange: (view: LibraryView) => void;
  onRenameFolder: (folder: Folder) => void;
  onDeleteFolder: (folder: Folder) => void;
}

/** Finds photos: by folder, name, filters and order. */
const LibraryBar = ({
  allProjects,
  folders,
  view,
  isDisabled,
  onViewChange,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
}: LibraryBarProps) => {
  const { t } = usePageText('editor');
  return (
    <div className="mb-5 flex items-center gap-2">
      <FolderMenu
        allProjects={allProjects}
        folders={folders}
        value={view.folderId}
        isDisabled={isDisabled}
        onSelect={(folderId) => onViewChange({ ...view, folderId })}
        onCreateFolder={onCreateFolder}
        onRename={onRenameFolder}
        onDelete={onDeleteFolder}
        className={cn(barButtonClass, 'min-w-0 max-sm:max-w-[40%] max-sm:gap-1.5 max-sm:px-2.5 sm:w-52')}
      />
      <div className="relative min-w-0 flex-1 sm:mr-auto sm:max-w-xs">
        <Search
          aria-hidden
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500 dark:text-slate-400 max-sm:left-2.5"
          strokeWidth={1.75}
        />
        <input
          // Not a search field, because browsers add their own clear button to those.
          type="text"
          inputMode="search"
          autoComplete="off"
          spellCheck={false}
          value={view.search}
          onChange={(event) => onViewChange({ ...view, search: event.target.value })}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              onViewChange({ ...view, search: '' });
            }
          }}
          placeholder={t('Search')}
          aria-label={t('Search by name')}
          className={cn(
            view.search ? 'pr-8' : 'pr-2',
            'h-10 w-full rounded-md border border-slate-300 bg-transparent pl-9 text-base text-slate-900 placeholder:text-slate-500 focus-visible:border-sky-600 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-sky-600 dark:border-slate-700 dark:text-slate-100 dark:placeholder:text-slate-400 dark:focus-visible:border-sky-400 dark:focus-visible:ring-sky-400 max-sm:pl-8 sm:h-9 sm:text-sm',
          )}
        />
        {view.search && (
          <button
            type="button"
            onClick={() => onViewChange({ ...view, search: '' })}
            aria-label={t('Clear search')}
            className="absolute right-0 top-0 flex h-full w-8 items-center justify-center text-slate-600 hover:text-slate-950 dark:text-slate-400 dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
      <FilterMenu
        filters={view.filters}
        isDisabled={isDisabled}
        onChange={(filters) => onViewChange({ ...view, filters })}
      />
      <SortMenu
        sort={view.sort}
        isReversed={view.isReversed}
        isDisabled={isDisabled}
        onChange={(sort, isReversed) => onViewChange({ ...view, sort, isReversed })}
      />
    </div>
  );
};

export default LibraryBar;
