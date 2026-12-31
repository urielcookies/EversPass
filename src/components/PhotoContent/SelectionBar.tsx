import { useEffect, useRef } from 'react';
import { sumBy } from 'lodash-es';
import { CircleCheck, Download, Loader2, Trash2, X } from 'lucide-react';
import type { PhotoRecord } from '@/services/fetchPhotosForSession';
import { downloadFile } from '@/lib/downloadFile';
import { downloadBlob } from '@/lib/editor/download';
import { usePageText } from '@/i18n/usePageText';
import { cn } from '@/lib/utils';

export interface SaveProgress {
  done: number;
  total: number;
  /** How much of the current file is here, from 0 to 1. */
  share?: number;
}

/** Photos on an iPhone or iPad that only need a tap to get to the Photos app. */
export interface ReadyPhotos {
  files: File[];
  first: number;
  last: number;
  total: number;
  onSaved: () => void;
}

const DOWNLOAD_GAP_MS = 400;
/** iPhones hold these in memory until they're saved. */
const MAX_GROUP_COUNT = 20;
const MAX_GROUP_SIZE = 100 * 1024 ** 2;
const SAVED_SHOWN_MS = 7000;

const FILE_TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  heic: 'image/heic',
  heif: 'image/heif',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
};

const getName = ({ originalFilename, id }: PhotoRecord): string => originalFilename || `${id}.jpg`;

/** iPhones and iPads put downloads in the Files app, where people don't look for photos. */
export const canSaveToPhotos = (): boolean =>
  navigator.vendor.startsWith('Apple') && navigator.maxTouchPoints > 1 && typeof navigator.canShare === 'function';

/** The same name twice would leave one of them out. */
const getFreeName = (name: string, files: File[]): string => {
  const [, base, ending] = /^(.*?)(\.[^.]*)?$/s.exec(name) ?? [];
  let freeName = name;
  for (let copy = 2; files.some((file) => file.name === freeName); copy += 1) {
    freeName = `${base} ${copy}${ending ?? ''}`;
  }
  return freeName;
};

/** Opens Apple's menu, which only works right after a tap. */
const openSaveMenu = async (files: File[]): Promise<'done' | 'closed' | 'needsTap'> => {
  try {
    await navigator.share({ files });
    return 'done';
  } catch (error) {
    const name = error instanceof DOMException ? error.name : '';
    if (name === 'AbortError') {
      return 'closed';
    }
    if (name === 'NotAllowedError') {
      return 'needsTap';
    }
    files.forEach((file) => downloadBlob(file, file.name));
    return 'done';
  }
};

interface SaveOptions {
  signal: AbortSignal;
  onProgress: (progress: SaveProgress) => void;
  /** Waits until the person saved these with a tap, or stopped. */
  onReady: (ready: Omit<ReadyPhotos, 'onSaved'>) => Promise<void>;
}

/** Saves the original files as photos, never as one zip. Returns how many couldn't be saved. */
export const savePhotos = async (photos: PhotoRecord[], { signal, onProgress, onReady }: SaveOptions): Promise<number> => {
  const total = photos.length;
  const isApple = canSaveToPhotos();
  let group: File[] = [];
  let first = 1;
  let failed = 0;

  const saveGroup = async (last: number) => {
    if (group.length > 0 && !signal.aborted) {
      const isOver = total === 1 && (await openSaveMenu(group)) !== 'needsTap';
      if (!isOver) {
        await onReady({ files: group, first, last, total });
      }
    }
    group = [];
    first = last + 1;
  };

  for (const [index, photo] of photos.entries()) {
    onProgress({ done: index, total });
    try {
      const file = await downloadFile(photo.image_url, signal, (share) => onProgress({ done: index, total, share }));
      const type = FILE_TYPES[getName(photo).split('.').pop()?.toLowerCase() ?? ''];
      if (isApple && type && navigator.canShare({ files: [new File([file], getName(photo), { type })] })) {
        if (sumBy(group, 'size') + file.size > MAX_GROUP_SIZE) {
          await saveGroup(index);
        }
        group.push(new File([file], getFreeName(getName(photo), group), { type }));
        if (group.length === MAX_GROUP_COUNT) {
          await saveGroup(index + 1);
        }
      } else {
        downloadBlob(file, getName(photo));
        await new Promise((resolve) => setTimeout(resolve, DOWNLOAD_GAP_MS));
      }
    } catch (error) {
      if (!signal.aborted) {
        console.error('Could not save a photo:', error);
        failed += 1;
      }
    }
    if (signal.aborted) {
      return 0;
    }
  }
  await saveGroup(total);
  return failed;
};

