import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { isEqual } from 'lodash-es';
import { ChevronRight, Pipette, WandSparkles, type LucideIcon } from 'lucide-react';
import { usePageText } from '@/i18n/usePageText';
import { isStraight } from '@/lib/editor/curve';
import type { LensFix } from '@/lib/editor/lens';
import {
  DEFAULT_CURVES,
  DETAIL_KEYS,
  isWithoutEffect,
  MIXER_COLORS,
  SLIDER_GROUPS,
  TOOL_KEYS,
  type AdjustmentKey,
  type Adjustments,
  type AdjustmentTool,
  type CameraSettings,
  type CurveChannel,
  type Curves,
  type GradeKey,
  type GradeZone,
  type MixerColor,
  type SliderConfig,
} from '@/lib/editor/types';
import { cn } from '@/lib/utils';
import AdjustmentSlider, { AdjustmentValue, formatValue } from './AdjustmentSlider';
import ColorGrade, { getGradeName, getGradeSliders, GradeZones, isGraded } from './ColorGrade';
import ColorMixer, { getMixerName, getMixerSliders, isColorMixed, MixerSwatches } from './ColorMixer';
import CurveEditor, { CurveChannels } from './CurveEditor';
import { useGlidingSliders, type AiMove } from './useAiMoves';

export interface CameraOptions {
  settings: CameraSettings;
  /** Only RAW photos with a picture from the camera inside have colors to match. */
  canMatchColors: boolean;
  isRaw: boolean;
  lensFix: LensFix | null;
  onChange: (settings: CameraSettings) => void;
}

interface AdjustmentPanelProps {
  tool: AdjustmentTool;
  adjustments: Adjustments;
  camera: CameraOptions;
  curveChannel: CurveChannel;
  onCurveChannelChange: (channel: CurveChannel) => void;
  /** Phones draw the curve on top of the photo, outside this panel. */
  isPhoneCurveOpen: boolean;
  onPhoneCurveOpenChange: (isOpen: boolean) => void;
  onChange: (key: AdjustmentKey, value: number) => void;
  onGradeChange: (values: Partial<Record<GradeKey, number>>) => void;
  onCurvesChange: (curves: Curves) => void;
  onStepEnd: () => void;
  /** Sets the light and color for this photo by looking at it. */
  onAuto: () => void;
  isAutoDisabled: boolean;
  /** Waiting for something gray to be picked on the photo. */
  isPickingGray: boolean;
  onPickingGrayChange: (isPicking: boolean) => void;
  /** What the AI just changed here. */
  move: AiMove | null;
}

const isDetailKey = (key: AdjustmentKey): boolean => (DETAIL_KEYS as readonly AdjustmentKey[]).includes(key);

interface PickerExtra {
  label: string;
  isChanged: boolean;
  onOpen: () => void;
  /** Shown instead of On and Off, for something that only runs once. */
  icon?: LucideIcon;
  /** Drawn as a real button, for the one that does the most. */
  isMain?: boolean;
  isDisabled?: boolean;
}

interface SettingPickerProps<Key extends string> {
  sliders: SliderConfig<Key>[];
  selected: SliderConfig<Key>;
  adjustments: Partial<Record<Key, number>>;
  /** Tools that aren't a slider, shown first. */
  extras?: PickerExtra[];
  getName?: (slider: SliderConfig<Key>) => string;
  onSelect: (key: Key) => void;
  onChange: (key: Key, value: number) => void;
}

/** Closer to the end than this, in pixels, there's nothing more to show. */
const END_REACH = 8;
const DOUBLE_CLICK_MS = 500;
const FIRST_TINT = 30;

const valueClass = (isChanged: boolean): string =>
  isChanged ? 'text-amber-700 dark:text-amber-300' : 'text-slate-500 dark:text-slate-400';

const DoneButton = ({ onClick }: { onClick: () => void }) => {
  const { t } = usePageText('editor');
  return (
  <button type="button" onClick={onClick} className="h-10 px-2 text-sm font-semibold text-slate-950 dark:text-white">
    {t('Done')}
  </button>
  );
};

