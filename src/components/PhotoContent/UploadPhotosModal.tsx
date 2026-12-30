import { useEffect, useMemo, useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Play, Plus, X } from 'lucide-react';
import { clamp, partition, round, sumBy } from 'lodash-es';
import { Dialog, DialogOverlay, DialogPortal } from '@/components/ui/dialog';
import { usePageText } from '@/i18n/usePageText';
import { cn } from '@/lib/utils';
import { getPreview } from '@/stores/uploadsStore';

interface UploadPhotosModalProps {
  /** The photos picked so far. The window shows while there are any. */
  files: File[];
  albumName: string;
  usedBytes: number;
  limitGB: number;
  onChange: (files: File[]) => void;
  onAddMore: () => void;
  onAdd: (files: File[]) => void;
}

const DEFAULT_SHAPE = 1;
const MEGABYTE = 1024 ** 2;

const formatSize = (bytes: number): string =>
  bytes >= 1024 * MEGABYTE ? `${round(bytes / (1024 * MEGABYTE), 1)} GB` : `${Math.max(Math.round(bytes / MEGABYTE), 1)} MB`;

interface PickedPhotoProps {
  file: File;
  isFitting: boolean;
  onRemove: () => void;
}

const PickedPhoto = ({ file, isFitting, onRemove }: PickedPhotoProps) => {
  const { t } = usePageText();
  const [url, setUrl] = useState<string>();
  const [shape, setShape] = useState(DEFAULT_SHAPE);

  useEffect(() => {
    let isGone = false;
    let made: string | undefined;
    void getPreview(file).then(({ blob, ratio }) => {
      if (!isGone && blob) {
        made = URL.createObjectURL(blob);
        setUrl(made);
        setShape(clamp(ratio ?? DEFAULT_SHAPE, 0.6, 2.2));
      }
    });
    return () => {
      isGone = true;
      if (made) {
        URL.revokeObjectURL(made);
      }
    };
  }, [file]);

  return (
    <li
      className="relative h-[7.5rem] overflow-hidden rounded bg-sky-200 dark:bg-sky-900 sm:h-44"
      style={{ flex: `${shape} 1 calc(var(--row) * ${shape})` }}
    >
      {url && (
        <img src={url} alt={file.name} className={cn('h-full w-full object-cover duration-300 animate-in fade-in', !isFitting && 'opacity-25')} />
      )}
      {file.type.startsWith('video/') && (
        <span className="pointer-events-none absolute left-1/2 top-1/2 flex h-10 w-10 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-slate-950/70 text-white">
          <Play className="ml-0.5 h-5 w-5 fill-current" aria-hidden="true" />
        </span>
      )}
      {!isFitting && (
        <span className="absolute inset-x-0 bottom-0 bg-amber-300 px-1.5 py-1 text-center text-xs font-bold leading-tight text-slate-950">
          {t("Doesn't fit")}
        </span>
      )}
      <button
        type="button"
        onClick={onRemove}
        aria-label={t('Remove photo')}
        className="group absolute right-0 top-0 flex h-11 w-11 items-start justify-end p-1.5 focus:outline-none"
      >
        <span className="flex h-[26px] w-[26px] items-center justify-center rounded-full bg-slate-950/75 text-white group-hover:bg-slate-950 group-focus-visible:ring-2 group-focus-visible:ring-white">
          <X className="h-4 w-4" strokeWidth={2.5} />
        </span>
      </button>
    </li>
  );
};

interface StorageBarProps {
  usedBytes: number;
  limitBytes: number;
  addedBytes: number;
  hasTooBig: boolean;
}

/** What is used already, and how much of the rest the picked photos would take. */
const StorageBar = ({ usedBytes, limitBytes, addedBytes, hasTooBig }: StorageBarProps) => {
  // A few photos should still show up as a sliver
  const getWidth = (bytes: number) => (bytes > 0 ? `max(${clamp((bytes / limitBytes) * 100, 0, 100)}%, 6px)` : 0);
  return (
    <div aria-hidden className="mt-2 flex h-1.5 gap-0.5 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
      {usedBytes > 0 && <div className="shrink-0 bg-sky-700 dark:bg-sky-500" style={{ width: getWidth(usedBytes) }} />}
      <div
        className={cn(
          'min-w-0 transition-[width] duration-300 motion-reduce:transition-none',
          hasTooBig ? 'bg-amber-500 dark:bg-amber-300' : 'bg-sky-400 dark:bg-sky-300',
        )}
        style={{ width: getWidth(addedBytes) }}
      />
    </div>
  );
};