interface SaveMessageProps {
  saving: SaveProgress | null;
  ready: ReadyPhotos | null;
  /** How many were just saved. */
  savedCount: number;
  isPhone: boolean;
  onCancel: () => void;
  onHide: () => void;
}

const messageButtonClasses =
  'min-h-11 shrink-0 rounded-md px-3 font-bold focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500';

/** Says what is happening while photos are saved, and where to find them. */
export const SaveMessage = ({ saving, ready, savedCount, isPhone, onCancel, onHide }: SaveMessageProps) => {
  const { t } = usePageText();
  const saveButtonRef = useRef<HTMLButtonElement>(null);
  const isApple = canSaveToPhotos();

  useEffect(() => {
    saveButtonRef.current?.focus({ preventScroll: true });
  }, [ready]);

  useEffect(() => {
    if (savedCount === 0) {
      return;
    }
    const timer = setTimeout(onHide, SAVED_SHOWN_MS);
    return () => clearTimeout(timer);
  }, [savedCount, onHide]);

  const handleSave = async () => {
    if (ready && (await openSaveMenu(ready.files)) === 'done') {
      ready.onSaved();
    }
  };

  const getReadyTitle = ({ files, first, last, total }: ReadyPhotos): string => {
    if (files.length === 1 && total === 1) {
      return t('Your photo is ready');
    }
    return first === 1 && last === total
      ? t('Your {count} photos are ready', { count: files.length })
      : t('Photos {first} to {last} of {total} are ready', { first, last, total });
  };

  const getContent = () => {
    if (ready) {
      return { title: getReadyTitle(ready), detail: t('Tap the button. Then tap "Save" in the list that opens.') };
    }
    if (saving) {
      const values = { done: saving.done + 1, total: saving.total };
      if (saving.total === 1) {
        return { title: t('Saving, {percent}%', { percent: Math.round((saving.share ?? 0) * 100) }) };
      }
      return isApple
        ? { title: t('Getting {done} of {total} ready', values) }
        : { title: t('Saving {done} of {total}', values), detail: t('If your browser asks, choose Allow.') };
    }
    if (isApple) {
      return { title: t('Done'), detail: t('What you saved is in your Photos app.') };
    }
    return {
      title: t('{count} photos saved', { count: savedCount }),
      detail: isPhone ? t('Look in your gallery or in Downloads.') : t('Look in your Downloads folder.'),
    };
  };

  const { title, detail } = getContent();

  return (
    <div
      role="status"
      className="pointer-events-none fixed inset-x-3.5 bottom-[calc(5.75rem+var(--safe-bottom)+var(--tabs-height))] z-50 flex justify-center"
    >
      <div
        data-save-message
        className="pointer-events-auto w-full max-w-[26rem] rounded-lg bg-slate-950 py-2.5 pl-4 pr-2 text-white shadow-[0_10px_34px_rgb(0_0_0/0.4)] duration-300 ease-out animate-in fade-in slide-in-from-bottom-6 dark:bg-white dark:text-slate-950"
      >
        <div className="flex min-h-11 items-center gap-3">
          {saving && !ready ? (
            <Loader2 className="h-5 w-5 shrink-0 animate-spin" aria-hidden="true" />
          ) : (
            <CircleCheck className="h-6 w-6 shrink-0 text-sky-300 dark:text-sky-700" aria-hidden="true" />
          )}
          <div className="min-w-0 flex-1">
            <p className="font-bold leading-tight [font-variant-numeric:tabular-nums]">{title}</p>
            {detail && <p className="mt-0.5 text-sm leading-snug text-slate-300 dark:text-slate-600">{detail}</p>}
          </div>
          {(saving || ready) && (
            <button
              type="button"
              onClick={onCancel}
              className={cn(messageButtonClasses, 'text-sky-300 hover:bg-slate-800 dark:text-sky-700 dark:hover:bg-slate-100')}
            >
              {t('Cancel')}
            </button>
          )}
        </div>
        {ready && (
          <button
            ref={saveButtonRef}
            type="button"
            onClick={() => void handleSave()}
            className={cn(buttonClasses, 'mb-1.5 mt-2 w-[calc(100%-0.5rem)] bg-sky-600 text-white hover:bg-sky-700 md:h-12')}
          >
            <Download className="h-[18px] w-[18px]" aria-hidden="true" />
            {t('Save to Photos')}
          </button>
        )}
      </div>
    </div>
  );
};

