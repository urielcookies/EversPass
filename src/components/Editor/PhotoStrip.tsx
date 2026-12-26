import { useRef } from 'react';
import { Check, Plus, X } from 'lucide-react';
import PhotoActions, { type PhotoActionsProps } from '@/components/Editor/PhotoActions';
import PhotoRating, { RatingBadge } from '@/components/Editor/PhotoRating';
import Thumbnail from '@/components/Editor/Thumbnail';
import { usePageText } from '@/i18n/usePageText';
import { getShownRatio } from '@/lib/editor/library';
import { useGlide } from '@/lib/motion';
import { cn } from '@/lib/utils';

interface PhotoStripProps extends PhotoActionsProps {
  onOpen: (id: string) => void;
  /** Opens the file picker to add photos. */
  onChoose: () => void;
}

const PhotoStrip = ({ onOpen, onChoose, ...actions }: PhotoStripProps) => {
  const { t } = usePageText('editor');
  const { projects, openId, isDisabled, selectedIds, onSelectedChange, onRemove, onDetailsChange } = actions;
  const openProject = projects.find(({ id }) => id === openId);
  const isSelecting = selectedIds !== null;
  const listRef = useRef<HTMLUListElement>(null);
  useGlide(listRef, projects.map(({ id }) => id).join());

  const getTitle = (): string => {
    if (isSelecting) {
      return t(selectedIds.size === 1 ? '1 selected' : '{count} selected', { count: selectedIds.size });
    }
    return projects.length > 1 ? t('{count} saved photos', { count: projects.length }) : t('Saved in this browser');
  };

  const toggle = (id: string) => {
    const next = new Set(selectedIds);
    if (!next.delete(id)) {
      next.add(id);
    }
    onSelectedChange(next);
  };

  return (
    <section
      aria-label={t('Saved photos')}
      className={cn(
        'flex flex-col gap-1 px-4 pb-3 pt-1',
        // Picking photos adds more buttons, which only fit beside the photos on wide screens.
        isSelecting
          ? 'min-[1700px]:h-[88px] min-[1700px]:flex-row-reverse min-[1700px]:items-center min-[1700px]:gap-4 min-[1700px]:py-0'
          : 'lg:h-[88px] lg:flex-row-reverse lg:items-center lg:gap-4 lg:py-0',
      )}
    >
      <div className="flex h-11 shrink-0 items-center gap-1 overflow-x-auto [scrollbar-width:none]">
        <h2
          className={cn(
            'order-first mr-auto shrink-0 pr-2 text-sm text-slate-600 dark:text-slate-400',
            // Phones need the room for the stars.
            !isSelecting && 'max-sm:hidden lg:hidden',
          )}
        >
          {getTitle()}
        </h2>
        {openProject && !isSelecting && (
          <div className="mr-auto lg:mr-2">
            <PhotoRating
              photo={openProject}
              isDisabled={isDisabled}
              onChange={(details) => onDetailsChange([openProject], details)}
            />
          </div>
        )}
        {projects.length > 0 && <PhotoActions {...actions} />}
      </div>
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {projects.length > 0 && (
          <ul ref={listRef} data-photo-scroll className="relative flex min-w-0 gap-2 overflow-x-auto p-1 [scrollbar-width:thin]">
            {projects.map((project) => {
              const isSelected = selectedIds?.has(project.id) ?? false;
              const isMarked = isSelecting ? isSelected : project.id === openId;
              return (
                <li key={project.id} data-glide={project.id} className="group relative shrink-0">
                  <button
                    type="button"
                    onClick={() => (isSelecting ? toggle(project.id) : onOpen(project.id))}
                    disabled={isDisabled}
                    aria-current={project.id === openId}
                    aria-pressed={isSelecting ? isSelected : undefined}
                    title={project.name}
                    className={cn(
                      'block overflow-hidden rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500',
                      isMarked
                        ? 'ring-2 ring-slate-900 dark:ring-slate-50'
                        : 'opacity-70 transition-opacity hover:opacity-100',
                    )}
                  >
                    <Thumbnail
                      project={project}
                      className="h-16 w-auto min-w-9 max-w-32 object-cover lg:h-14"
                      style={{ aspectRatio: getShownRatio(project) }}
                    />
                  </button>
                  <RatingBadge
                    photo={project}
                    className="absolute bottom-0.5 left-0.5 gap-0.5 px-1 text-[11px] leading-4"
                  />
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
                      aria-label={t('Remove {name}', { name: project.name })}
                      title={t('Remove')}
                      className="absolute right-0.5 top-0.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/70 text-white hover:bg-red-600 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:focus-visible:opacity-100"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <button
          type="button"
          onClick={onChoose}
          disabled={isDisabled}
          aria-label={t('Open photos')}
          title={t('Open one or more photos')}
          className="flex h-16 w-14 shrink-0 items-center justify-center rounded-sm border border-dashed border-slate-400 text-slate-600 hover:border-slate-600 hover:text-slate-950 disabled:opacity-40 dark:border-slate-600 dark:text-slate-400 dark:hover:border-slate-400 dark:hover:text-white lg:h-14"
        >
          <Plus className="h-5 w-5" />
        </button>
      </div>
    </section>
  );
};

export default PhotoStrip;
