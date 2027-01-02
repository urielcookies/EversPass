import { useRef, useState } from 'react';
import { pick } from 'lodash-es';
import { Brush, ChevronLeft, ChevronRight, Circle, Contrast, Eraser, Eye, Lasso, Pipette, SunMedium, Sunset, Trash2, type LucideIcon } from 'lucide-react';
import { usePageText, type Translate } from '@/i18n/usePageText';
import {
  DEFAULT_BRIGHTNESS,
  DEFAULT_BRUSH_SIZE,
  DEFAULT_COLOR_RANGE,
  DEFAULT_SOFTNESS,
  hasMaskEffect,
  isPainted,
  FIRST_NEW_COLOR,
  MAX_MASKS,
} from '@/lib/editor/masks';
import {
  MASK_EXTRA_KEYS,
  MASK_KEYS,
  SLIDER_GROUPS,
  type AdjustmentKey,
  type Mask,
  type MaskExtraKey,
  type MaskKey,
  type MaskKind,
  type SliderConfig,
} from '@/lib/editor/types';
import { useGlide } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { SettingPicker, useStepHandlers } from './AdjustmentPanel';
import AdjustmentSlider from './AdjustmentSlider';
import { HUE_STOPS } from './ColorGrade';

export interface BrushSettings {
  /** Radius as a share of the photo's longest side. */
  size: number;
  softness: number;
  isErasing: boolean;
  /** On an object mask, drawing around things instead of painting. */
  isSelecting: boolean;
}

interface MaskPanelProps {
  masks: Mask[];
  selected: Mask | undefined;
  /** Just selected, and lights up once in the list. */
  newId: string | null;
  brush: BrushSettings;
  /** Whether the area is tinted even when the mask already changes the photo. */
  isAreaShown: boolean;
  /** Looking for the object someone drew around. */
  isFinding: boolean;
  /** Getting ready for that, which is a download the first time. */
  isLoading: boolean;
  onAdd: (kind: MaskKind) => void;
  onSelect: (id: string | null) => void;
  onRemove: (id: string) => void;
  /** Changes that share a group become one undo step. */
  onChange: (mask: Mask, group?: string) => void;
  onBrushChange: (brush: BrushSettings) => void;
  onAreaShownChange: (isShown: boolean) => void;
  onStepEnd: () => void;
}

interface ShapeSliderProps {
  label: string;
  className?: string;
  value: number;
  /** Where a double click goes back to. */
  usual: number;
  min?: number;
  onChange: (value: number) => void;
}

const KINDS: Record<MaskKind, { label: string; icon: LucideIcon }> = {
  object: { label: 'Object', icon: Lasso },
  brush: { label: 'Brush', icon: Brush },
  linear: { label: 'Gradient', icon: Sunset },
  radial: { label: 'Circle', icon: Circle },
  color: { label: 'Color', icon: Pipette },
  brightness: { label: 'Brightness', icon: SunMedium },
};
const KIND_ORDER: MaskKind[] = ['object', 'brush', 'linear', 'radial', 'color', 'brightness'];

const ALT_KEY = /Mac/.test(navigator.userAgent) ? 'Option' : 'Alt';
const MAX_BRUSH_SIZE = 0.2;
const MIN_BRUSH_SIZE = 0.004;

const isMaskKey = (key: string): key is MaskKey => (MASK_KEYS as readonly string[]).includes(key);
type MaskSliderKey = MaskKey | MaskExtraKey;
const BLUR_SLIDER: SliderConfig<MaskSliderKey> = { key: 'blur', label: 'Blur', min: 0, max: 100, step: 1 };
const isExtraKey = (key: string): key is MaskExtraKey => (MASK_EXTRA_KEYS as readonly string[]).includes(key);
const hasKey = (slider: SliderConfig): slider is SliderConfig<MaskSliderKey & AdjustmentKey> => isMaskKey(slider.key) || isExtraKey(slider.key);
const SLIDERS: SliderConfig<MaskSliderKey>[] = [
  BLUR_SLIDER,
  ...SLIDER_GROUPS.flatMap(({ title, sliders }): SliderConfig<MaskSliderKey>[] => [
    ...sliders.filter(hasKey),
    ...(title === 'Color'
      ? [
          { key: 'newHue' as const, label: 'New color', min: 0, max: 360, step: 1, track: `linear-gradient(90deg, ${HUE_STOPS})` },
          { key: 'newColor' as const, label: 'Color strength', min: 0, max: 100, step: 1 },
        ]
      : []),
  ]),
];
/** Finding a thing by its color or brightness misses its folds or takes others along, which a new color makes plain. */
const OTHER_SLIDERS = SLIDERS.filter(({ key }) => key !== 'newHue' && key !== 'newColor');

