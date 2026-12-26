import { useEffect, useRef, useState } from 'react';
import { AudioLines, Film, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { useGlide } from '@/lib/motion';
import { STRIP_COLUMNS } from '@/lib/videoEditor/strips';
import type { Media } from '@/lib/videoEditor/types';
import { formatDuration } from './formatTime';

interface MediaPanelProps {
  media: Media[];
  onAddFiles: () => void;
  onUse: (media: Media) => void;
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

/** Everything added to this video, on larger screens. */
const MediaPanel = ({ media, onAddFiles, onUse }: MediaPanelProps) => {
  const { t } = usePageText();
  const listRef = useRef<HTMLUListElement>(null);
  useGlide(listRef, media.map(({ id }) => id).join());

  return (
    <aside data-video-media className="flex min-h-0 flex-col border-r border-slate-200 dark:border-slate-800">
      <div className="p-3.5">
        <Button variant="primary-cta" className="h-10 w-full" onClick={onAddFiles}>
          <Plus />
          {t('Add clips or audio')}
        </Button>
      </div>
      <ul ref={listRef} className="relative grid min-h-0 flex-1 auto-rows-min grid-cols-2 gap-x-2.5 gap-y-3 overflow-y-auto px-3.5 pb-4 [scrollbar-width:thin]">
        {media.map((item) => (
          <li key={item.id} data-glide={item.id} className="min-w-0">
            <button
              type="button"
              title={t('Add {name} at the red line', { name: item.name })}
              onClick={() => onUse(item)}
              className="block w-full rounded text-left hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
            >
              <Picture media={item} />
              <span className="mt-1 flex gap-1.5 text-xs">
                <span className="min-w-0 flex-1 truncate font-medium">{item.name.replace(/\.[^.]+$/, '')}</span>
                <span className="shrink-0 tabular-nums text-slate-500 dark:text-slate-400">{formatDuration(item.duration)}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </aside>
  );
};

export default MediaPanel;