const SwitchRow = ({ label, isOn, onChange }: { label: string; isOn: boolean; onChange: (isOn: boolean) => void }) => (
  <label className="flex h-10 cursor-pointer items-center justify-between text-sm font-medium text-slate-900 dark:text-slate-100">
    {label}
    <button
      type="button"
      role="switch"
      aria-checked={isOn}
      aria-label={label}
      onClick={() => onChange(!isOn)}
      className={cn(
        'relative h-6 w-10 rounded-full transition-colors',
        isOn ? 'bg-sky-600 dark:bg-sky-500' : 'bg-slate-400 dark:bg-slate-600',
      )}
    >
      <span
        className={cn(
          'absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white transition-transform motion-reduce:transition-none',
          isOn && 'translate-x-4',
        )}
      />
    </button>
  </label>
);

const describeLensFix = ({ bend, light }: LensFix): string => {
  if (bend && light) {
    return 'Straightens lines and brightens corners';
  }
  return bend ? 'Straightens lines' : 'Brightens corners';
};

const LensSettings = ({ camera: { settings, isRaw, lensFix, onChange } }: { camera: CameraOptions }) => {
  const { t } = usePageText('editor');
  return lensFix ? (
    <>
      <SwitchRow
        label={t('Fix lens')}
        isOn={settings.hasLensFix}
        onChange={(hasLensFix) => onChange({ ...settings, hasLensFix })}
      />
      <p className="text-xs text-slate-600 dark:text-slate-400">
        {isRaw
          ? t('{change} for {lens}.', { change: t(describeLensFix(lensFix)), lens: t(lensFix.name) })
          : t('Most cameras already fix their JPEGs, so only use this if lines look bent.')}
        {lensFix.isFromLensfun && (
          <>
            {` ${t('Data')}: `}
            <a href="https://lensfun.github.io" target="_blank" rel="noreferrer" className="underline">
              Lensfun
            </a>
            {', '}
            <a
              href="https://creativecommons.org/licenses/by-sa/3.0/"
              target="_blank"
              rel="noreferrer"
              className="underline"
            >
              CC BY-SA 3.0
            </a>
          </>
        )}
      </p>
    </>
  ) : (
    <p className="py-2 text-xs text-slate-600 dark:text-slate-400">
      {t("There's no data to fix this photo's lens with.")}
    </p>
  );
};

/** Tells whether a row that scrolls sideways has more than what is on the screen. */
const useHasMore = () => {
  const rowRef = useRef<HTMLDivElement>(null);
  const [hasMore, setHasMore] = useState(false);
  const measure = useCallback(() => {
    const row = rowRef.current;
    if (row) {
      setHasMore(row.scrollWidth - row.clientWidth - row.scrollLeft > END_REACH);
    }
  }, []);
  useEffect(() => {
    const row = rowRef.current;
    if (!row) {
      return undefined;
    }
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    [...row.children].forEach((child) => observer.observe(child));
    return () => observer.disconnect();
  }, [measure]);
  return { rowRef, hasMore, measure };
};

