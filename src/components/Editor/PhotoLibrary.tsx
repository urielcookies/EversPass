import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Check, Heart, ImagePlus, X } from 'lucide-react';
import LibraryBar, { type LibraryBarProps } from '@/components/Editor/LibraryBar';
import PhotoActions, { type PhotoActionsProps } from '@/components/Editor/PhotoActions';
import { RatingBadge } from '@/components/Editor/PhotoRating';
import Thumbnail from '@/components/Editor/Thumbnail';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { countFilters, getShownRatio, NO_FILTERS } from '@/lib/editor/library';
import { cn } from '@/lib/utils';

interface PhotoLibraryProps
  extends Omit<PhotoActionsProps, 'openId' | 'onApplyLook'>,
    Omit<LibraryBarProps, 'isDisabled'> {
  /** How far down it was scrolled, to come back to the same place after editing a photo. */
  scrollRef: RefObject<number>;
  onOpen: (id: string) => void;
  /** Opens the file picker to add photos. */
  onChoose: () => void;
}

interface Tile {
  width: number;
  height: number;
}

const PHONE_WIDTH = 600;
/** Used until a picture has loaded. */
const DEFAULT_RATIO = 1.5;

const getRowHeight = (count: number, width: number): number => {
  if (width < PHONE_WIDTH) {
    return 170;
  }
  if (count <= 3) {
    return 400;
  }
  return count <= 8 ? 300 : 240;
};

/** Fills each row edge to edge without cropping, by giving its photos one shared height. */
const layOutRows = (ratios: number[], width: number, gap: number): Tile[] => {
  const targetHeight = getRowHeight(ratios.length, width);
  const tiles: Tile[] = [];
  let row: number[] = [];
  const finishRow = (maxHeight: number) => {
    const free = width - gap * (row.length - 1);
    const height = Math.min(maxHeight, free / row.reduce((total, ratio) => total + ratio, 0));
    // Rounded down, so a row never wraps because of a fraction of a pixel.
    tiles.push(...row.map((ratio) => ({ width: Math.floor(ratio * height * 100) / 100, height })));
    row = [];
  };

  ratios.forEach((ratio) => {
    row.push(ratio);
    const height = (width - gap * (row.length - 1)) / row.reduce((total, item) => total + item, 0);
    if (height <= targetHeight) {
      finishRow(Infinity);
    }
  });
  if (row.length > 0) {
    finishRow(targetHeight);
  }
  return tiles;
};

