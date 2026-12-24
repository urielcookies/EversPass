import { useEffect, useState } from 'react';
import { Check, X } from 'lucide-react';
import { renderThumbnail } from '@/lib/editor/exportImage';
import { getEdits, type EditorProject } from '@/lib/editor/storage';
import { cn } from '@/lib/utils';

interface PhotoStripProps {
  projects: EditorProject[];
  openId: string | null;
  isDisabled: boolean;
  /** Null while not selecting. */
  selectedIds: ReadonlySet<string> | null;
  onSelectedChange: (ids: ReadonlySet<string> | null) => void;
  onOpen: (id: string) => void;
  onRemove: (projects: EditorProject[]) => void;
  /** Missing while no photo is open, since there is no look to copy. */
  onApplyLook?: (projects: EditorProject[]) => void;
  onDownload: (projects: EditorProject[]) => void;
  onSend: (projects: EditorProject[]) => void;
}

const actionClass =
  'h-8 shrink-0 rounded-md border border-slate-300 px-2.5 text-xs font-medium text-slate-700 hover:border-slate-400 disabled:pointer-events-none disabled:opacity-40 dark:border-slate-700 dark:text-slate-200 dark:hover:border-slate-500';

const Thumbnail = ({ project }: { project: EditorProject }) => {
  const [url, setUrl] = useState<string>();
  const { thumbnail, name } = project;
  // Lists are reloaded often, so compare the edits by value to avoid redrawing every picture.
  const editsKey = JSON.stringify(getEdits(project));

  useEffect(() => {
    let isCurrent = true;
    let objectUrl: string | undefined;
    const show = (picture: Blob) => {
      if (isCurrent) {
        objectUrl = URL.createObjectURL(picture);
        setUrl(objectUrl);
      }
    };
    renderThumbnail(thumbnail, JSON.parse(editsKey)).then(show, () => show(thumbnail));
    return () => {
      isCurrent = false;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
    // The picture itself never changes for a given photo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id, editsKey]);

  return <img src={url} alt={name} className="h-16 w-16 object-cover" />;
};

const PhotoStrip = ({
  projects,
  openId,
  isDisabled,
  selectedIds,
  onSelectedChange,
  onOpen,
  onRemove,
  onApplyLook,
  onDownload,
  onSend,
}: PhotoStripProps) => {
  const isSelecting = selectedIds !== null;
  const targets = isSelecting ? projects.filter(({ id }) => selectedIds.has(id)) : projects;
  const others = targets.filter(({ id }) => id !== openId);

  const getTitle = (): string => {
    if (isSelecting) {
      return `${targets.length} selected`;
    }
    return projects.length > 1 ? `${projects.length} saved photos` : 'Saved in this browser';
  };

  const getSendLabel = (): string => {
    if (projects.length === 1) {
      return 'Send to session';
    }
    return isSelecting ? 'Send' : 'Send all';
  };

  const toggle = (id: string) => {
    const next = new Set(selectedIds);
    if (!next.delete(id)) {
      next.add(id);
    }
    onSelectedChange(next);
  };

  const sendButton = (
    <button
      type="button"
      className={actionClass}
      disabled={isDisabled || targets.length === 0}
      title="Add the edited photos to one of your sessions"
      onClick={() => onSend(targets)}
    >
      {getSendLabel()}
    </button>
  );

  return (
    <section aria-label="Saved photos" className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <h2 className="mr-auto w-full shrink-0 lg:w-auto pr-2 text-xs font-medium text-slate-500 dark:text-slate-400">
          {getTitle()}
        </h2>
        {projects.length === 1 && sendButton}
        {projects.length > 1 && (
          <>
            {onApplyLook && (
              <button
                type="button"
                className={actionClass}
                disabled={isDisabled || others.length === 0}
                title="Copy this photo's light and color to the others. Crops stay as they are."
                onClick={() => onApplyLook(others)}
              >
                {isSelecting ? 'Apply look' : 'Apply look to all'}
              </button>
            )}
            <button
              type="button"
              className={actionClass}
              disabled={isDisabled || targets.length === 0}
              onClick={() => onDownload(targets)}
            >
              {isSelecting ? 'Download' : 'Download all'}
            </button>
            {sendButton}
            {isSelecting && (
              <button
                type="button"
                className={actionClass}
                disabled={isDisabled || targets.length === 0}
                onClick={() => onRemove(targets)}
              >
                Remove
              </button>
            )}
            <button
              type="button"
              className={actionClass}
              aria-pressed={isSelecting}
              onClick={() => onSelectedChange(isSelecting ? null : new Set())}
            >
              {isSelecting ? 'Cancel' : 'Select'}
            </button>
          </>
        )}
      </div>
      {projects.length === 0 ? (
        <p className="text-sm text-slate-500 dark:text-slate-400">No saved photos yet.</p>
      ) : (
        <ul className="flex gap-2 overflow-x-auto pb-1">
          {projects.map((project) => {
            const isSelected = selectedIds?.has(project.id) ?? false;
            return (
              <li key={project.id} className="relative shrink-0">
                <button
                  type="button"
                  onClick={() => (isSelecting ? toggle(project.id) : onOpen(project.id))}
                  disabled={isDisabled}
                  aria-current={project.id === openId}
                  aria-pressed={isSelecting ? isSelected : undefined}
                  title={project.name}
                  className={cn(
                    'block overflow-hidden rounded-md border-2',
                    (isSelecting ? isSelected : project.id === openId)
                      ? 'border-sky-500'
                      : 'border-transparent',
                  )}
                >
                  <Thumbnail project={project} />
                </button>
                {isSelecting ? (
                  <span
                    aria-hidden
                    className={cn(
                      'pointer-events-none absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full border border-white text-white',
                      isSelected ? 'bg-sky-600' : 'bg-black/40',
                    )}
                  >
                    {isSelected && <Check className="h-3.5 w-3.5" />}
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => onRemove([project])}
                    disabled={isDisabled}
                    aria-label={`Remove ${project.name}`}
                    title="Remove"
                    className="absolute right-0.5 top-0.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/70 text-white hover:bg-red-600"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};

export default PhotoStrip;
