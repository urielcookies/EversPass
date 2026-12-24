import { useState, type FormEvent } from 'react';
import { ChevronDown, Folder as FolderIcon, FolderPlus, Images, Pencil, Trash2 } from 'lucide-react';
import EditorDialog from '@/components/Editor/EditorDialog';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { usePageText } from '@/i18n/usePageText';
import { ALL_FOLDERS, isInFolder, NO_FOLDER } from '@/lib/editor/library';
import type { EditorProject, Folder } from '@/lib/editor/storage';
import { cn } from '@/lib/utils';

const MAX_NAME_LENGTH = 60;

export interface FolderActions {
  folders: Folder[];
  /** Asks for a name first. The photos passed along move into the new folder. */
  onCreateFolder: (photosToMove: EditorProject[]) => void;
}

interface FolderMenuProps extends FolderActions {
  /** Every saved photo, to count what each folder holds. */
  allProjects: EditorProject[];
  value: string;
  isDisabled: boolean;
  onSelect: (folderId: string) => void;
  onRename: (folder: Folder) => void;
  onDelete: (folder: Folder) => void;
  className?: string;
}

const itemClass = 'min-h-10 gap-2.5 px-2.5 sm:min-h-9';

const FolderMenu = ({
  folders,
  allProjects,
  value,
  isDisabled,
  onSelect,
  onCreateFolder,
  onRename,
  onDelete,
  className,
}: FolderMenuProps) => {
  const { t } = usePageText('editor');
  const open = folders.find(({ id }) => id === value);
  const choices = [
    { id: ALL_FOLDERS, name: t('All photos') },
    ...(folders.length > 0 ? [{ id: NO_FOLDER, name: t('No folder') }] : []),
    ...folders,
  ];

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger disabled={isDisabled} className={className} aria-label={t('Folder')}>
        <FolderIcon className="h-4 w-4 shrink-0" strokeWidth={1.75} />
        <span className="truncate">{choices.find(({ id }) => id === value)?.name}</span>
        <ChevronDown className="ml-auto h-4 w-4 shrink-0 opacity-60" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64 max-w-[calc(100vw-2rem)]">
        {choices.map(({ id, name }) => (
          <DropdownMenuItem
            key={id}
            aria-current={id === value}
            onSelect={() => onSelect(id)}
            className={cn(itemClass, id === value && 'font-semibold')}
          >
            {id === ALL_FOLDERS ? <Images strokeWidth={1.75} /> : <FolderIcon strokeWidth={1.75} />}
            <span className="truncate">{name}</span>
            <span className="ml-auto pl-2 text-xs font-normal tabular-nums text-slate-500 dark:text-slate-400">
              {allProjects.filter((project) => isInFolder(project, id)).length}
            </span>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem className={itemClass} onSelect={() => onCreateFolder([])}>
          <FolderPlus strokeWidth={1.75} />
          {t('New folder')}
        </DropdownMenuItem>
        {open && (
          <>
            <DropdownMenuItem className={itemClass} onSelect={() => onRename(open)}>
              <Pencil strokeWidth={1.75} />
              {t('Rename folder')}
            </DropdownMenuItem>
            <DropdownMenuItem className={itemClass} onSelect={() => onDelete(open)}>
              <Trash2 strokeWidth={1.75} />
              {t('Delete folder')}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

interface FolderNameDialogProps {
  /** Missing for a new folder. */
  folder?: Folder;
  folders: Folder[];
  onSave: (name: string) => void;
  onClose: () => void;
}

export const FolderNameDialog = ({ folder, folders, onSave, onClose }: FolderNameDialogProps) => {
  const { t } = usePageText('editor');
  const [name, setName] = useState(folder?.name ?? '');
  const trimmed = name.trim();
  const isTaken = folders.some(
    (item) => item.id !== folder?.id && item.name.toLowerCase() === trimmed.toLowerCase(),
  );

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (trimmed && !isTaken) {
      onSave(trimmed);
    }
  };

  return (
    <EditorDialog
      title={t(folder ? 'Rename folder' : 'New folder')}
      description={t('Folders are only for you, in this browser.')}
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="space-y-3">
        <Input
          autoFocus
          value={name}
          maxLength={MAX_NAME_LENGTH}
          onChange={(event) => setName(event.target.value)}
          placeholder={t('Folder name')}
          aria-label={t('Folder name')}
          aria-invalid={isTaken}
          className="h-10"
        />
        {isTaken && (
          <p role="alert" className="text-sm text-red-700 dark:text-red-400">
            {t('You already have a folder with that name.')}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" className="px-4" onClick={onClose}>
            {t('Cancel')}
          </Button>
          <Button type="submit" variant="primary-cta" className="px-4" disabled={!trimmed || isTaken}>
            {t(folder ? 'Save' : 'Create')}
          </Button>
        </div>
      </form>
    </EditorDialog>
  );
};

export default FolderMenu;
