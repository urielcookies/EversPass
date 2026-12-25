import { ArrowUp } from 'lucide-react';
import type { PhotoRecord } from '@/services/fetchPhotosForSession';
import { usePageText } from '@/i18n/usePageText';

interface NewPhotosButtonProps {
  photos: PhotoRecord[];
  onShow: () => void;
}

const PREVIEW_COUNT = 3;

/** Photos others added wait here, so what someone is looking at doesn't move. */
const NewPhotosButton = ({ photos, onShow }: NewPhotosButtonProps) => {
  const { t } = usePageText();
  if (photos.length === 0) {
    return null;
  }
  const images = photos
    .map(({ media_type, thumbnail_420_url, video_thumbnail_url }) =>
      media_type === 'video' ? video_thumbnail_url : thumbnail_420_url,
    )
    .filter((image): image is string => Boolean(image))
    .slice(0, PREVIEW_COUNT);

  return (
    <div className="pointer-events-none fixed inset-x-0 top-[116px] z-40 flex justify-center px-4 md:top-20" role="status">
      <button
        type="button"
        onClick={onShow}
        className="pointer-events-auto flex items-center gap-2.5 rounded-full bg-slate-950 py-1.5 pl-1.5 pr-4 text-[0.95rem] font-bold text-white shadow-[0_6px_20px_rgb(0_0_0/0.35)] duration-300 animate-in fade-in slide-in-from-top-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:bg-white dark:text-slate-950"
      >
        <span className="flex min-h-8 items-center pl-1">
          {images.map((image) => (
            <img
              key={image}
              src={image}
              alt=""
              className="-ml-3 h-8 w-8 rounded-full border-2 border-slate-950 object-cover first:-ml-1 dark:border-white"
            />
          ))}
        </span>
        {photos.length === 1 ? t('1 new photo') : t('{count} new photos', { count: photos.length })}
        <ArrowUp className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
};

export default NewPhotosButton;
