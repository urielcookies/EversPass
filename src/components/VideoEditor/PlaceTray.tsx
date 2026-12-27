import type { ReactNode } from 'react';
import { isEmpty } from 'lodash-es';
import { RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { cleanView, getSmallestView, LARGEST_VIEW, setFit, USUAL_VIEW } from '@/lib/videoEditor/framing';
import type { Clip } from '@/lib/videoEditor/types';
import { cn } from '@/lib/utils';
import { Chips } from './controls';

interface PlaceTrayProps {
  clip: Clip;
  onChange: (changes: Partial<Clip>, group: string | null) => void;
  onDone: () => void;
  /** Next to the size, for what is on top of the video. */
  moves?: ReactNode;
}

/** How much of a clip shows, and how large. Moving it happens on the picture itself. */
const PlaceTray = ({ clip, onChange, onDone, moves }: PlaceTrayProps) => {
  const { t } = usePageText();
  const { fit, place, view = USUAL_VIEW } = clip;
  const size = place?.size ?? view.size;
  const setSize = (next: number) => onChange(place ? { place: { ...place, size: next } } : { view: cleanView({ ...view, size: next }) }, `size-${clip.id}`);
  return (
    <div className="flex items-center gap-3">
      {!place && (
        <div className="min-w-0">
          <Chips<Clip['fit'] | 'blur'>
            isRow
            label={t('Shape')}
            items={[
              { value: 'fill', name: t('Fill') },
              { value: 'fit', name: t('Show all') },
              { value: 'blur', name: t('Blurred edges') },
            ]}
            value={fit === 'fit' && clip.backdrop ? 'blur' : fit}
            onChange={(next) => onChange({ ...setFit(clip, next === 'fill' ? 'fill' : 'fit'), backdrop: next === 'blur' ? next : undefined }, null)}
          />
        </div>
      )}
      <input
        type="range"
        aria-label={t('Size')}
        min={place ? 0.05 : getSmallestView(fit)}
        max={place ? 2 : LARGEST_VIEW}
        step={0.01}
        value={size}
        onChange={(event) => setSize(Number(event.target.value))}
        onPointerUp={onDone}
        onKeyUp={onDone}
        className={cn('h-9 min-w-24 cursor-pointer accent-sky-600 dark:accent-sky-300 sm:max-w-xs', moves ? 'w-24 shrink-0 sm:w-48' : 'flex-1')}
      />
      {moves && <div className="min-w-0 flex-1">{moves}</div>}
      {!place && (
        <Button variant="ghost" size="icon" className="h-11 w-10 shrink-0" disabled={isEmpty(clip.view)} onClick={() => onChange({ view: undefined }, null)} aria-label={t('Back to the middle')} title={t('Back to the middle')}>
          <RotateCcw className="!size-5" />
        </Button>
      )}
    </div>
  );
};

export default PlaceTray;
