import { useEffect, useRef, useState } from 'react';
import { useStore } from '@nanostores/react';
import { ArrowDown, ArrowUp, AudioLines, Check, ChevronDown, Film, ListPlus, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { usePageText } from '@/i18n/usePageText';
import { useGlide } from '@/lib/motion';
import { $mediaSort, changeMediaSort, SORT_KEYS, sortMedia, type SortKey } from '@/lib/videoEditor/sortMedia';
import { STRIP_COLUMNS } from '@/lib/videoEditor/strips';
import type { Media } from '@/lib/videoEditor/types';
import { cn } from '@/lib/utils';
import { formatDuration } from './formatTime';

const SORT_NAMES: Record<SortKey, string> = { date: 'Date filmed', name: 'Name', camera: 'Camera', length: 'Length' };

export interface MediaListProps {
  media: Media[];
  /** Files that are in the video already. */
  usedIds: ReadonlySet<string>;
  /** Here files wait in the list until someone puts them in the video. */
  isPool: boolean;
  /** How far adding files is, while that happens. */
  progress: string | null;
  onAddFiles: () => void;
  onUse: (media: Media) => void;
  /** In the order of the list. */
  onUseAll: (media: Media[]) => void;
  /** Something is being dragged to the timeline, or not anymore. Without it, nothing can be dragged. */
  onDrag?: (media: Media | null) => void;
}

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
      <DropdownMenu modal={false}>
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

/** Everything added to this video, with what to do with it. */
export const MediaList = ({ media, usedIds, isPool, progress, onAddFiles, onUse, onUseAll, onDrag, className }: MediaListProps & { className?: string }) => {
  const { t } = usePageText();
  const listRef = useRef<HTMLDivElement>(null);
  const sort = useStore($mediaSort);
  const groups = isPool ? sortMedia(media, sort) : [{ items: media }];
  const inOrder = groups.flatMap(({ items }) => items);
  const unused = inOrder.filter(({ id, kind }) => kind !== 'music' && !usedIds.has(id));
  /** Sideways there's only room for one row of them. */
  const buttonClass = 'h-10 w-full [[data-sideways]_&]:min-w-0 [[data-sideways]_&]:flex-1 [[data-sideways]_&]:gap-1 [[data-sideways]_&]:px-1.5 [[data-sideways]_&]:text-xs';
  useGlide(listRef, inOrder.map(({ id }) => id).join());

  return (
    <>
      <div className="shrink-0 space-y-2 p-3.5 pb-2.5 [[data-sideways]_&]:space-y-1 [[data-sideways]_&]:px-2.5 [[data-sideways]_&]:py-2">
        <div className="flex flex-col gap-2 [[data-sideways]_&]:flex-row">
          <Button variant="primary-cta" className={buttonClass} disabled={progress !== null} onClick={onAddFiles}>
            {progress === null && <Plus />}
            {progress ?? t('Add clips or audio')}
          </Button>
          {isPool && unused.length > 0 && (
            <Button variant="secondary-cta" className={buttonClass} disabled={progress !== null} onClick={() => onUseAll(unused)}>
              <ListPlus />
              {t('Add all unused ({count})', { count: unused.length })}
            </Button>
          )}
        </div>
        {isPool && media.length > 1 && <SortControls />}
      </div>
      <div ref={listRef} className={cn('relative min-h-0 flex-1 overflow-y-auto px-3.5 pb-4 [scrollbar-width:thin]', className)}>
        {groups.map(({ camera, items }) => (
          <section key={camera ?? ''} className="mb-3">
            {camera !== undefined && <h3 className="mb-1.5 truncate text-xs font-semibold text-slate-600 dark:text-slate-400">{camera ?? t('Camera unknown')}</h3>}
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(5.5rem,1fr))] gap-x-2.5 gap-y-3">
              {items.map((item) => (
                <li key={item.id} data-glide={item.id} className="min-w-0">
                  <button
                    type="button"
                    title={t(item.kind === 'music' ? 'Add {name} at the red line' : 'Add {name} at the end', { name: item.name })}
                    draggable={onDrag !== undefined}
                    onDragStart={(event) => {
                      event.dataTransfer.effectAllowed = 'copy';
                      event.dataTransfer.setData('text/plain', item.name);
                      onDrag?.(item);
                    }}
                    onDragEnd={() => onDrag?.(null)}
                    onClick={() => onUse(item)}
                    className="relative block w-full rounded text-left hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
                  >
                    <Picture media={item} />
                    {isPool && usedIds.has(item.id) && (
                      <span title={t('In your video')} className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-sky-600 text-white motion-safe:animate-in motion-safe:zoom-in-50">
                        <Check className="h-3.5 w-3.5" strokeWidth={3} aria-hidden />
                        <span className="sr-only">{t('In your video')}</span>
                      </span>
                    )}
                    <span className="mt-1 flex gap-1.5 text-xs">
                      <span className="min-w-0 flex-1 truncate font-medium">{item.name.replace(/\.[^.]+$/, '')}</span>
                      <span className="shrink-0 tabular-nums text-slate-500 dark:text-slate-400">{formatDuration(item.duration)}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </>
  );
};

/** Everything added to this video, on larger screens. */
const MediaPanel = (props: MediaListProps) => (
  <aside data-video-media className="flex min-h-0 flex-col border-r border-slate-200 dark:border-slate-800">
    <MediaList {...props} />
  </aside>
);

export default MediaPanel;