// Small brushes need finer steps than large ones.
const toBrushSize = (position: number): number =>
  MIN_BRUSH_SIZE + (MAX_BRUSH_SIZE - MIN_BRUSH_SIZE) * (position / 100) ** 2;
const toBrushPosition = (size: number): number =>
  Math.round(Math.sqrt((size - MIN_BRUSH_SIZE) / (MAX_BRUSH_SIZE - MIN_BRUSH_SIZE)) * 100);

const getName = (masks: Mask[], mask: Mask, t: Translate): string => {
  const sameKind = masks.filter(({ kind }) => kind === mask.kind);
  return `${t(KINDS[mask.kind].label)} ${sameKind.indexOf(mask) + 1}`;
};

const toggleClass =
  'flex h-9 items-center justify-center gap-1 rounded-md px-1.5 text-sm font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 aria-pressed:bg-slate-200 aria-pressed:text-slate-950 disabled:opacity-40 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white dark:aria-pressed:bg-slate-700 dark:aria-pressed:text-white';

const ShapeSlider = ({ label, className, value, usual, min = 0, onChange }: ShapeSliderProps) => (
  <div className={className}>
    <AdjustmentSlider
      config={{ key: `mask-${label.toLowerCase()}`, label, min, max: 100, step: 1 }}
      value={value}
      usual={usual}
      onChange={onChange}
    />
  </div>
);

