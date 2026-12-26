import { useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { Check, Heart, X } from 'lucide-react';
import LibraryBar, { type LibraryBarProps } from '@/components/Editor/LibraryBar';
import PhotoActions, { type PhotoActionsProps } from '@/components/Editor/PhotoActions';
import { RatingBadge } from '@/components/Editor/PhotoRating';
import { PhotosHeader, PhotosNote } from '@/components/Editor/StartScreen';
import Thumbnail from '@/components/Editor/Thumbnail';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { countFilters, getShownRatio, NO_FILTERS } from '@/lib/editor/library';
import { useGlide, useSoftly } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useLongPress } from './useLongPress';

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
/** A tap this close to a photo was meant for it. */
const NEAR_PHOTO = 14;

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

/** The bottom of a phone's screen while photos are being picked. */
const SelectBar = ({ children }: { children: ReactNode }) => {
  const ref = useRef<HTMLDivElement>(null);
  useSoftly(ref, { from: { transform: 'translateY(100%)' } });
  return (
    <div
      ref={ref}
      data-select-bar
      className="shrink-0 border-t border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950 lg:hidden"
    >
      {children}
    </div>
  );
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
  const movingRef = useRef<HTMLDivElement>(null);
  /** Tapping away from an open menu only closes the menu. */
  const wasMenuOpenRef = useRef(false);
  const [width, setWidth] = useState(0);
  const [ratios, setRatios] = useState<Record<string, number>>({});
  const isSelecting = selectedIds !== null;
  useGlide(movingRef, projects.map(({ id }) => id).join());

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

  const selectedCount = selectedIds?.size ?? 0;
  const selectedTitle = t(selectedCount === 1 ? '1 selected' : '{count} selected', { count: selectedCount });
  const countText =
    projects.length < allProjects.length
      ? t('{count} of {total} photos', { count: projects.length, total: allProjects.length })
      : t(projects.length === 1 ? '1 photo' : '{count} photos', { count: projects.length });

  // The bar at the bottom of a phone could cover the photo that was just held
  useLayoutEffect(() => {
    const [firstId] = selectedIds ?? [];
    if (firstId) {
      sectionRef.current?.querySelector(`[data-photo-tile="${firstId}"]`)?.scrollIntoView({ block: 'nearest' });
    }
    // Only when picking starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSelecting]);

  const holdToSelect = useLongPress((id) => {
    if (!isSelecting) {
      onSelectedChange(new Set([id]));
    }
  });

  const stopSelectingOutside = ({ target, currentTarget, clientX, clientY }: MouseEvent<HTMLElement>) => {
    const isOnPage = target instanceof Element && currentTarget.contains(target);
    if (!isSelecting || wasMenuOpenRef.current || !isOnPage || target.closest('button, a, input, label')) {
      return;
    }
    const isNearPhoto = Array.from(currentTarget.querySelectorAll('[data-photo-tile]')).some((tile) => {
      const { left, right, top, bottom } = tile.getBoundingClientRect();
      return (
        clientX > left - NEAR_PHOTO &&
        clientX < right + NEAR_PHOTO &&
        clientY > top - NEAR_PHOTO &&
        clientY < bottom + NEAR_PHOTO
      );
    });
    if (!isNearPhoto) {
      onSelectedChange(null);
    }
  };

  const toggle = (id: string) => {
    const next = new Set(selectedIds);
    if (!next.delete(id)) {
      next.add(id);
    }
    onSelectedChange(next);
  };

  return (
    <div className="flex h-full flex-col">
      <section
        ref={sectionRef}
        data-photo-scroll
        onPointerDownCapture={() => {
          wasMenuOpenRef.current = document.querySelector('[role="menu"]') !== null;
        }}
        onClick={stopSelectingOutside}
        onScroll={({ currentTarget }) => {
          scrollRef.current = currentTarget.scrollTop;
        }}
        aria-label={t('Saved photos')}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
      >
        <div className="mx-auto mt-px max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-12">
          <PhotosHeader isDisabled={isDisabled} isResting={isSelecting} onChoose={onChoose} />

          <div
            className={cn(
              'relative mb-5 flex flex-wrap items-end gap-x-2 gap-y-4',
              isSelecting && 'lg:sticky lg:top-0 lg:z-20 lg:-mt-4 lg:mb-1 lg:bg-white lg:py-4 lg:dark:bg-slate-950',
            )}
          >
            <div className="mr-auto w-full lg:w-auto">
              <h2 className="text-xl font-bold text-slate-950 [font-stretch:112%] dark:text-white">
                {isSelecting ? (
                  selectedTitle
                ) : (
                  <>
                    {t('Your photos')}{' '}
                    <span className="ml-1 text-sm font-normal text-slate-600 [font-stretch:100%] dark:text-slate-400">
                      {countText}
                    </span>
                  </>
                )}
              </h2>
              {/* Both take up room, so nothing below moves when picking starts. */}
              <p className="mt-1 grid text-sm text-slate-600 *:[grid-area:1/1] dark:text-slate-400">
                <span className={cn(!isSelecting && 'invisible')}>
                  <span className="max-lg:hidden">{t('Pick photos to rate, move, download, send or remove.')}</span>
                  <span className="lg:hidden">{t('Tap the photos you want to pick.')}</span>
                </span>
                <span className={cn(isSelecting && 'invisible')}>
                  <span className="[@media(hover:none)]:hidden">
                    {t('Click one to edit it, or drop more anywhere on this page.')}
                  </span>
                  <span className="hidden [@media(hover:none)]:inline">
                    {t('Tap one to edit it, or hold one to select it.')}
                  </span>
                </span>
              </p>
            </div>
            {isSelecting && (
              <div className="hidden flex-wrap gap-2 lg:flex">
                <PhotoActions {...actions} openId={null} layout="list" />
              </div>
            )}
            {/* Phones only dim these, so the photo being held stays under the finger. */}
            {projects.length > 0 && (
              <div
                inert={isSelecting}
                className={cn(
                  'flex flex-wrap gap-2 transition-opacity max-lg:w-full',
                  // Phones don't have room for all three in a row, so Select goes beside the title
                  'max-sm:[&>:last-child]:absolute max-sm:[&>:last-child]:-top-1.5 max-sm:[&>:last-child]:right-0',
                  isSelecting && 'opacity-40 lg:hidden',
                )}
              >
                <PhotoActions {...actions} selectedIds={null} openId={null} layout="list" />
              </div>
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

          <div ref={movingRef} className="relative">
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
                  <li key={project.id} data-glide={project.id} className="group relative" style={tile}>
                    <button
                      type="button"
                      data-photo-tile={project.id}
                      {...holdToSelect(project.id)}
                      onClick={() => (isSelecting ? toggle(project.id) : onOpen(project.id))}
                      disabled={isDisabled}
                      aria-pressed={isSelecting ? isSelected : undefined}
                      aria-label={isSelecting ? t('Select {name}', { name: project.name }) : t('Edit {name}', { name: project.name })}
                      className={cn(
                        'block h-full w-full select-none overflow-hidden rounded bg-slate-200 [-webkit-touch-callout:none] outline outline-2 outline-offset-2 outline-transparent transition-[outline-color] dark:bg-slate-900',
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
            <PhotosNote photoCount={allProjects.length} />
          </div>
        </div>
      </section>

      {isSelecting && (
        <SelectBar>
          <div className="mx-auto max-w-lg px-1.5 pb-1.5">
            <div className="flex h-11 items-center justify-between pl-2.5">
              <span className="text-sm font-semibold" aria-live="polite">
                {selectedTitle}
              </span>
              <button
                type="button"
                onClick={() => onSelectedChange(null)}
                className="h-11 rounded-md px-2.5 text-sm font-semibold text-sky-700 dark:text-sky-300"
              >
                {t('Cancel')}
              </button>
            </div>
            <div className="flex">
              <PhotoActions {...actions} openId={null} layout="bar" />
            </div>
          </div>
        </SelectBar>
      )}
    </div>
  );
};

export default PhotoLibrary;