/** One setting at a time for phones: pick it by name, then move one large slider. */
export const SettingPicker = <Key extends string = AdjustmentKey>({
  sliders,
  selected,
  adjustments,
  extras = [],
  getName,
  onSelect,
  onChange,
}: SettingPickerProps<Key>) => {
  const { t } = usePageText('editor');
  const { rowRef, hasMore, measure } = useHasMore();
  return (
  <>
    <div className="relative">
      <div ref={rowRef} onScroll={measure} className="flex gap-1 overflow-x-auto px-2 [scrollbar-width:none]">
        {extras.map((extra) => extra.isMain ? (
          <button
            key={extra.label}
            type="button"
            onClick={extra.onOpen}
            disabled={extra.isDisabled}
            className="my-2 ml-2 mr-1.5 flex h-10 shrink-0 items-center gap-1.5 rounded-md bg-slate-900 px-3.5 text-sm font-semibold text-white disabled:opacity-40 dark:bg-slate-100 dark:text-slate-900"
          >
            {extra.icon && <extra.icon className="h-4 w-4" strokeWidth={2} aria-hidden />}
            {t(extra.label)}
          </button>
        ) : (
          <button
            key={extra.label}
            type="button"
            onClick={extra.onOpen}
            disabled={extra.isDisabled}
            className="flex h-14 shrink-0 flex-col items-center justify-center px-2.5 text-sm font-medium text-slate-600 disabled:opacity-40 dark:text-slate-300"
          >
            {t(extra.label)}
            {extra.icon ? (
              <extra.icon className="my-0.5 h-4 w-4 text-sky-700 dark:text-sky-300" strokeWidth={1.75} aria-hidden />
            ) : (
              <span className={cn('text-xs font-normal leading-5', valueClass(extra.isChanged))}>
                {t(extra.isChanged ? 'On' : 'Off')}
              </span>
            )}
          </button>
        ))}
        {sliders.map((slider) => {
          const value = adjustments[slider.key] ?? 0;
          const isSelected = slider.key === selected.key;
          const isDisabled = isWithoutEffect(slider.key, adjustments);
          return (
            <div key={slider.key} className="flex h-14 shrink-0 flex-col items-center justify-center text-sm">
              <button
                type="button"
                aria-pressed={isSelected}
                disabled={isDisabled}
                onClick={(event) => {
                  onSelect(slider.key);
                  event.currentTarget.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
                }}
                className={cn(
                  'relative px-2.5 pb-0.5 pt-1.5 font-medium disabled:opacity-40',
                  isSelected ? 'text-slate-950 dark:text-white' : 'text-slate-600 dark:text-slate-300',
                )}
              >
                {t(slider.label)}
                {isSelected && <span className="absolute inset-x-2.5 bottom-0 h-0.5 bg-sky-600 dark:bg-sky-300" />}
              </button>
              {isSelected ? (
                // 16px text stops iPhones from zooming the page in when this is tapped.
                <AdjustmentValue
                  config={slider}
                  name={getName?.(slider)}
                  value={value}
                  isDisabled={isDisabled}
                  onChange={(next) => onChange(slider.key, next)}
                  className={cn('h-5 w-16 text-center text-base leading-5', valueClass(value !== 0))}
                />
              ) : (
                <span className={cn('text-xs leading-5 tabular-nums', valueClass(value !== 0), isDisabled && 'opacity-40')}>
                  {formatValue(value, slider)}
                </span>
              )}
            </div>
          );
        })}
      </div>
      {hasMore && (
        <div className="pointer-events-none absolute inset-y-0 right-0 flex w-16 items-center justify-end bg-gradient-to-l from-white from-45% to-transparent dark:from-slate-950">
          <button
            type="button"
            aria-label={t('Show more tools')}
            title={t('Show more tools')}
            onClick={() => rowRef.current?.scrollBy({ left: rowRef.current.clientWidth * 0.7, behavior: 'smooth' })}
            className="pointer-events-auto flex h-14 w-9 items-center justify-center text-slate-700 dark:text-slate-200"
          >
            <ChevronRight className="h-5 w-5" aria-hidden />
          </button>
        </div>
      )}
    </div>
    <div className="px-5 pb-2">
      <AdjustmentSlider
        key={selected.key}
        config={selected}
        name={getName?.(selected)}
        value={adjustments[selected.key] ?? 0}
        isDisabled={isWithoutEffect(selected.key, adjustments)}
        onChange={(value) => onChange(selected.key, value)}
        isBare
      />
    </div>
  </>
  );
};

