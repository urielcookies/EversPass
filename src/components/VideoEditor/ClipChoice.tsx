import { useEffect, useRef } from 'react';
import { getStripCell, loadStrip } from '@/lib/videoEditor/strips';
import { toSeconds, type Clip, type Media } from '@/lib/videoEditor/types';
import { cn } from '@/lib/utils';

const Picture = ({ clip, media }: { clip: Clip; media: Media }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { strip, stripCount = 1, duration } = media;
  useEffect(() => {
    let isCurrent = true;
    void (strip && loadStrip(strip).then((bitmap) => {
      const canvas = canvasRef.current;
      if (!isCurrent || !canvas) {
        return;
      }
      const { x, y, width, height } = getStripCell(bitmap, stripCount, toSeconds(clip.offset + clip.duration / 2), toSeconds(duration));
      Object.assign(canvas, { width, height });
      canvas.getContext('2d')?.drawImage(bitmap, x, y, width, height, 0, 0, width, height);
    }, () => undefined));
    return () => {
      isCurrent = false;
    };
  }, [clip.duration, clip.offset, duration, strip, stripCount]);
  return <canvas ref={canvasRef} aria-hidden className="aspect-video w-full rounded-sm bg-slate-200 object-cover dark:bg-slate-800" />;
};

interface ClipChoiceProps {
  label: string;
  clips: readonly Clip[];
  byId: Record<string, Media | undefined>;
  value: string | null;
  onChoose: (id: string) => void;
}

/** A row of clips to choose one from, by its picture. */
const ClipChoice = ({ label, clips, byId, value, onChoose }: ClipChoiceProps) => (
  <fieldset className="min-w-0">
    <legend className="mb-2 text-sm font-semibold">{label}</legend>
    <div className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:thin]">
      {clips.map((clip) => {
        const media = byId[clip.mediaId];
        return (
          media && (
            <button
              key={clip.id}
              type="button"
              aria-pressed={clip.id === value}
              onClick={() => onChoose(clip.id)}
              className={cn('w-28 shrink-0 rounded-md border-2 border-transparent p-0.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500', clip.id === value && 'border-sky-600 dark:border-sky-300')}
            >
              <Picture clip={clip} media={media} />
              <span className="mt-1 block truncate px-0.5 text-xs">{media.name.replace(/\.[^.]+$/, '')}</span>
            </button>
          )
        );
      })}
    </div>
  </fieldset>
);

export default ClipChoice;
