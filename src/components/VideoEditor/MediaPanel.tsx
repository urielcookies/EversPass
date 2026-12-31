import { useEffect, useRef, useState, type DragEvent, type MouseEvent } from 'react';
import { useStore } from '@nanostores/react';
import { without } from 'lodash-es';
import { ArrowDown, ArrowUp, AudioLines, Check, ChevronDown, ChevronLeft, Ellipsis, Film, FolderPlus, Info, ListPlus, Play, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { usePageText } from '@/i18n/usePageText';
import { useGlide } from '@/lib/motion';
import { $mediaSort, changeMediaSort, SORT_KEYS, sortMedia, type MediaSort, type SortKey } from '@/lib/videoEditor/sortMedia';
import { STRIP_COLUMNS } from '@/lib/videoEditor/strips';
import type { FilePart } from '@/lib/videoEditor/timeline';
import type { Media } from '@/lib/videoEditor/types';
import { cn } from '@/lib/utils';
import FolderTree, { FolderTile, FolderTrail, findTrail, getFilesIn, getFilesWithin, listFolders } from './FolderList';
import { formatDuration } from './formatTime';

const SORT_NAMES: Record<SortKey, string> = { date: 'Date filmed', name: 'Name', camera: 'Camera', length: 'Length' };

export interface MediaListProps {
  media: Media[];
  /** Files that are in the video already. */
  usedIds: ReadonlySet<string>;
  /** How far adding files is, while that happens. */
  progress: string | null;
  onAddFiles: () => void;
  /** Missing where the browser can't choose folders. */
  onAddFolder?: () => void;
  /** The folder that is open, or an empty text for the top of the list. */
  folder: string;
  onFolder: (path: string) => void;
  onUse: (media: Media) => void;
  /** In the order of the list. */
  onUseAll: (media: Media[]) => void;
  /** Something is being dragged to the timeline, or not anymore. Without it, nothing can be dragged. */
  onDrag?: (media: Media[] | null) => void;
  /** For a mouse, where one click only picks files. The last one was clicked last. Without it, a tap puts the file in the video. */
  onPick?: (ids: string[]) => void;
  pickedIds?: string[];
  /** For fingers, where a tap puts the file in the video: plays it by itself first. */
  onWatch?: (id: string) => void;
  /** Shows what the file knows about itself. */
  onAbout: (id: string) => void;
  /** The piece of a file that someone chose, if there is one. */
  getPart?: (id: string) => FilePart | undefined;
  /** Someone right clicked a file. */
  onMenu?: (media: Media, event: MouseEvent) => void;
}

interface FilesProps extends Pick<MediaListProps, 'media' | 'usedIds' | 'folder' | 'onFolder' | 'onUse' | 'onDrag' | 'onPick' | 'pickedIds' | 'onWatch' | 'onAbout' | 'getPart' | 'onMenu'> {
  isWide: boolean;
  className?: string;
}

const NO_IDS: string[] = [];

/** The files of the folder that is open, in the order of the list. */
export const listShown = (media: Media[], folder: string, sort: MediaSort): Media[] =>
  sortMedia(getFilesIn(media, getFilesWithin(media, folder).length > 0 ? folder : ''), sort).flatMap(({ items }) => items);

/** The browser only shows the one file that was grabbed. */
const showCount = ({ dataTransfer }: DragEvent, text: string) => {
  const label = document.createElement('span');
  label.textContent = text;
  label.className = 'fixed -left-[999px] top-0 rounded-md bg-sky-600 px-3 py-2 text-sm font-semibold text-white';
  document.body.append(label);
  dataTransfer.setDragImage(label, -12, -12);
  setTimeout(() => label.remove());
};

const Picture = ({ media: { strip, stripCount = 1, kind } }: { media: Media }) => {
  const [address, setAddress] = useState<string | null>(null);

  useEffect(() => {
    if (!strip) {
      return;
    }
    const next = URL.createObjectURL(strip);
    setAddress(next);
    return () => URL.revokeObjectURL(next);
  }, [strip]);

  const Icon = kind === 'music' ? AudioLines : Film;
  return (
    <span className="relative flex aspect-video w-full items-center justify-center overflow-hidden rounded bg-slate-200 text-slate-500 dark:bg-slate-800 dark:text-slate-400">
      {address ? (
        <span
          className="absolute inset-0 bg-no-repeat"
          style={{
            backgroundImage: `url(${address})`,
            backgroundSize: `${Math.min(stripCount, STRIP_COLUMNS) * 100}% auto`,
          }}
        />
      ) : (
        <Icon className="h-5 w-5" aria-hidden />
      )}
    </span>
  );
};

const SortControls = () => {
  const { t } = usePageText();
  const sort = useStore($mediaSort);
  const direction = t(sort.isDescending ? 'Descending' : 'Ascending');
  return (
    <div className="flex items-center gap-1">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" className="h-9 min-w-0 flex-1 justify-start gap-1.5 px-2 text-[13px]" aria-label={`${t('Sort by')}: ${t(SORT_NAMES[sort.key])}`}>
            <span className="truncate">{t(SORT_NAMES[sort.key])}</span>
            <ChevronDown className="!size-4 opacity-70" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="z-[80]">
          <DropdownMenuRadioGroup value={sort.key} onValueChange={(value) => changeMediaSort({ ...sort, key: SORT_KEYS.find((key) => key === value) ?? sort.key })}>
            {SORT_KEYS.map((key) => (
              <DropdownMenuRadioItem key={key} value={key} className="cursor-pointer py-2">
                {t(SORT_NAMES[key])}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <Button variant="ghost" size="icon" className="h-9 w-9 shrink-0" aria-label={direction} title={direction} onClick={() => changeMediaSort({ ...sort, isDescending: !sort.isDescending })}>
        {sort.isDescending ? <ArrowDown className="!size-[18px]" /> : <ArrowUp className="!size-[18px]" />}
      </Button>
    </div>
  );
};

/** What is in the folder that is open: its own folders first, and then its files. */
const Files = ({ media, usedIds, folder, onFolder, onUse, onDrag, onPick, pickedIds = NO_IDS, onWatch, onAbout, getPart, onMenu, isWide, className }: FilesProps) => {
  const { t } = usePageText();
  const listRef = useRef<HTMLDivElement>(null);
  const folders = listFolders(media, folder);
  const groups = sortMedia(getFilesIn(media, folder), useStore($mediaSort));
  const gridClass = cn('grid', isWide ? 'grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-x-3.5 gap-y-4' : 'grid-cols-[repeat(auto-fill,minmax(5.5rem,1fr))] gap-x-2.5 gap-y-3');
  const shown = groups.flatMap(({ items }) => items);
  useGlide(listRef, [...folders.map(({ path }) => path), ...shown.map(({ id }) => id)].join());

  /** Command or Control takes one more or one less, and Shift everything in between. Songs are only picked alone. */
  const pick = ({ id, kind }: Media, { shiftKey, metaKey, ctrlKey }: MouseEvent) => {
    const clips = shown.filter((item) => item.kind !== 'music').map((item) => item.id);
    const picked = pickedIds.filter((other) => clips.includes(other));
    const last = picked.at(-1);
    if (kind === 'music' || !last || !(shiftKey || metaKey || ctrlKey)) {
      onPick?.([id]);
    } else if (shiftKey) {
      const [from, to] = [clips.indexOf(id), clips.indexOf(last)].sort((a, b) => a - b);
      // The same one stays the start of the next range
      onPick?.([...without(clips.slice(from, to + 1), last), last]);
    } else {
      onPick?.(picked.includes(id) ? without(picked, id) : [...picked, id]);
    }
  };
  const startDrag = (item: Media, event: DragEvent) => {
    const items = pickedIds.includes(item.id) ? shown.filter(({ id }) => pickedIds.includes(id)) : [item];
    event.dataTransfer.effectAllowed = 'copy';
    event.dataTransfer.setData('text/plain', items.map(({ name }) => name).join('\n'));
    if (items.length > 1) {
      showCount(event, t('{count} files', { count: items.length }));
    }
    onDrag?.(items);
  };

  return (
    <div
      ref={listRef}
      // Next to the files, a click lets go of them
      onClick={onPick && (({ target }) => target instanceof Element && !target.closest('button') && onPick([]))}
      className={cn('relative min-h-0 flex-1 overflow-y-auto px-3.5 pb-4 [scrollbar-width:thin] motion-safe:animate-in motion-safe:fade-in', className)}
    >
      {folders.length > 0 && (
        <ul aria-label={t('Folders')} className={cn(gridClass, 'mb-3')}>
          {folders.map((item) => (
            <li key={item.path} data-glide={item.path} className="min-w-0">
              <FolderTile folder={item} onOpen={onFolder} />
            </li>
          ))}
        </ul>
      )}
      {groups.map(({ camera, items }) => (
        <section key={camera ?? ''} className="mb-3">
          {camera !== undefined && <h3 className="mb-1.5 truncate text-xs font-semibold text-slate-600 dark:text-slate-400">{camera ?? t('Camera unknown')}</h3>}
          <ul className={gridClass}>
            {items.map((item) => {
              const addLabel = t(item.kind === 'music' ? 'Add {name} at the red line' : 'Add {name} at the end', { name: item.name });
              const isPicked = pickedIds.includes(item.id);
              const part = getPart?.(item.id);
              return (
                <li key={item.id} data-glide={item.id} className="group/file relative min-w-0" onContextMenu={onMenu && ((event) => onMenu(item, event))}>
                  <button
                    type="button"
                    title={onPick ? item.name : addLabel}
                    aria-pressed={onPick && isPicked}
                    draggable={onDrag !== undefined}
                    onDragStart={(event) => startDrag(item, event)}
                    onDragEnd={() => onDrag?.(null)}
                    // Enter on the keyboard is a click without a count
                    onClick={(event) => (onPick && event.detail > 0 ? pick(item, event) : onUse(item))}
                    onDoubleClick={onPick && (({ shiftKey, metaKey, ctrlKey }) => !(shiftKey || metaKey || ctrlKey) && onUse(item))}
                    className="relative block w-full rounded text-left hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
                  >
                    <Picture media={item} />
                    {isPicked && <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 aspect-video rounded border-2 border-amber-500 dark:border-amber-300" />}
                    {usedIds.has(item.id) && (
                      <span title={t('In your video')} className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-sky-600 text-white motion-safe:animate-in motion-safe:zoom-in-50">
                        <Check className="h-3.5 w-3.5" strokeWidth={3} aria-hidden />
                        <span className="sr-only">{t('In your video')}</span>
                      </span>
                    )}
                    <span className={cn('mt-1 flex gap-1.5 text-xs', onMenu && 'pr-5')}>
                      <span className="min-w-0 flex-1 truncate font-medium">{item.name.replace(/\.[^.]+$/, '')}</span>
                      <span className={cn('shrink-0 tabular-nums', part ? 'font-semibold text-amber-700 dark:text-amber-300' : 'text-slate-500 dark:text-slate-400')}>{formatDuration(part?.duration ?? item.duration)}</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={t('About {name}', { name: item.name })}
                    title={t('About this file')}
                    onClick={() => onAbout(item.id)}
                    className="absolute left-0 top-0 flex h-10 w-10 items-start justify-start rounded p-1 text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
                  >
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-950/75">
                      <Info className="h-4 w-4" aria-hidden />
                    </span>
                  </button>
                  {onMenu && (
                    <button
                      type="button"
                      aria-label={t('Options for {name}', { name: item.name })}
                      title={t('Options')}
                      onClick={(event) => onMenu(item, event)}
                      className="absolute -bottom-2 right-0 flex h-9 w-9 items-center justify-end rounded text-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:text-slate-300"
                    >
                      <Ellipsis className="h-4 w-4" aria-hidden />
                    </button>
                  )}
                  {onWatch && (
                    <span className="pointer-events-none absolute inset-x-0 top-0 flex aspect-video items-end justify-end">
                      <button
                        type="button"
                        aria-label={t('Watch {name}', { name: item.name })}
                        onClick={() => onWatch(item.id)}
                        className="pointer-events-auto flex h-10 w-10 items-center justify-center rounded text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
                      >
                        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-slate-950/75">
                          <Play className="ml-0.5 h-3.5 w-3.5 fill-current" aria-hidden />
                        </span>
                      </button>
                    </span>
                  )}
                  {onPick && (
                    // As high as the picture, so the button sits in its corner
                    <span className="pointer-events-none absolute inset-x-0 top-0 flex aspect-video items-end justify-end p-1">
                      <button
                        type="button"
                        aria-label={addLabel}
                        title={addLabel}
                        onClick={() => onUse(item)}
                        className={cn(
                          'pointer-events-auto flex h-7 w-7 items-center justify-center rounded-full bg-sky-600 text-white shadow transition-opacity hover:bg-sky-700 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white group-hover/file:opacity-100',
                          !isPicked && 'opacity-0',
                        )}
                      >
                        <Plus className="h-4 w-4" strokeWidth={2.5} aria-hidden />
                      </button>
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
};

/** Everything added to this video, with what to do with it. With room for it, the folders get a place of their own. */
const MediaList = ({ media, usedIds, progress, onAddFiles, onAddFolder, folder, onFolder, onUse, onUseAll, onDrag, onPick, pickedIds, onWatch, onAbout, getPart, onMenu, isWide = false, className }: MediaListProps & { isWide?: boolean; className?: string }) => {
  const { t } = usePageText();
  const sort = useStore($mediaSort);
  // Its last file can be gone
  const open = getFilesWithin(media, folder).length > 0 ? folder : '';
  const trail = findTrail(media, open);
  const unused = sortMedia(getFilesWithin(media, open), sort)
    .flatMap(({ items }) => items)
    .filter(({ id, kind }) => kind !== 'music' && !usedIds.has(id));
  /** Sideways there's only room for one row of them. */
  const buttonClass = 'h-10 w-full [[data-sideways]_&]:min-w-0 [[data-sideways]_&]:flex-1 [[data-sideways]_&]:gap-1 [[data-sideways]_&]:px-1.5 [[data-sideways]_&]:text-xs';
  const isBusy = progress !== null;
  const files = <Files key={open} media={media} usedIds={usedIds} folder={open} onFolder={onFolder} onUse={onUse} onDrag={onDrag} onPick={onPick} pickedIds={pickedIds} onWatch={onWatch} onAbout={onAbout} getPart={getPart} onMenu={onMenu} isWide={isWide} className={className} />;

  const addButton = (
    <Button variant="primary-cta" className={cn(buttonClass, !isWide && 'min-w-0 flex-1')} disabled={isBusy} onClick={onAddFiles}>
      {!isBusy && <Plus />}
      {progress ? (
        <span className="truncate">{progress}</span>
      ) : (
        <>
          <span className="[[data-sideways]_&]:sr-only">{t('Add clips or audio')}</span>
          <span className="hidden [[data-sideways]_&]:inline" aria-hidden>
            {t('Clips')}
          </span>
        </>
      )}
    </Button>
  );
  const unusedButton = unused.length > 0 && (
    <Button variant="secondary-cta" className={buttonClass} disabled={isBusy} onClick={() => onUseAll(unused)}>
      <ListPlus />
      {t('Add all unused ({count})', { count: unused.length })}
    </Button>
  );

  if (isWide) {
    return (
      <div className="flex min-h-0 flex-1">
        <div className="flex w-60 shrink-0 flex-col gap-2 overflow-y-auto border-r border-slate-200 p-3.5 [scrollbar-width:thin] dark:border-slate-800">
          {addButton}
          {onAddFolder && (
            <Button variant="secondary-cta" className={buttonClass} disabled={isBusy} onClick={onAddFolder}>
              <FolderPlus />
              {t('Add a folder')}
            </Button>
          )}
          <div className="mt-2">
            <FolderTree media={media} folder={open} onOpen={onFolder} />
          </div>
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex shrink-0 items-center gap-3 px-2.5 py-2.5">
            <FolderTrail media={media} folder={open} onOpen={onFolder} />
            {unusedButton && <div className="shrink-0">{unusedButton}</div>}
            <div className="w-44 shrink-0">
              <SortControls />
            </div>
          </div>
          {files}
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="shrink-0 space-y-2 p-3.5 pb-2.5 [[data-sideways]_&]:space-y-1 [[data-sideways]_&]:px-2.5 [[data-sideways]_&]:py-2">
        <div className="flex flex-col gap-2 [[data-sideways]_&]:flex-row">
          <div className="flex gap-2 [[data-sideways]_&]:min-w-0 [[data-sideways]_&]:flex-1">
            {addButton}
            {onAddFolder && (
              <Button variant="secondary-cta" size="icon" className="h-10 w-10 shrink-0" disabled={isBusy} onClick={onAddFolder} aria-label={t('Add a folder')} title={t('Add a folder')}>
                <FolderPlus />
              </Button>
            )}
          </div>
          {unusedButton}
        </div>
        {trail.length > 0 && (
          <Button variant="ghost" className="h-10 w-full justify-start gap-1.5 px-1.5 text-sm font-semibold" onClick={() => onFolder(trail.at(-2)?.path ?? '')} aria-label={t('Back from {name}', { name: trail[trail.length - 1].name })}>
            <ChevronLeft className="!size-5" />
            <span className="truncate">{trail[trail.length - 1].name}</span>
          </Button>
        )}
        {getFilesIn(media, open).length > 1 && <SortControls />}
      </div>
      {files}
    </>
  );
};

export default MediaList;
