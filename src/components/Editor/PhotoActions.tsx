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
  'shrink-0 rounded-md border border-slate-300 font-medium text-slate-700 hover:border-slate-400 disabled:pointer-events-none disabled:opacity-40 dark:border-slate-700 dark:text-slate-200 dark:hover:border-slate-500';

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
  const className = cn(actionClass, isLarge ? 'h-9 px-3 text-sm' : 'h-8 px-2.5 text-xs');

  const getSendLabel = (): string => {
    if (isOne) {
      return 'Send to album';
    }
    if (isSelecting) {
      return 'Send';
    }
    return isLarge ? 'Send all to album' : 'Send all';
  };

  return (
    <>
      {onApplyLook && !isOne && (
        <button
          type="button"
          className={className}
          disabled={isDisabled || others.length === 0}
          title="Copy this photo's light and color to the others. Crops stay as they are."
          onClick={() => onApplyLook(others)}
        >
          {isSelecting ? 'Apply look' : 'Apply look to all'}
        </button>
      )}
      {(!isOne || isLarge) && (
        <button
          type="button"
          className={className}
          disabled={isDisabled || isEmpty}
          onClick={() => onDownload(targets)}
        >
          {isSelecting || isOne ? 'Download' : 'Download all'}
        </button>
      )}
      <button
        type="button"
        className={className}
        disabled={isDisabled || isEmpty}
        title="Add the edited photos to one of your albums"
        onClick={() => onSend(targets)}
      >
        {getSendLabel()}
      </button>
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
          className={className}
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
