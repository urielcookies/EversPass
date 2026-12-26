import { useEffect, useState } from 'react';
import { sumBy } from 'lodash-es';
import { ImagePlus, Lock } from 'lucide-react';
import DeviceNote from '@/components/Editor/DeviceNote';
import PrivateNote from '@/components/Editor/PrivateNote';
import { Button } from '@/components/ui/button';
import { formatBytes } from '@/components/VideoEditor/formatBytes';
import { usePageText } from '@/i18n/usePageText';
import { listProjects, loadPhoto } from '@/lib/editor/storage';
import { cn } from '@/lib/utils';
import { getFreeSpace } from '@/lib/videoEditor/storage';

interface PhotosHeaderProps {
  isDisabled: boolean;
  /** Dimmed while photos are being picked, instead of removed, so nothing below moves. */
  isResting?: boolean;
  onChoose: () => void;
}

/** The top of the photo editor, laid out like the top of the albums page. */
export const PhotosHeader = ({ isDisabled, isResting = false, onChoose }: PhotosHeaderProps) => {
  const { t } = usePageText('editor');
  return (
    <header
      inert={isResting}
      className={cn('mb-6 flex flex-wrap items-end gap-x-4 gap-y-5 transition-opacity lg:mb-7', isResting && 'opacity-40')}
    >
      <div className="mr-auto max-sm:w-full">
        <h1 className="text-3xl font-bold leading-none text-slate-950 [font-stretch:115%] dark:text-white lg:text-4xl">
          {t('Photo Editor')}
        </h1>
        <PrivateNote className="mt-4 max-sm:hidden" />
        <p className="mt-4 flex items-start gap-2 text-sm font-medium text-slate-700 dark:text-slate-300 sm:hidden">
          <Lock className="mt-0.5 h-4 w-4 shrink-0 text-sky-700 dark:text-sky-300" aria-hidden />
          {t('Only you can see these photos.')}
        </p>
      </div>
      <Button
        variant="primary-cta"
        className="h-11 shrink-0 text-[15px] shadow-none"
        onClick={onChoose}
        disabled={isDisabled}
      >
        <ImagePlus />
        {t('Choose photos')}
      </Button>
    </header>
  );
};

const measurePhotos = async (): Promise<number> => {
  const photos = await listProjects();
  const files = await Promise.all(photos.map(({ id }) => loadPhoto(id)));
  return sumBy(files, (file) => file?.size ?? 0) + sumBy(photos, ({ thumbnail }) => thumbnail?.size ?? 0);
};

/** Says where the photos are kept, below them. */
export const PhotosNote = ({ photoCount }: { photoCount: number }) => {
  const { t } = usePageText('editor');
  const [used, setUsed] = useState(0);
  const [freeSpace, setFreeSpace] = useState<number | null>(null);

  useEffect(() => {
    void getFreeSpace().then(setFreeSpace);
    void measurePhotos()
      .then(setUsed)
      .catch(() => undefined);
  }, [photoCount]);

  const usage = [
    used > 0 && t('Your photos use {size}.', { size: formatBytes(used) }),
    freeSpace !== null && t("There's room for about {size} more.", { size: formatBytes(freeSpace) }),
  ];
  return (
    <DeviceNote
      area="photo"
      usage={usage.filter(Boolean).join(' ')}
      advice={t("If you clear this browser's data or switch devices, they won't be there. Download the ones you want to keep.")}
    />
  );
};

interface StartScreenProps {
  isDragging: boolean;
  isOpening: boolean;
  onChoose: () => void;
}

const PRINT_CLASS =
  'absolute inset-0 rounded-sm border-4 border-b-[12px] border-white shadow-md transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none dark:border-slate-200';

/** Shown only while there are no saved photos. */
const StartScreen = ({ isDragging, isOpening, onChoose }: StartScreenProps) => {
  const { t } = usePageText('editor');
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto mt-px max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-12">
        <PhotosHeader isDisabled={isOpening} onChoose={onChoose} />
        <h2 className="mb-5 text-xl font-bold text-slate-950 [font-stretch:112%] dark:text-white">{t('Your photos')}</h2>
        <button
          type="button"
          onClick={onChoose}
          disabled={isOpening}
          className={cn(
            'group flex h-60 w-full flex-col items-center justify-center rounded-md border-2 border-dashed px-6 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 lg:h-72',
            // Nothing can be dropped here without a mouse, so it looks like an empty album instead.
            '[@media(hover:none)]:border-0 [@media(hover:none)]:bg-slate-100 [@media(hover:none)]:dark:bg-slate-900',
            isDragging
              ? 'border-sky-500 bg-sky-500/10'
              : 'border-slate-300 hover:border-slate-400 hover:bg-slate-50 dark:border-slate-700 dark:hover:border-slate-500 dark:hover:bg-slate-900',
          )}
        >
          <span aria-hidden className="relative block h-20 w-[4.25rem]">
            <span
              className={cn(
                PRINT_CLASS,
                'bg-[#e3b04b]',
                isDragging ? '-translate-x-9 -rotate-[16deg]' : '-translate-x-4 -rotate-[9deg] group-hover:-translate-x-7 group-hover:-rotate-[13deg]',
              )}
            />
            <span
              className={cn(
                PRINT_CLASS,
                'bg-[#b5533c]',
                isDragging ? 'translate-x-9 rotate-[16deg]' : 'translate-x-4 rotate-[9deg] group-hover:translate-x-7 group-hover:rotate-[13deg]',
              )}
            />
            <span className={cn(PRINT_CLASS, 'bg-sky-600', isDragging && '-translate-y-2')} />
          </span>
          <span className="mt-6 font-semibold text-slate-900 dark:text-slate-100">
            {isDragging ? (
              t('Let go to add them')
            ) : (
              <>
                <span className="[@media(hover:none)]:hidden">{t('Drop your photos here')}</span>
                <span className="hidden [@media(hover:none)]:inline">{t('No photos yet')}</span>
              </>
            )}
          </span>
          <span className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            <span className="[@media(hover:none)]:hidden">{t('Or click to choose them.')} </span>
            {t('JPEG, PNG, WebP or camera RAW.')}
          </span>
        </button>
        <PhotosNote photoCount={0} />
      </div>
    </div>
  );
};

export default StartScreen;