interface SelectionBarProps {
  count: number;
  canDelete: boolean;
  isSaving: boolean;
  onCancel: () => void;
  onSelectAll: () => void;
  onSave: () => void;
  onDelete: () => void;
}

const textButtonClasses =
  'rounded-md px-2 py-2 font-bold focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500';
const buttonClasses =
  'inline-flex h-12 items-center justify-center gap-2 whitespace-nowrap rounded-md px-5 font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 disabled:opacity-40 md:h-11';

/** Takes over the top of the screen on phones, with its buttons at the bottom. Computers get one bar. */
const SelectionBar = ({ count, canDelete, isSaving, onCancel, onSelectAll, onSave, onDelete }: SelectionBarProps) => {
  const { t } = usePageText();
  const countLabel = count === 1 ? t('1 selected') : t('{count} selected', { count });

  return (
    <>
      <div data-selection-bar className="fixed inset-x-0 top-0 z-40 flex h-14 items-center justify-between border-b border-slate-200 bg-white px-1.5 text-slate-950 dark:border-slate-800 dark:bg-slate-950 dark:text-white md:hidden">
        <button type="button" onClick={onCancel} className={textButtonClasses}>{t('Cancel')}</button>
        <span className="font-bold" aria-live="polite">{countLabel}</span>
        <button type="button" onClick={onSelectAll} className={textButtonClasses}>{t('All')}</button>
      </div>

      <div className="pointer-events-none sticky bottom-[var(--tabs-height)] z-40 flex justify-center px-3.5 pb-[max(0.875rem,var(--safe-bottom))] pt-6 max-md:bg-gradient-to-t max-md:from-white max-md:from-60% max-md:to-transparent max-md:dark:from-slate-950 md:pb-6">
        <div data-selection-bar className="pointer-events-auto flex w-full items-center gap-2.5 md:w-auto md:rounded-lg md:border md:border-slate-200 md:bg-white md:p-2 md:shadow-[0_10px_30px_rgb(0_0_0/0.25)] md:dark:border-slate-700 md:dark:bg-slate-900">
          <button
            type="button"
            onClick={onCancel}
            aria-label={t('Cancel')}
            className="hidden h-11 w-11 items-center justify-center rounded-md hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:hover:bg-slate-800 md:flex"
          >
            <X className="h-5 w-5" />
          </button>
          <span className="hidden min-w-28 font-bold text-slate-950 dark:text-white md:block">{countLabel}</span>
          <button type="button" onClick={onSelectAll} className={cn(textButtonClasses, 'hidden text-slate-700 dark:text-slate-200 md:block')}>
            {t('Select all')}
          </button>
          <button
            type="button"
            onClick={onSave}
            disabled={count === 0 || isSaving}
            className={cn(buttonClasses, 'flex-1 bg-sky-600 text-white enabled:hover:bg-sky-700 md:flex-none')}
          >
            <Download className="h-[18px] w-[18px]" aria-hidden="true" />
            <span className="md:hidden">{count > 0 ? t('Save {count} to phone', { count }) : t('Save to phone')}</span>
            <span className="hidden md:inline">{count > 0 ? t('Download {count}', { count }) : t('Download')}</span>
          </button>
          {canDelete && (
            <button
              type="button"
              onClick={onDelete}
              disabled={count === 0 || isSaving}
              className={cn(
                buttonClasses,
                'bg-slate-200 text-red-700 enabled:hover:bg-slate-300 dark:bg-slate-800 dark:text-red-300 dark:enabled:hover:bg-slate-700',
              )}
            >
              <Trash2 className="h-[18px] w-[18px] max-[374px]:hidden" aria-hidden="true" />
              {t('Delete')}
            </button>
          )}
        </div>
      </div>
    </>
  );
};

export default SelectionBar;
