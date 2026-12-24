import { Check, X } from 'lucide-react';
import PhotoActions, { type PhotoActionsProps } from '@/components/Editor/PhotoActions';
import Thumbnail from '@/components/Editor/Thumbnail';
import { cn } from '@/lib/utils';

interface PhotoStripProps extends PhotoActionsProps {
  onOpen: (id: string) => void;
}

const PhotoStrip = ({ onOpen, ...actions }: PhotoStripProps) => {
  const { projects, openId, isDisabled, selectedIds, onSelectedChange, onRemove } = actions;
  const isSelecting = selectedIds !== null;

  const getTitle = (): string => {
    if (isSelecting) {
      return `${selectedIds.size} selected`;
    }
    return projects.length > 1 ? `${projects.length} saved photos` : 'Saved in this browser';
  };

  const toggle = (id: string) => {
    const next = new Set(selectedIds);
    if (!next.delete(id)) {
      next.add(id);
    }
    onSelectedChange(next);
  };

  return (
    <section aria-label="Saved photos" className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <h2 className="mr-auto w-full shrink-0 lg:w-auto pr-2 text-xs font-medium text-slate-500 dark:text-slate-400">
          {getTitle()}
        </h2>
        {projects.length > 0 && <PhotoActions {...actions} />}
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
                  <Thumbnail project={project} className="h-16 w-16 object-cover" />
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
