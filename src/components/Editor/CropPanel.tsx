import { RectangleVertical, RotateCwSquare } from 'lucide-react';
import { isEqual } from 'lodash-es';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import {
  flipDraftAspect,
  MAX_ANGLE,
  setDraftAngle,
  setDraftAspect,
  startCropDraft,
  turnDraft,
  type AspectKey,
  type CropDraft,
  type Dimensions,
} from '@/lib/editor/crop';
import { FULL_CROP } from '@/lib/editor/types';
import { cn } from '@/lib/utils';
import AdjustmentSlider from './AdjustmentSlider';

interface CropPanelProps {
  draft: CropDraft;
  photo: Dimensions;
  onChange: (draft: CropDraft) => void;
  onCancel: () => void;
  onDone: () => void;
}

const ASPECTS: { key: AspectKey; label: string }[] = [
  { key: 'free', label: 'Free' },
  { key: 'original', label: 'Original' },
  { key: '1:1', label: 'Square' },
  { key: '4:5', label: '4:5' },
  { key: '3:2', label: '3:2' },
  { key: '16:9', label: '16:9' },
];

const STRAIGHTEN = { key: 'straighten', label: 'Straighten', min: -MAX_ANGLE, max: MAX_ANGLE, step: 0.1 };

const CropPanel = ({ draft, photo, onChange, onCancel, onDone }: CropPanelProps) => {
  const { t } = usePageText('editor');
  return (
  <section aria-label={t('Crop')} className="space-y-2 px-4 py-3 lg:space-y-5 lg:p-0">
    <div className="flex gap-1.5 overflow-x-auto lg:grid lg:grid-cols-3">
      {ASPECTS.map(({ key, label }) => (
        <button
          key={key}
          type="button"
          aria-pressed={draft.aspect === key}
          onClick={() => onChange(setDraftAspect(draft, photo, key))}
          className={cn(
            'h-9 shrink-0 rounded-md px-3 text-sm',
            draft.aspect === key
              ? 'bg-slate-900 font-medium text-white dark:bg-slate-100 dark:text-slate-900'
              : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800',
          )}
        >
          {t(label)}
        </button>
      ))}
    </div>
    <AdjustmentSlider
      config={STRAIGHTEN}
      value={draft.crop.angle}
      onChange={(angle) => onChange(setDraftAngle(draft, photo, angle))}
    />
    <div className="flex gap-2">
      <Button variant="secondary-cta" className="flex-1 px-2" onClick={() => onChange(turnDraft(draft))}>
        <RotateCwSquare />
        {t('Rotate')}
      </Button>
      <Button
        variant="secondary-cta"
        className="flex-1 px-2"
        onClick={() => onChange(flipDraftAspect(draft, photo))}
      >
        <RectangleVertical className={cn(draft.isTall && 'rotate-90')} />
        {t(draft.isTall ? 'Make wide' : 'Make tall')}
      </Button>
    </div>
    <div className="flex gap-2">
      <Button
        variant="ghost"
        className="px-3"
        disabled={isEqual(draft.crop, FULL_CROP)}
        onClick={() => onChange(startCropDraft(FULL_CROP, photo))}
      >
        {t('Reset crop')}
      </Button>
      <Button variant="ghost" className="ml-auto px-3" onClick={onCancel}>
        {t('Cancel')}
      </Button>
      <Button variant="primary-cta" className="px-5" onClick={onDone}>
        {t('Done')}
      </Button>
    </div>
  </section>
  );
};

export default CropPanel;
