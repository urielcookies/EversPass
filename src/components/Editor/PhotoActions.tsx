import type { EditorProject } from '@/lib/editor/storage';
import { cn } from '@/lib/utils';

export interface PhotoActionsProps {
  projects: EditorProject[];
  openId: string | null;
  isDisabled: boolean;
  /** Null while not selecting. */
  selectedIds: ReadonlySet<string> | null;
  onSelectedChange: (ids: ReadonlySet<string> | null) => void;
  onRemove: (projects: EditorProject[]) => void;
  /** Missing while no photo is open, since there is no look to copy. */
  onApplyLook?: (projects: EditorProject[]) => void;
  onDownload: (projects: EditorProject[]) => void;
  onSend: (projects: EditorProject[]) => void;
}

interface Props extends PhotoActionsProps {
  isLarge?: boolean;
}

const actionClass =
  'shrink-0 rounded-md text-sm font-medium text-slate-700 disabled:pointer-events-none disabled:opacity-40 dark:text-slate-200';

/** Everything that can be done to many saved photos at once. */
const PhotoActions = ({
  projects,
  openId,
  isDisabled,
  selectedIds,
  onSelectedChange,
  onRemove,
  onApplyLook,
  onDownload,
  onSend,
  isLarge = false,
}: Props) => {
  const isSelecting = selectedIds !== null;
  const targets = isSelecting ? projects.filter(({ id }) => selectedIds.has(id)) : projects;
  const others = targets.filter(({ id }) => id !== openId);
  const isOne = projects.length === 1;
  const isEmpty = targets.length === 0;
  // Next to an open photo there is only room for these once photos are being picked.
  const isCollapsed = !isLarge && !isSelecting;
  const areAllSelected = isSelecting && targets.length === projects.length;
  const className = cn(
    actionClass,
    isLarge
      ? 'h-9 border border-slate-300 px-3 hover:border-slate-400 dark:border-slate-700 dark:hover:border-slate-500'
      : 'h-9 px-2.5 hover:bg-slate-100 dark:hover:bg-slate-800',
  );

  const getSendLabel = (): string => {
    if (isOne) {
      return 'Send to album';
    }
    if (isSelecting) {
      return 'Send';
    }
    return 'Send all to album';
  };

  return (
    <>
      {isSelecting && !isLarge && (
        <button
          type="button"
          className={className}
          onClick={() => onSelectedChange(new Set(areAllSelected ? [] : projects.map(({ id }) => id)))}
        >
          {areAllSelected ? 'Select none' : 'Select all'}
        </button>
      )}
      {onApplyLook && !isOne && !isCollapsed && (
        <button
          type="button"
          className={className}
          disabled={isDisabled || others.length === 0}
          title="Copy this photo's light and color to the others. Crops stay as they are."
          onClick={() => onApplyLook(others)}
        >
          Apply look
        </button>
      )}
      {(!isOne || isLarge) && !isCollapsed && (
        <button
          type="button"
          className={className}
          disabled={isDisabled || isEmpty}
          onClick={() => onDownload(targets)}
        >
          {isSelecting || isOne ? 'Download' : 'Download all'}
        </button>
      )}
      {!isCollapsed && (
        <button
          type="button"
          className={className}
          disabled={isDisabled || isEmpty}
          title="Add the edited photos to one of your albums"
          onClick={() => onSend(targets)}
        >
          {getSendLabel()}
        </button>
      )}
      {isSelecting && (
        <button
          type="button"
          className={className}
          disabled={isDisabled || isEmpty}
          onClick={() => onRemove(targets)}
        >
          Remove
        </button>
      )}
      {(!isOne || isLarge) && (
        <button
          type="button"
          // First on phones, where the row can be wider than the screen.
          className={cn(className, isSelecting && !isLarge && 'max-lg:order-first')}
          aria-pressed={isSelecting}
          onClick={() => onSelectedChange(isSelecting ? null : new Set())}
        >
          {isSelecting ? 'Cancel' : 'Select'}
        </button>
      )}
    </>
  );
};

export default PhotoActions;
