import { useState } from 'react';
import { useStore } from '@nanostores/react';
import { FlipHorizontal2, Grid3x3, RectangleVertical, RotateCwSquare } from 'lucide-react';
import { isEqual } from 'lodash-es';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import {
  flipDraft,
  flipDraftAspect,
  getShownAngle,
  MAX_ANGLE,
  setDraftAngle,
  setDraftAspect,
  startCropDraft,
  turnDraft,
  type AspectKey,
  type CropDraft,
  type Dimensions,
} from '@/lib/editor/crop';
import { $grids, changeGrids, GRID_LABELS, GRIDS } from '@/lib/editor/grid';
import { FULL_CROP } from '@/lib/editor/types';
import { cn } from '@/lib/utils';
import AdjustmentSlider, { formatValue } from './AdjustmentSlider';
import { DiagonalsIcon } from './PhotoGrid';

interface CropPanelProps {
  draft: CropDraft;
  photo: Dimensions;
  onChange: (draft: CropDraft) => void;
  onCancel: () => void;
  onDone: () => void;
}

/** The numbers say which way they stand. The words keep the way the photo is. */
const ASPECTS: { key: AspectKey; label: string; isTall?: boolean }[] = [
  { key: 'free', label: 'Free' },
  { key: 'original', label: 'Original' },
  { key: '1:1', label: 'Square' },
  { key: '4:5', label: '4:5' },
  { key: '16:9', label: '9:16', isTall: true },
  { key: '16:9', label: '16:9', isTall: false },
  { key: '3:2', label: '3:2' },
];

const TILTS = [
  { key: 'angle', label: 'Straighten', min: -MAX_ANGLE, max: MAX_ANGLE, step: 0.1 },
  { key: 'vertical', label: 'Vertical', min: -100, max: 100, step: 1 },
  { key: 'horizontal', label: 'Horizontal', min: -100, max: 100, step: 1 },
] as const;

type Tilt = (typeof TILTS)[number]['key'];

const CropPanel = ({ draft, photo, onChange, onCancel, onDone }: CropPanelProps) => {
  const { t } = usePageText('editor');
  const { crop: grid } = useStore($grids);
  const [phoneTilt, setPhoneTilt] = useState<Tilt>('angle');

  const changeTilt = (key: Tilt, value: number) =>
    onChange(
      key === 'angle'
        ? setDraftAngle(draft, photo, value)
        : { ...draft, crop: { ...draft.crop, [key]: value }, anchor: { ...draft.anchor, [key]: value } },
    );

  // Mirrored, a photo leans the other way
  const getTilt = (key: Tilt): number => (key === 'angle' ? getShownAngle(draft.crop) : draft.crop[key]);

  const selectedTilt = TILTS.find(({ key }) => key === phoneTilt) ?? TILTS[0];
  return (
  <section aria-label={t('Crop')} className="space-y-2 px-4 py-3 lg:space-y-5 lg:p-0">
    <div className="flex gap-1.5 overflow-x-auto lg:grid lg:grid-cols-12">
      {ASPECTS.map(({ key, label, isTall }) => {
        const isChosen = draft.aspect === key && (isTall ?? draft.isTall) === draft.isTall;
        return (
          <button
            key={label}
            type="button"
            aria-pressed={isChosen}
            onClick={() => onChange(setDraftAspect(draft, photo, key, isTall))}
            className={cn(
              'h-9 shrink-0 rounded-md px-2 text-sm lg:px-1',
              label.includes(':') ? 'lg:col-span-3' : 'lg:col-span-4',
              isChosen
                ? 'bg-slate-900 font-medium text-white dark:bg-slate-100 dark:text-slate-900'
                : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800',
            )}
          >
            {t(label)}
          </button>
        );
      })}
    </div>
    {/* Phones show one at a time, which leaves more room for the photo. */}
    <div className="lg:hidden">
      <div role="group" aria-label={t('What to straighten')} className="flex justify-around">
        {TILTS.map((tilt) => {
          const value = getTilt(tilt.key);
          return (
            <button
              key={tilt.key}
              type="button"
              aria-pressed={tilt.key === phoneTilt}
              onClick={() => setPhoneTilt(tilt.key)}
              className={cn(
                'flex h-11 flex-col items-center justify-center px-2 text-sm font-medium',
                tilt.key === phoneTilt ? 'text-slate-950 dark:text-white' : 'text-slate-600 dark:text-slate-400',
              )}
            >
              {t(tilt.label)}
              <span
                className={cn(
                  'text-xs font-normal tabular-nums',
                  value === 0 ? 'text-slate-500 dark:text-slate-400' : 'text-amber-700 dark:text-amber-300',
                )}
              >
                {formatValue(value, tilt)}
              </span>
            </button>
          );
        })}
      </div>
      <AdjustmentSlider
        key={phoneTilt}
        config={selectedTilt}
        value={getTilt(phoneTilt)}
        onChange={(value) => changeTilt(phoneTilt, value)}
        isAlwaysDial
        isBare
      />
    </div>
    <div className="hidden lg:block">
      {TILTS.map((tilt) => (
        <AdjustmentSlider
          key={tilt.key}
          config={tilt}
          value={getTilt(tilt.key)}
          onChange={(value) => changeTilt(tilt.key, value)}
          isAlwaysDial
        />
      ))}
      <p className="mt-2 text-xs text-slate-600 dark:text-slate-400">
        {t('Vertical fixes buildings that lean back. Horizontal fixes walls seen from the side.')}
      </p>
    </div>
    <div className="flex flex-wrap gap-2">
      <Button variant="secondary-cta" className="flex-1 px-1.5" onClick={() => onChange(turnDraft(draft))}>
        <RotateCwSquare />
        {t('Rotate')}
      </Button>
      <Button
        variant="secondary-cta"
        className="flex-1 px-1.5"
        aria-label={t('Flip left to right')}
        title={t('Flip left to right')}
        onClick={() => onChange(flipDraft(draft))}
      >
        <FlipHorizontal2 />
        {t('Flip')}
      </Button>
      <Button
        variant="secondary-cta"
        className="flex-1 px-1.5"
        onClick={() => onChange(flipDraftAspect(draft, photo))}
      >
        <RectangleVertical className={cn(draft.isTall && 'rotate-90')} />
        {t(draft.isTall ? 'Make wide' : 'Make tall')}
      </Button>
    </div>
    <div className="flex gap-2 max-[359px]:gap-0 max-[359px]:[&_button]:px-2">
      <Button
        variant="ghost"
        className="px-3"
        disabled={isEqual(draft.crop, FULL_CROP)}
        onClick={() => onChange(startCropDraft(FULL_CROP, photo))}
      >
        {t('Reset crop')}
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className={cn('h-10 w-10 shrink-0', grid === 'off' && 'opacity-50')}
        aria-label={t('Grid: {name}', { name: t(GRID_LABELS[grid]) })}
        title={t('Grid: {name}', { name: t(GRID_LABELS[grid]) })}
        onClick={() => changeGrids({ crop: GRIDS[(GRIDS.indexOf(grid) + 1) % GRIDS.length] })}
      >
        {grid === 'diagonals' ? <DiagonalsIcon /> : <Grid3x3 />}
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