/** Starts a new undo step whenever a slider is grabbed or a key is pressed. */
export const useStepHandlers = (onStepEnd: () => void) => {
  const lastPressRef = useRef(0);

  // The second press of a double-click stays in the same undo step as the first.
  const handlePress = () => {
    const now = performance.now();
    if (now - lastPressRef.current > DOUBLE_CLICK_MS) {
      onStepEnd();
    }
    lastPressRef.current = now;
  };

  return {
    onPointerDownCapture: handlePress,
    onKeyDownCapture: (event: KeyboardEvent) => {
      if (!event.repeat) {
        onStepEnd();
      }
    },
  };
};

const AdjustmentPanel = ({
  tool,
  adjustments: target,
  camera,
  curveChannel,
  onCurveChannelChange,
  isPhoneCurveOpen,
  onPhoneCurveOpenChange,
  onChange,
  onGradeChange,
  onCurvesChange,
  onStepEnd,
  onAuto,
  isAutoDisabled,
  isPickingGray,
  onPickingGrayChange,
  move,
}: AdjustmentPanelProps) => {
  const { t } = usePageText('editor');
  const adjustments = useGlidingSliders(target, move);
  const phoneRef = useRef<HTMLDivElement>(null);
  const stepHandlers = useStepHandlers(onStepEnd);
  const [mixerColor, setMixerColor] = useState<MixerColor>('red');
  const [isPhoneMixerOpen, setIsPhoneMixerOpen] = useState(false);
  const [gradeZone, setGradeZone] = useState<GradeZone>('shadows');
  const [isPhoneGradeOpen, setIsPhoneGradeOpen] = useState(false);
  const [isGradeHueSelected, setIsGradeHueSelected] = useState(true);
  const [isPhoneLensOpen, setIsPhoneLensOpen] = useState(false);
  const [selectedMixerIndex, setSelectedMixerIndex] = useState(1);
  const [selectedKeys, setSelectedKeys] = useState<Record<string, AdjustmentKey>>({});

  // Phones only show one slider at a time
  useEffect(() => {
    const key = move?.key;
    if (key && TOOL_KEYS[tool].includes(key)) {
      setSelectedKeys((current) => ({ ...current, [tool]: key }));
    }
  }, [move, tool]);
  useEffect(() => {
    if (move) {
      phoneRef.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
    }
  }, [move, selectedKeys]);

  const { curves } = adjustments;
  const isLight = tool === 'Light';
  const isColor = tool === 'Color';
  const sliders = SLIDER_GROUPS.find(({ title }) => title === tool)?.sliders ?? [];
  const mixerSliders = getMixerSliders(mixerColor);
  const gradeSliders = getGradeSliders(adjustments, gradeZone);
  const hasCurveEdits = !isEqual(curves, DEFAULT_CURVES);

  const curveHint = (
    <p className="mt-2 flex min-h-6 items-center justify-between gap-3 px-1.5 text-xs text-slate-600 dark:text-slate-400 lg:px-0">
      {hasCurveEdits ? (
        <span>
          <span className="[@media(hover:none)]:hidden">{t('Double click a point to remove it.')}</span>
          <span className="hidden [@media(hover:none)]:inline">{t('Double tap a point to remove it.')}</span>
        </span>
      ) : (
        t('Press the line and drag to change the tones.')
      )}
      {hasCurveEdits && (
        <button
          type="button"
          onClick={() => onCurvesChange(DEFAULT_CURVES)}
          className="shrink-0 py-1 font-medium text-slate-900 hover:underline dark:text-slate-100"
        >
          {t('Reset curve')}
        </button>
      )}
    </p>
  );

  const setCameraColors = (hasCameraColors: boolean) => camera.onChange({ ...camera.settings, hasCameraColors });

  const getPhoneExtras = (): PickerExtra[] => {
    if (isLight) {
      return [
        { label: 'Auto', isChanged: false, onOpen: onAuto, icon: WandSparkles, isMain: true, isDisabled: isAutoDisabled },
        { label: 'Curve', isChanged: !isStraight(curves), onOpen: () => onPhoneCurveOpenChange(true) },
      ];
    }
    if (isColor) {
      const { hasCameraColors } = camera.settings;
      const mixer = {
        label: 'Mixer',
        isChanged: MIXER_COLORS.some((color) => isColorMixed(adjustments, color)),
        onOpen: () => setIsPhoneMixerOpen(true),
      };
      const shared: PickerExtra[] = [
        { label: 'Dropper', isChanged: false, onOpen: () => onPickingGrayChange(!isPickingGray), icon: Pipette },
        mixer,
        { label: 'Grading', isChanged: isGraded(adjustments), onOpen: () => setIsPhoneGradeOpen(true) },
      ];
      return camera.canMatchColors
        ? [...shared, { label: 'Camera', isChanged: hasCameraColors, onOpen: () => setCameraColors(!hasCameraColors) }]
        : shared;
    }
    const hasLensFix = camera.settings.hasLensFix && camera.lensFix !== null;
    return [{ label: 'Lens', isChanged: hasLensFix, onOpen: () => setIsPhoneLensOpen(true) }];
  };

  const renderPhone = () => {
    if (isLight && isPhoneCurveOpen) {
      return (
        <div className="px-3">
          <div className="flex items-center justify-between">
            <CurveChannels curves={curves} channel={curveChannel} onChannelChange={onCurveChannelChange} />
            <DoneButton onClick={() => onPhoneCurveOpenChange(false)} />
          </div>
          {curveHint}
        </div>
      );
    }
    if (isColor && isPhoneMixerOpen) {
      return (
        <>
          <div className="px-3 pt-2">
            <MixerSwatches adjustments={adjustments} color={mixerColor} onColorChange={setMixerColor} />
          </div>
          <div className="relative">
            <SettingPicker
              sliders={mixerSliders}
              selected={mixerSliders[selectedMixerIndex]}
              adjustments={adjustments}
              getName={(slider) => getMixerName(mixerColor, slider, t)}
              onSelect={(key) => setSelectedMixerIndex(mixerSliders.findIndex((slider) => slider.key === key))}
              onChange={onChange}
            />
            <div className="absolute right-3 top-2">
              <DoneButton onClick={() => setIsPhoneMixerOpen(false)} />
            </div>
          </div>
        </>
      );
    }
    if (isColor && isPhoneGradeOpen) {
      return (
        <>
          <div className="flex items-center justify-between overflow-x-auto pl-2 pr-1 [scrollbar-width:none]">
            <GradeZones adjustments={adjustments} zone={gradeZone} onZoneChange={setGradeZone} />
            <DoneButton onClick={() => setIsPhoneGradeOpen(false)} />
          </div>
          <SettingPicker
            sliders={gradeSliders}
            selected={gradeSliders[isGradeHueSelected ? 1 : 0]}
            adjustments={adjustments}
            getName={(slider) => getGradeName(gradeZone, slider, t)}
            onSelect={(key) => setIsGradeHueSelected(key === gradeSliders[1].key)}
            onChange={(key, value) => {
              const strengthKey = `${gradeZone}TintStrength` as const;
              // A color alone would show nothing, so the first one comes with some strength.
              if (key === gradeSliders[1].key && adjustments[strengthKey] === 0) {
                onGradeChange({ [key]: value, [strengthKey]: FIRST_TINT });
              } else {
                onGradeChange({ [key]: value });
              }
            }}
          />
        </>
      );
    }
    if (tool === 'Detail' && isPhoneLensOpen) {
      return (
        <div className="px-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">{t('Lens')}</h3>
            <DoneButton onClick={() => setIsPhoneLensOpen(false)} />
          </div>
          <LensSettings camera={camera} />
        </div>
      );
    }
    return (
      <SettingPicker
        key={tool}
        sliders={sliders}
        selected={sliders.find(({ key }) => key === selectedKeys[tool]) ?? sliders[0]}
        adjustments={adjustments}
        extras={getPhoneExtras()}
        onSelect={(key) => setSelectedKeys((current) => ({ ...current, [tool]: key }))}
        onChange={onChange}
      />
    );
  };

  const renderSliders = (list: SliderConfig[]) =>
    list.map((config) => (
      <AdjustmentSlider
        key={config.key}
        config={config}
        value={adjustments[config.key]}
        isDisabled={isWithoutEffect(config.key, adjustments)}
        onChange={(value) => onChange(config.key, value)}
      />
    ));

  return (
    <div {...stepHandlers}>
      <div ref={phoneRef} className="lg:hidden">{renderPhone()}</div>
      <div className="hidden lg:block">
        {isColor && camera.canMatchColors && (
          <SwitchRow label={t('Camera colors')} isOn={camera.settings.hasCameraColors} onChange={setCameraColors} />
        )}
        {isLight && (
          <button
            type="button"
            onClick={onAuto}
            disabled={isAutoDisabled}
            title={t('Sets the light and color by looking at this photo.')}
            className="mb-3 flex h-9 w-full items-center justify-center gap-2 rounded-md border border-slate-300 text-sm font-medium text-slate-900 transition-colors hover:border-slate-400 disabled:pointer-events-none disabled:opacity-40 dark:border-slate-700 dark:text-slate-100 dark:hover:border-slate-500"
          >
            <WandSparkles className="h-4 w-4 text-sky-700 dark:text-sky-300" strokeWidth={1.75} aria-hidden />
            {t('Auto')}
          </button>
        )}
        {isColor && (
          <button
            type="button"
            aria-pressed={isPickingGray}
            onClick={() => onPickingGrayChange(!isPickingGray)}
            title={t('Fixes the colors from something that should be gray or white.')}
            className="mb-3 flex h-9 w-full items-center justify-center gap-2 rounded-md border border-slate-300 text-sm font-medium text-slate-900 transition-colors hover:border-slate-400 aria-pressed:border-sky-600 aria-pressed:bg-slate-100 dark:border-slate-700 dark:text-slate-100 dark:hover:border-slate-500 dark:aria-pressed:border-sky-300 dark:aria-pressed:bg-slate-800"
          >
            <Pipette className="h-4 w-4 text-sky-700 dark:text-sky-300" strokeWidth={1.75} aria-hidden />
            {t('Pick something gray')}
          </button>
        )}
        {renderSliders(sliders.filter(({ key }) => !isDetailKey(key)))}
        {(isLight || isColor) && <hr className="my-4 border-slate-200 dark:border-slate-800" />}
        {isLight && (
          <section aria-label={t('Curve')}>
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">{t('Curve')}</h3>
              <CurveChannels curves={curves} channel={curveChannel} onChannelChange={onCurveChannelChange} />
            </div>
            <CurveEditor curves={curves} channel={curveChannel} onChange={onCurvesChange} onStepEnd={onStepEnd} />
            {curveHint}
          </section>
        )}
        {isColor && (
          <>
            <ColorMixer
              adjustments={adjustments}
              color={mixerColor}
              onColorChange={setMixerColor}
              onChange={onChange}
            />
            <hr className="my-4 border-slate-200 dark:border-slate-800" />
            <ColorGrade
              adjustments={adjustments}
              zone={gradeZone}
              onZoneChange={setGradeZone}
              onChange={onGradeChange}
              onSliderChange={onChange}
            />
          </>
        )}
        {tool === 'Detail' && (
          <>
            <hr className="my-4 border-slate-200 dark:border-slate-800" />
            {renderSliders(sliders.filter(({ key }) => isDetailKey(key)))}
            <p className="mt-3 text-xs text-slate-600 dark:text-slate-400">{t('Zoom to 100% to see these clearly.')}</p>
            <hr className="my-4 border-slate-200 dark:border-slate-800" />
            <section aria-label={t('Lens')}>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">{t('Lens')}</h3>
              <LensSettings camera={camera} />
            </section>
          </>
        )}
      </div>
    </div>
  );
};

export default AdjustmentPanel;