const PhotoLibrary = ({
  onOpen,
  onChoose,
  allProjects,
  view,
  onViewChange,
  onRenameFolder,
  onDeleteFolder,
  scrollRef,
  ...actions
}: PhotoLibraryProps) => {
  const { projects, isDisabled, selectedIds, onSelectedChange, onRemove, onDetailsChange, folders, onCreateFolder } =
    actions;
  const { t } = usePageText('editor');
  const sectionRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [width, setWidth] = useState(0);
  const [ratios, setRatios] = useState<Record<string, number>>({});
  const isSelecting = selectedIds !== null;

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) {
      return;
    }
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(list);
    setWidth(list.clientWidth);
    return () => observer.disconnect();
  }, []);

  const gap = width < PHONE_WIDTH ? 6 : 10;
  const tiles = useMemo(
    () =>
      width > 0
        ? layOutRows(projects.map((project) => getShownRatio(project) ?? ratios[project.id] ?? DEFAULT_RATIO), width, gap)
        : [],
    [gap, projects, ratios, width],
  );
  const hasTiles = tiles.length > 0;
  const isNarrowed = view.search.trim() !== '' || countFilters(view.filters) > 0;

  useLayoutEffect(() => {
    if (hasTiles && sectionRef.current) {
      sectionRef.current.scrollTop = scrollRef.current;
    }
    // Only when the photos first appear.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasTiles]);

  const getTitle = (): string => {
    if (isSelecting) {
      return t(selectedIds.size === 1 ? '1 selected' : '{count} selected', { count: selectedIds.size });
    }
    if (projects.length < allProjects.length) {
      return t('{count} of {total} photos', { count: projects.length, total: allProjects.length });
    }
    return t(projects.length === 1 ? '1 photo' : '{count} photos', { count: projects.length });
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
      ref={sectionRef}
      data-photo-scroll
      onScroll={({ currentTarget }) => {
        scrollRef.current = currentTarget.scrollTop;
      }}
      aria-label={t('Saved photos')}
      className="h-full overflow-y-auto overscroll-contain"
    >
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-12">
        <div className="mb-5 flex flex-wrap items-end gap-x-2 gap-y-4 lg:mb-7">
          <div className="mr-auto w-full max-lg:-order-2 lg:w-auto">
            <h2 className="text-3xl font-bold leading-none text-slate-950 [font-stretch:115%] dark:text-white lg:text-4xl">
              {getTitle()}
            </h2>
            <p className="mt-2.5 text-sm text-slate-600 dark:text-slate-400">
              {isSelecting ? (
                t('Pick photos to rate, move, download, send or remove.')
              ) : (
                <>
                  <span className="[@media(hover:none)]:hidden">
                    {t('Click one to edit it, or drop more anywhere on this page.')}
                  </span>
                  <span className="hidden [@media(hover:none)]:inline">{t('Tap one to edit it.')}</span>{' '}
                  {t('Saved in this browser.')}
                </>
              )}
            </p>
          </div>
          {projects.length > 0 && <PhotoActions {...actions} openId={null} isLarge />}
          {!isSelecting && (
            <Button variant="primary-cta" onClick={onChoose} disabled={isDisabled} className="max-lg:-order-1 max-lg:w-full">
              <ImagePlus />
              {t('Open photos')}
            </Button>
          )}
        </div>

        <LibraryBar
          allProjects={allProjects}
          folders={folders}
          view={view}
          isDisabled={isDisabled}
          onViewChange={onViewChange}
          onCreateFolder={onCreateFolder}
          onRenameFolder={onRenameFolder}
          onDeleteFolder={onDeleteFolder}
        />

        {projects.length === 0 && (
          <div className="py-16 text-center">
            <p className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              {t(isNarrowed ? 'No photos match' : 'This folder is empty')}
            </p>
            {isNarrowed ? (
              <Button
                variant="secondary-cta"
                className="mt-4"
                onClick={() => onViewChange({ ...view, search: '', filters: NO_FILTERS })}
              >
                {t('Show all photos here')}
              </Button>
            ) : (
              <p className="mx-auto mt-2 max-w-sm text-sm text-slate-600 dark:text-slate-400">
                {t('Open photos to add them here, or choose Select in All photos and move some in.')}
              </p>
            )}
          </div>
        )}

        <ul ref={listRef} className="flex flex-wrap" style={{ gap }}>
          {tiles.map((tile, index) => {
            const project = projects[index];
            const isSelected = selectedIds?.has(project.id) ?? false;
            return (
              <li key={project.id} className="group relative" style={tile}>
                <button
                  type="button"
                  onClick={() => (isSelecting ? toggle(project.id) : onOpen(project.id))}
                  disabled={isDisabled}
                  aria-pressed={isSelecting ? isSelected : undefined}
                  aria-label={isSelecting ? t('Select {name}', { name: project.name }) : t('Edit {name}', { name: project.name })}
                  className={cn(
                    'block h-full w-full overflow-hidden rounded bg-slate-200 outline outline-2 outline-offset-2 outline-transparent transition-[outline-color] dark:bg-slate-900',
                    isSelected ? 'outline-sky-500' : 'hover:outline-slate-400 focus-visible:outline-sky-500',
                  )}
                >
                  <Thumbnail
                    project={project}
                    onRatio={(ratio) =>
                      setRatios((current) => (current[project.id] === ratio ? current : { ...current, [project.id]: ratio }))
                    }
                    className={cn('h-full w-full object-cover transition-opacity', isSelecting && !isSelected && 'opacity-60')}
                  />
                </button>
                {isSelecting ? (
                  <span
                    aria-hidden
                    className={cn(
                      'pointer-events-none absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full border border-white text-white',
                      isSelected ? 'bg-sky-600' : 'bg-black/40',
                    )}
                  >
                    {isSelected && <Check className="h-4 w-4" />}
                  </span>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => onDetailsChange([project], { isFavorite: !project.isFavorite })}
                      disabled={isDisabled}
                      aria-pressed={project.isFavorite ?? false}
                      aria-label={t('Favorite {name}', { name: project.name })}
                      className={cn(
                        'absolute left-0 top-0 flex h-11 w-11 items-center justify-center text-white transition-opacity focus-visible:opacity-100 [@media(hover:none)]:opacity-100',
                        project.isFavorite ? 'opacity-100' : 'opacity-0 group-hover:opacity-100',
                      )}
                    >
                      <span className="flex h-7 w-7 items-center justify-center rounded-full bg-black/55">
                        <Heart
                          className={cn('h-4 w-4', project.isFavorite && 'fill-red-400 text-red-400')}
                          strokeWidth={1.75}
                        />
                      </span>
                    </button>
                    <span
                      aria-hidden
                      className="pointer-events-none absolute inset-x-0 bottom-0 truncate rounded-b bg-gradient-to-t from-black/75 to-transparent px-2.5 pb-2 pt-7 text-xs font-medium text-white opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:hidden"
                    >
                      {project.name}
                    </span>
                    {/* Without a mouse there is no hover, so photos are removed with Select instead. */}
                    <button
                      type="button"
                      onClick={() => onRemove([project])}
                      disabled={isDisabled}
                      aria-label={t('Remove {name}', { name: project.name })}
                      title={t('Remove')}
                      className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full bg-black/70 text-white opacity-0 transition-opacity hover:bg-red-600 focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:hidden"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </>
                )}
                <RatingBadge
                  photo={isSelecting ? project : { rating: project.rating }}
                  className="absolute bottom-2 right-2"
                />
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
};

export default PhotoLibrary;
