import { ImagePlus } from 'lucide-react';
import { usePageText } from '@/i18n/usePageText';

interface UploadPhotosMessageProps {
  /** Left out for people who can only look. */
  handleOpenUploadModal?: () => void;
}

const UploadPhotosMessage = ({ handleOpenUploadModal }: UploadPhotosMessageProps) => {
  const { t } = usePageText();

  return (
    <div id="empty-state" className="mx-auto flex max-w-md flex-col items-center px-5 py-12 text-center md:py-20">
      <ImagePlus className="h-9 w-9 text-sky-600 dark:text-sky-300" strokeWidth={1.75} aria-hidden="true" />
      <h2 className="mt-4 text-2xl font-extrabold text-slate-950 dark:text-white">
        {handleOpenUploadModal ? t('Your Album is Ready') : t('No photos yet')}
      </h2>
      <p className="mt-2 text-slate-600 dark:text-slate-400">
        {handleOpenUploadModal ? t('Upload the first photos to get started.') : t('New photos will show up here on their own.')}
      </p>
      {handleOpenUploadModal && (
        <button
          type="button"
          onClick={handleOpenUploadModal}
          className="mt-6 h-12 rounded-md bg-sky-600 px-6 font-semibold text-white transition-colors hover:bg-sky-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
        >
          {t('Upload Your First Photo')}
        </button>
      )}
    </div>
  );
};

export default UploadPhotosMessage;
