import { useLayoutEffect, useRef, useState } from 'react';
import { Check, ImagePlus, X } from 'lucide-react';
import PhotoActions, { type PhotoActionsProps } from '@/components/Editor/PhotoActions';
import Thumbnail from '@/components/Editor/Thumbnail';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { cn } from '@/lib/utils';

interface PhotoLibraryProps extends Omit<PhotoActionsProps, 'openId' | 'onApplyLook'> {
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

const PhotoLibrary = ({ onOpen, onChoose, ...actions }: PhotoLibraryProps) => {
  const { projects, isDisabled, selectedIds, onSelectedChange, onRemove } = actions;
  const { t } = usePageText('editor');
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
  const tiles = width > 0 ? layOutRows(projects.map(({ id }) => ratios[id] ?? DEFAULT_RATIO), width, gap) : [];

  const toggle = (id: string) => {
    const next = new Set(selectedIds);
    if (!next.delete(id)) {
      next.add(id);
    }
    onSelectedChange(next);
  };

  return (
    <section aria-label={t('Saved photos')} className="h-full overflow-y-auto overscroll-contain">
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-12">
        <div className="mb-5 flex flex-wrap items-end gap-x-2 gap-y-4 lg:mb-7">
          <div className="mr-auto w-full max-lg:-order-2 lg:w-auto">
            <h2 className="text-3xl font-bold leading-none text-slate-950 [font-stretch:115%] dark:text-white lg:text-4xl">
              {isSelecting
                ? t(selectedIds.size === 1 ? '1 selected' : '{count} selected', { count: selectedIds.size })
                : t(projects.length === 1 ? '1 photo' : '{count} photos', { count: projects.length })}
            </h2>
            <p className="mt-2.5 text-sm text-slate-600 dark:text-slate-400">
              {isSelecting ? (
                t('Pick the photos to download, send or remove.')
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
          <PhotoActions {...actions} openId={null} isLarge />
          {!isSelecting && (
            <Button variant="primary-cta" onClick={onChoose} disabled={isDisabled} className="max-lg:-order-1 max-lg:w-full">
              <ImagePlus />
              {t('Open photos')}
            </Button>
          )}
        </div>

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
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
};

export default PhotoLibrary;
