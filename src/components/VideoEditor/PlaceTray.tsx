import type { ReactNode } from 'react';
import { isEmpty } from 'lodash-es';
import { RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { cleanView, getSmallestView, LARGEST_VIEW, setFit, USUAL_VIEW } from '@/lib/videoEditor/framing';
import { getLargestLayer, SMALLEST_LAYER } from '@/lib/videoEditor/layerBox';
import type { Clip } from '@/lib/videoEditor/types';
import { Chips, Slider, toPercent } from './controls';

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
    <div data-two-rows>
      <div className="flex items-center gap-3">
        {!place && (
          <div className="min-w-0 flex-1">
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
        {moves && <div className="min-w-0 flex-1">{moves}</div>}
        {!place && (
          <Button variant="ghost" size="icon" className="h-9 w-10 shrink-0" disabled={isEmpty(clip.view)} onClick={() => onChange({ view: undefined }, null)} aria-label={t('Back to the middle')} title={t('Back to the middle')}>
            <RotateCcw className="!size-5" />
          </Button>
        )}
      </div>
      <Slider isLow label={t('Size')} value={size} min={place ? SMALLEST_LAYER : getSmallestView(fit)} max={place ? getLargestLayer(clip) : LARGEST_VIEW} step={0.01} usual={1} format={toPercent} onChange={setSize} onDone={onDone} />
    </div>
  );
};

export default PlaceTray;