const MaskPanel = ({
  masks,
  selected,
  newId,
  brush,
  isAreaShown,
  isFinding,
  isLoading,
  onAdd,
  onSelect,
  onRemove,
  onChange,
  onBrushChange,
  onAreaShownChange,
  onStepEnd,
}: MaskPanelProps) => {
  const { t } = usePageText('editor');
  const [isPhoneAreaOpen, setIsPhoneAreaOpen] = useState(true);
  const [phoneKey, setPhoneKey] = useState<MaskSliderKey>('exposure');
  const sliders = selected && isPainted(selected) ? SLIDERS : OTHER_SLIDERS;
  const stepHandlers = useStepHandlers(onStepEnd);
  const isFull = masks.length >= MAX_MASKS;
  const listRef = useRef<HTMLDivElement>(null);
  useGlide(listRef, masks.map(({ id }) => id).join());

  const add = (kind: MaskKind) => {
    setIsPhoneAreaOpen(kind !== 'linear' && kind !== 'radial');
    onAdd(kind);
  };

  const changeSlider = (key: MaskSliderKey, value: number) => {
    if (!selected) {
      return;
    }
    if (key === 'newHue') {
      onChange({ ...selected, newHue: value, newColor: selected.newColor || FIRST_NEW_COLOR }, 'mask-newHue');
    } else if (isExtraKey(key)) {
      onChange({ ...selected, [key]: value }, `mask-${key}`);
    } else {
      onChange({ ...selected, adjustments: { ...selected.adjustments, [key]: value } }, `mask-${key}`);
    }
  };

  const addButtons = (
    <div className="flex gap-2 overflow-x-auto max-lg:-mx-4 max-lg:px-4 [scrollbar-width:none] lg:grid lg:grid-cols-3">
      {KIND_ORDER.map((kind) => {
        const { label, icon: Icon } = KINDS[kind];
        return (
          <button
            key={kind}
            type="button"
            disabled={isFull}
            onClick={() => add(kind)}
            className="flex h-14 w-[4.4rem] shrink-0 grow flex-col items-center justify-center gap-1 rounded-md bg-slate-100 lg:w-auto text-xs font-medium text-slate-800 hover:bg-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 disabled:opacity-40 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Icon className="h-[18px] w-[18px]" strokeWidth={1.75} />
            {t(label)}
          </button>
        );
      })}
    </div>
  );

  const isObject = selected?.kind === 'object';
  const isSelecting = isObject && brush.isSelecting;
  const objectHint = isLoading
    ? 'Getting ready. The first time it downloads about 65 MB, so Wi-Fi is best.'
    : isFinding
      ? 'Looking for its edges...'
      : selected && isPainted(selected) && selected.strokes.length > 0
        ? 'Draw around more to add it.'
        : 'Draw around it, then let go. It closes by itself.';

  const brushTools = selected && isPainted(selected) && (
    <>
      {isObject && (
        <button
          type="button"
          aria-pressed={isSelecting}
          onClick={() => onBrushChange({ ...brush, isSelecting: true })}
          className={toggleClass}
        >
          <Lasso className="h-4 w-4" />
          {t('Select')}
        </button>
      )}
      <button
        type="button"
        aria-pressed={!isSelecting && !brush.isErasing}
        onClick={() => onBrushChange({ ...brush, isErasing: false, isSelecting: false })}
        className={toggleClass}
      >
        <Brush className="h-4 w-4" />
        {t('Paint')}
      </button>
      <button
        type="button"
        aria-pressed={!isSelecting && brush.isErasing}
        onClick={() => onBrushChange({ ...brush, isErasing: true, isSelecting: false })}
        className={toggleClass}
      >
        <Eraser className="h-4 w-4" />
        {t('Erase')}
      </button>
    </>
  );

  const areaTools = selected && (
    <>
      <button
        type="button"
        aria-pressed={selected.isInverted}
        title={t('Change everything outside the area instead')}
        onClick={() => onChange({ ...selected, isInverted: !selected.isInverted })}
        className={toggleClass}
      >
        <Contrast className="h-4 w-4" />
        <span className={cn(isObject && 'sr-only')}>{t('Invert')}</span>
      </button>
      <button
        type="button"
        aria-pressed={isAreaShown || !hasMaskEffect(selected)}
        // Always shown until a slider moves, or there would be nothing to see.
        disabled={!hasMaskEffect(selected)}
        title={t('Show the area in red')}
        onClick={() => onAreaShownChange(!isAreaShown)}
        className={toggleClass}
      >
        <Eye className="h-4 w-4" />
        <span className={cn(isObject && 'sr-only')}>{t('Show')}</span>
      </button>
    </>
  );

  const rangeSliders = selected?.kind === 'color' ? (
    <>
      <p className="flex items-center gap-2 px-2 pt-2 text-sm text-slate-600 dark:text-slate-400 lg:px-0 lg:pb-1">
        {selected.color && (
          <span
            aria-hidden
            className="h-4 w-4 shrink-0 rounded-full ring-1 ring-inset ring-black/20"
            style={{ background: `oklab(${selected.color.join(' ')})` }}
          />
        )}
        {t(selected.color ? 'Pick another spot to change the color.' : 'Pick a color in the photo.')}
      </p>
      {selected.color && (
        <ShapeSlider
          label="Range"
          value={selected.range}
          usual={DEFAULT_COLOR_RANGE}
          onChange={(range) => onChange({ ...selected, range }, 'mask-range')}
        />
      )}
    </>
  ) : selected?.kind === 'brightness' ? (
    <>
      <ShapeSlider
        label="Darkest"
        value={selected.darkest}
        usual={DEFAULT_BRIGHTNESS.darkest}
        onChange={(darkest) =>
          onChange({ ...selected, darkest, brightest: Math.max(darkest, selected.brightest) }, 'mask-darkest')
        }
      />
      <ShapeSlider
        label="Brightest"
        value={selected.brightest}
        usual={DEFAULT_BRIGHTNESS.brightest}
        onChange={(brightest) =>
          onChange({ ...selected, brightest, darkest: Math.min(brightest, selected.darkest) }, 'mask-brightest')
        }
      />
    </>
  ) : null;

  const shapeSliders = (
    <>
      {rangeSliders}
      {isSelecting && (
        <div aria-live="polite" className="px-2 pt-2 text-sm text-slate-600 dark:text-slate-400 lg:px-0">
          <p className={cn(isFinding && 'animate-pulse motion-reduce:animate-none')}>{t(objectHint)}</p>
          <p className="mt-2 hidden lg:[@media(pointer:fine)]:block">
            {t('Hold {key} while drawing to take something away. Esc cancels.', { key: ALT_KEY })}
          </p>
        </div>
      )}
      {isSelecting && selected.strokes.length > 0 && (
        <ShapeSlider
          label="Softness"
          value={selected.edge ?? 0}
          usual={0}
          onChange={(edge) => onChange({ ...selected, edge }, 'mask-softness')}
        />
      )}
      {selected && isPainted(selected) && !isSelecting && (
        <>
          <ShapeSlider
            label="Size"
            value={toBrushPosition(brush.size)}
            usual={toBrushPosition(DEFAULT_BRUSH_SIZE)}
            onChange={(position) => onBrushChange({ ...brush, size: toBrushSize(position) })}
          />
          <ShapeSlider
            label="Softness"
            value={brush.softness}
            usual={DEFAULT_SOFTNESS}
            onChange={(softness) => onBrushChange({ ...brush, softness })}
          />
        </>
      )}
      {/* Three rows don't fit on phones, where the fade matters least. */}
      {selected && 'softness' in selected && (selected.kind !== 'color' || selected.color) && (
        <ShapeSlider
          label="Softness"
          className={cn(selected.kind !== 'radial' && 'max-lg:hidden')}
          value={selected.softness}
          usual={selected.kind === 'brightness' ? DEFAULT_BRIGHTNESS.softness : DEFAULT_SOFTNESS}
          onChange={(softness) => onChange({ ...selected, softness }, 'mask-softness')}
        />
      )}
    </>
  );

  const renderPhone = () => {
    if (!selected) {
      return (
        <div className="flex flex-col gap-3 px-4">
          {addButtons}
          {masks.length > 0 ? (
            <ul aria-label={t('Masks')} className="flex gap-2 overflow-x-auto [scrollbar-width:none]">
              {masks.map((mask) => (
                <li key={mask.id} className="shrink-0">
                  <button
                    type="button"
                    onClick={() => onSelect(mask.id)}
                    className={cn(
                      'flex h-10 items-center rounded-md border border-slate-400 px-3 text-sm font-medium text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500 dark:border-slate-600 dark:text-slate-300',
                      mask.id === newId && 'mask-new',
                    )}
                  >
                    {getName(masks, mask, t)}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-600 dark:text-slate-400">{t('Edit only one part of the photo.')}</p>
          )}
        </div>
      );
    }
    return (
      <>
        <div className="flex h-11 items-center justify-between pl-1 pr-3">
          <button
            type="button"
            aria-label={t('All masks')}
            onClick={() => onSelect(null)}
            className="flex h-11 items-center text-sm font-semibold text-slate-950 dark:text-white"
          >
            <ChevronLeft className="h-5 w-5" />
            {getName(masks, selected, t)}
          </button>
          {isPhoneAreaOpen && isSelecting && selected.strokes.length > 0 ? (
            // Taller than it looks, so a thumb hits it. Darker than Download, which is the one that stands out.
            <button
              type="button"
              aria-label={t('Edit this part')}
              onClick={() => setIsPhoneAreaOpen(false)}
              className="group flex h-11 translate-y-px items-center rounded-md focus-visible:outline-none"
            >
              <span className="flex h-8 items-center gap-0.5 rounded-md bg-sky-100 pl-3.5 pr-2 text-sm font-semibold text-sky-800 group-focus-visible:ring-2 group-focus-visible:ring-sky-500 group-active:bg-sky-200 dark:bg-sky-900 dark:text-sky-200 dark:group-active:bg-sky-800">
                {t('Edit')}
                <ChevronRight className="h-[18px] w-[18px]" />
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setIsPhoneAreaOpen(!isPhoneAreaOpen)}
              className="h-11 px-2 text-sm font-semibold text-sky-700 dark:text-sky-300"
            >
              {t(isPhoneAreaOpen ? 'Sliders' : 'Area')}
            </button>
          )}
        </div>
        {isPhoneAreaOpen ? (
          <div className="px-3">
            <div className="flex h-10 items-center [&_button]:shrink-0 [&_button]:px-2 max-[359px]:[&_button]:px-1">
              <div className="flex min-w-0 flex-1 items-center overflow-x-auto [scrollbar-width:none]">
                {brushTools}
                {areaTools}
              </div>
              <button
                type="button"
                aria-label={t('Delete {name}', { name: getName(masks, selected, t) })}
                onClick={() => onRemove(selected.id)}
                className={toggleClass}
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
            {shapeSliders}
            {selected.kind === 'linear' && (
              <p className="px-2 pt-2 text-sm text-slate-600 dark:text-slate-400">{t('Drag the dots on the photo.')}</p>
            )}
          </div>
        ) : (
          <SettingPicker
            sliders={sliders}
            selected={sliders.find(({ key }) => key === phoneKey) ?? sliders[0]}
            adjustments={{ ...selected.adjustments, ...pick(selected, MASK_EXTRA_KEYS) }}
            onSelect={setPhoneKey}
            onChange={changeSlider}
          />
        )}
      </>
    );
  };

  return (
    <div {...stepHandlers}>
      <div className="lg:hidden">{renderPhone()}</div>
      <div ref={listRef} className="relative hidden lg:block">
        {addButtons}
        {masks.length === 0 && (
          <p className="mt-4 text-sm text-slate-600 dark:text-slate-400">
            {t(
              'Edit only one part of the photo. Draw around an object, paint with the brush, use a gradient for skies or a circle for faces, or pick a color or a brightness.',
            )}
          </p>
        )}
        {masks.length > 0 && (
          <ul aria-label={t('Masks')} className="mt-4 space-y-1.5">
            {masks.map((mask) => {
              const { icon: Icon } = KINDS[mask.kind];
              const isSelected = mask.id === selected?.id;
              const name = getName(masks, mask, t);
              return (
                <li
                  key={mask.id}
                  data-glide={mask.id}
                  className={cn('flex items-center rounded-md border border-slate-300 dark:border-slate-700', isSelected && 'bg-slate-100 dark:bg-slate-800')}
                >
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => onSelect(isSelected ? null : mask.id)}
                    className={cn(
                      'flex h-9 min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500',
                      isSelected
                        ? 'font-medium text-slate-950 dark:text-white'
                        : 'text-slate-600 hover:text-slate-950 dark:text-slate-300 dark:hover:text-white',
                    )}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    {name}
                  </button>
                  <button
                    type="button"
                    aria-label={t('Delete {name}', { name })}
                    title={t('Delete')}
                    onClick={() => onRemove(mask.id)}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-slate-500 hover:text-slate-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:text-slate-400 dark:hover:text-white"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {selected && (
          <>
            <div className="-mx-1 mt-3 flex flex-wrap items-center">
              {brushTools}
              {areaTools}
            </div>
            {shapeSliders}
            <hr className="my-3 border-slate-200 dark:border-slate-800" />
            {sliders.map((config) => (
              <AdjustmentSlider
                key={config.key}
                config={config}
                value={isMaskKey(config.key) ? selected.adjustments[config.key] : (selected[config.key] ?? 0)}
                onChange={(value) => changeSlider(config.key, value)}
              />
            ))}
          </>
        )}
      </div>
    </div>
  );
};

export default MaskPanel;