/** A last look at the picked photos. Uploading them happens on the album's page, not in here. */
const UploadPhotosModal = ({ files, albumName, usedBytes, limitGB, onChange, onAddMore, onAdd }: UploadPhotosModalProps) => {
  const { t } = usePageText();
  // Keeps the photos on screen while the window slides away
  const lastFilesRef = useRef(files);
  if (files.length > 0) {
    lastFilesRef.current = files;
  }
  const shown = lastFilesRef.current;

  const keyByFile = useMemo(() => new WeakMap<File, number>(), []);
  const nextKeyRef = useRef(0);
  const getKey = (file: File): number => {
    const key = keyByFile.get(file) ?? (nextKeyRef.current += 1);
    keyByFile.set(file, key);
    return key;
  };

  const limitBytes = limitGB * 1024 * MEGABYTE;
  const leftBytes = Math.max(limitBytes - usedBytes, 0);
  // Checked first, so nobody waits for a big video to upload only to have it refused
  let freeBytes = leftBytes;
  const [fitting, tooBig] = partition(shown, ({ size }) => {
    const isFitting = size <= freeBytes;
    freeBytes -= isFitting ? size : 0;
    return isFitting;
  });
  const totalBytes = sumBy(shown, 'size');

  return (
    <Dialog open={files.length > 0} onOpenChange={(isOpen) => !isOpen && onChange([])}>
      <DialogPortal>
        <DialogOverlay />
        <DialogPrimitive.Content
          onOpenAutoFocus={(event) => event.preventDefault()}
          className="upload-sheet fixed inset-x-0 bottom-0 z-50 flex max-h-[88dvh] flex-col rounded-t-2xl bg-white pb-[max(0.875rem,env(safe-area-inset-bottom))] text-slate-950 shadow-2xl focus:outline-none dark:bg-slate-900 dark:text-white md:inset-x-auto md:bottom-auto md:left-1/2 md:top-1/2 md:max-h-[85dvh] md:w-[min(45rem,calc(100%-3rem))] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-2xl"
        >
          <div className="flex items-start gap-2 pb-3.5 pl-[1.125rem] pr-1.5 pt-5">
            <div className="min-w-0 flex-1">
              <DialogPrimitive.Title className="line-clamp-2 break-words text-[1.4rem] font-extrabold leading-tight [font-stretch:115%]">
                {shown.length === 1
                  ? t('Add 1 photo to {name}', { name: albumName })
                  : t('Add {count} photos to {name}', { count: shown.length, name: albumName })}
              </DialogPrimitive.Title>
              <DialogPrimitive.Description className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                {t('Everyone in the album will see them.')}
              </DialogPrimitive.Description>
            </div>
            <DialogPrimitive.Close
              aria-label={t('Close')}
              className="-mt-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-md hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:hover:bg-slate-800"
            >
              <X className="h-6 w-6" />
            </DialogPrimitive.Close>
          </div>

          <ul className="flex min-h-0 flex-wrap gap-1.5 overflow-y-auto overscroll-contain px-3.5 [--row:7.5rem] sm:[--row:11rem]">
            {shown.map((file) => (
              <PickedPhoto
                key={getKey(file)}
                file={file}
                isFitting={!tooBig.includes(file)}
                onRemove={() => onChange(files.filter((other) => other !== file))}
              />
            ))}
            <li className="h-[7.5rem] sm:h-44" style={{ flex: '0 0 6rem' }}>
              <button
                type="button"
                onClick={onAddMore}
                className="flex h-full w-full flex-col items-center justify-center gap-1 rounded border-2 border-dashed border-slate-300 text-sm font-semibold text-slate-600 hover:border-slate-500 hover:text-slate-950 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:border-slate-600 dark:text-slate-300 dark:hover:border-slate-400 dark:hover:text-white"
              >
                <Plus className="h-5 w-5" aria-hidden="true" />
                {t('More')}
              </button>
            </li>
            {/* Takes the rest of the last row, so its photos don't stretch */}
            <li aria-hidden="true" className="h-0" style={{ flex: '1000 0 0' }} />
          </ul>

          <div className="px-3.5 pt-3.5 md:flex md:items-center md:justify-between md:gap-6">
            <div className="min-w-0 px-0.5 pb-3.5 md:max-w-sm md:flex-1 md:pb-0">
              <p className={cn('text-sm', tooBig.length > 0 ? 'font-semibold text-amber-700 dark:text-amber-300' : 'text-slate-600 dark:text-slate-400')}>
                {tooBig.length > 0
                  ? t("You have {left} left. What doesn't fit won't be added.", { left: formatSize(leftBytes) })
                  : t('{size}, and you have {left} left', { size: formatSize(totalBytes), left: formatSize(leftBytes) })}
              </p>
              <StorageBar usedBytes={usedBytes} limitBytes={limitBytes} addedBytes={sumBy(fitting, 'size')} hasTooBig={tooBig.length > 0} />
            </div>
            <button
              type="button"
              onClick={() => onAdd(fitting)}
              disabled={fitting.length === 0}
              className="h-[3.125rem] w-full shrink-0 rounded-md bg-sky-600 px-8 font-semibold text-white transition-[background-color,transform] hover:bg-sky-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:ring-offset-2 active:scale-[0.98] disabled:opacity-50 dark:focus-visible:ring-offset-slate-900 md:w-auto"
            >
              {fitting.length === 1 ? t('Add 1 photo') : t('Add {count} photos', { count: fitting.length })}
            </button>
          </div>
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  );
};

export default UploadPhotosModal;
