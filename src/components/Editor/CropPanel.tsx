import { RectangleVertical, RotateCwSquare } from 'lucide-react';
import { isEqual } from 'lodash-es';
import { Button } from '@/components/ui/button';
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

const CropPanel = ({ draft, photo, onChange, onCancel, onDone }: CropPanelProps) => (
  <section aria-label="Crop" className="space-y-2 lg:space-y-5">
    <h2 className="hidden text-sm font-semibold text-slate-900 dark:text-slate-100 lg:block">Crop</h2>
    <div className="flex gap-1.5 overflow-x-auto lg:grid lg:grid-cols-3">
      {ASPECTS.map(({ key, label }) => (
        <button
          key={key}
          type="button"
          aria-pressed={draft.aspect === key}
          onClick={() => onChange(setDraftAspect(draft, photo, key))}
          className={cn(
            'h-9 shrink-0 rounded-md border px-3 text-sm',
            draft.aspect === key
              ? 'border-sky-500 text-slate-900 dark:text-white'
              : 'border-slate-300 text-slate-600 hover:border-slate-400 dark:border-slate-700 dark:text-slate-300 dark:hover:border-slate-500',
          )}
        >
          {label}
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
        Rotate
      </Button>
      <Button
        variant="secondary-cta"
        className="flex-1 px-2"
        onClick={() => onChange(flipDraftAspect(draft, photo))}
      >
        <RectangleVertical className={cn(draft.isTall && 'rotate-90')} />
        {draft.isTall ? 'Make wide' : 'Make tall'}
      </Button>
    </div>
    <div className="flex gap-2">
      <Button
        variant="ghost"
        className="px-3"
        disabled={isEqual(draft.crop, FULL_CROP)}
        onClick={() => onChange(startCropDraft(FULL_CROP, photo))}
      >
        Reset crop
      </Button>
      <Button variant="ghost" className="ml-auto px-3" onClick={onCancel}>
        Cancel
      </Button>
      <Button variant="primary-cta" className="px-5" onClick={onDone}>
        Done
      </Button>
    </div>
  </section>
);

export default CropPanel;
