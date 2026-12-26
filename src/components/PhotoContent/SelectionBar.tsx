import { Download, Trash2, X } from 'lucide-react';
import type { PhotoRecord } from '@/services/fetchPhotosForSession';
import { downloadBlob } from '@/lib/editor/download';
import { createZip } from '@/lib/editor/zip';
import { usePageText } from '@/i18n/usePageText';
import { cn } from '@/lib/utils';

export interface SaveProgress {
  done: number;
  total: number;
}

const MB = 1024 ** 2;
/** Phones run out of memory with bigger files. */
const MAX_ZIP_SIZE = { phone: 150 * MB, computer: 500 * MB };
/** Phones can put a few photos straight in the gallery, but not from a zip file. */
const MAX_SEPARATE_FILES = 10;
const DOWNLOAD_GAP_MS = 400;

const getFile = async ({ image_url }: PhotoRecord, signal: AbortSignal): Promise<Blob> => {
  // A copy the page already showed can't be read again from the browser's cache
  const response = await fetch(image_url, { cache: 'no-store', signal });
  if (!response.ok) {
    throw new Error(`Download failed: ${response.status}`);
  }
  return response.blob();
};

const getName = ({ originalFilename, id }: PhotoRecord): string => originalFilename || `${id}.jpg`;

interface SaveOptions {
  albumName: string;
  isPhone: boolean;
  signal: AbortSignal;
  onProgress: (progress: SaveProgress) => void;
}

/** Saves the original files. Returns how many couldn't be saved. */
export const savePhotos = async (photos: PhotoRecord[], { albumName, isPhone, signal, onProgress }: SaveOptions): Promise<number> => {
  const isSeparate = photos.length === 1 || (isPhone && photos.length <= MAX_SEPARATE_FILES);
  const maxSize = isPhone ? MAX_ZIP_SIZE.phone : MAX_ZIP_SIZE.computer;
  const zipName = albumName.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'EversPass';
  let zip = createZip();
  let zipCount = 0;
  let failed = 0;

  const saveZip = () => {
    zipCount += 1;
    downloadBlob(zip.finish(), zipCount === 1 ? `${zipName}.zip` : `${zipName} ${zipCount}.zip`);
    zip = createZip();
  };

  for (const [index, photo] of photos.entries()) {
    onProgress({ done: index, total: photos.length });
    try {
      const file = await getFile(photo, signal);
      if (isSeparate) {
        downloadBlob(file, getName(photo));
        await new Promise((resolve) => setTimeout(resolve, DOWNLOAD_GAP_MS));
      } else {
        if (zip.count > 0 && zip.size + file.size > maxSize) {
          saveZip();
        }
        await zip.add(getName(photo), file);
      }
    } catch (error) {
      if (signal.aborted) {
        return 0;
      }
      console.error('Could not save a photo:', error);
      failed += 1;
    }
  }
  if (zip.count > 0) {
    saveZip();
  }
  return failed;
};

interface SelectionBarProps {
  count: number;
  canDelete: boolean;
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
const SelectionBar = ({ count, canDelete, onCancel, onSelectAll, onSave, onDelete }: SelectionBarProps) => {
  const { t } = usePageText();
  const countLabel = count === 1 ? t('1 selected') : t('{count} selected', { count });

  return (
    <>
      <div data-selection-bar className="fixed inset-x-0 top-0 z-40 flex h-14 items-center justify-between border-b border-slate-200 bg-white px-1.5 text-slate-950 dark:border-slate-800 dark:bg-slate-950 dark:text-white md:hidden">
        <button type="button" onClick={onCancel} className={textButtonClasses}>{t('Cancel')}</button>
        <span className="font-bold" aria-live="polite">{countLabel}</span>
        <button type="button" onClick={onSelectAll} className={textButtonClasses}>{t('All')}</button>
      </div>

      <div className="pointer-events-none sticky bottom-0 z-40 flex justify-center px-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] pt-6 max-md:bg-gradient-to-t max-md:from-white max-md:from-60% max-md:to-transparent max-md:dark:from-slate-950 md:pb-6">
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
            disabled={count === 0}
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
              disabled={count === 0}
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
