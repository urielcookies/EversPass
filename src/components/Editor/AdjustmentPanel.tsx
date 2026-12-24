import { useRef, useState, type KeyboardEvent } from 'react';
import { isEqual, upperFirst } from 'lodash-es';
import { isStraight } from '@/lib/editor/curve';
import {
  DEFAULT_CURVES,
  MIXER_COLORS,
  SLIDER_GROUPS,
  type AdjustmentKey,
  type Adjustments,
  type AdjustmentTool,
  type CurveChannel,
  type Curves,
  type MixerColor,
  type SliderConfig,
} from '@/lib/editor/types';
import { cn } from '@/lib/utils';
import AdjustmentSlider, { AdjustmentValue, formatValue } from './AdjustmentSlider';
import ColorMixer, { getMixerSliders, isColorMixed, MixerSwatches } from './ColorMixer';
import CurveEditor, { CurveChannels } from './CurveEditor';

interface AdjustmentPanelProps {
  tool: AdjustmentTool;
  adjustments: Adjustments;
  curveChannel: CurveChannel;
  onCurveChannelChange: (channel: CurveChannel) => void;
  /** Phones draw the curve on top of the photo, outside this panel. */
  isPhoneCurveOpen: boolean;
  onPhoneCurveOpenChange: (isOpen: boolean) => void;
  onChange: (key: AdjustmentKey, value: number) => void;
  onCurvesChange: (curves: Curves) => void;
  onStepEnd: () => void;
}

interface SettingPickerProps {
  sliders: SliderConfig[];
  selected: SliderConfig;
  adjustments: Partial<Record<AdjustmentKey, number>>;
  /** Opens a tool that is more than one slider. */
  extra?: { label: string; isChanged: boolean; onOpen: () => void };
  getName?: (slider: SliderConfig) => string;
  onSelect: (key: AdjustmentKey) => void;
  onChange: (key: AdjustmentKey, value: number) => void;
}

const DOUBLE_CLICK_MS = 500;

const valueClass = (isChanged: boolean): string =>
  isChanged ? 'text-amber-700 dark:text-amber-300' : 'text-slate-500 dark:text-slate-400';

const DoneButton = ({ onClick }: { onClick: () => void }) => (
  <button type="button" onClick={onClick} className="h-10 px-2 text-sm font-semibold text-slate-950 dark:text-white">
    Done
  </button>
);

/** One setting at a time for phones: pick it by name, then move one large slider. */
export const SettingPicker = ({
  sliders,
  selected,
  adjustments,
  extra,
  getName = ({ label }) => label,
  onSelect,
  onChange,
}: SettingPickerProps) => (
  <>
    <div className="flex gap-1 overflow-x-auto px-2 [scrollbar-width:none]">
      {extra && (
        <button
          type="button"
          onClick={extra.onOpen}
          className="flex h-14 shrink-0 flex-col items-center justify-center px-2.5 text-sm font-medium text-slate-600 dark:text-slate-300"
        >
          {extra.label}
          <span className={cn('text-xs font-normal leading-5', valueClass(extra.isChanged))}>
            {extra.isChanged ? 'On' : 'Off'}
          </span>
        </button>
      )}
      {sliders.map((slider) => {
        const value = adjustments[slider.key] ?? 0;
        const isSelected = slider.key === selected.key;
        return (
          <div key={slider.key} className="flex h-14 shrink-0 flex-col items-center justify-center text-sm">
            <button
              type="button"
              aria-pressed={isSelected}
              onClick={(event) => {
                onSelect(slider.key);
                event.currentTarget.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
              }}
              className={cn(
                'relative px-2.5 pb-0.5 pt-1.5 font-medium',
                isSelected ? 'text-slate-950 dark:text-white' : 'text-slate-600 dark:text-slate-300',
              )}
            >
              {slider.label}
              {isSelected && <span className="absolute inset-x-2.5 bottom-0 h-0.5 bg-sky-600 dark:bg-sky-300" />}
            </button>
            {isSelected ? (
              // 16px text stops iPhones from zooming the page in when this is tapped.
              <AdjustmentValue
                config={slider}
                name={getName(slider)}
                value={value}
                onChange={(next) => onChange(slider.key, next)}
                className={cn('h-5 w-16 text-center text-base leading-5', valueClass(value !== 0))}
              />
            ) : (
              <span className={cn('text-xs leading-5 tabular-nums', valueClass(value !== 0))}>
                {formatValue(value, slider)}
              </span>
            )}
          </div>
        );
      })}
    </div>
    <div className="px-5 pb-2">
      <AdjustmentSlider
        key={selected.key}
        config={selected}
        name={getName(selected)}
        value={adjustments[selected.key] ?? 0}
        onChange={(value) => onChange(selected.key, value)}
        isBare
      />
    </div>
  </>
);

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
  adjustments,
  curveChannel,
  onCurveChannelChange,
  isPhoneCurveOpen,
  onPhoneCurveOpenChange,
  onChange,
  onCurvesChange,
  onStepEnd,
}: AdjustmentPanelProps) => {
  const stepHandlers = useStepHandlers(onStepEnd);
  const [mixerColor, setMixerColor] = useState<MixerColor>('red');
  const [isPhoneMixerOpen, setIsPhoneMixerOpen] = useState(false);
  const [selectedMixerIndex, setSelectedMixerIndex] = useState(1);
  const [selectedKeys, setSelectedKeys] = useState<Record<string, AdjustmentKey>>({});

  const { curves } = adjustments;
  const isLight = tool === 'Light';
  const isColor = tool === 'Color';
  const sliders = SLIDER_GROUPS.find(({ title }) => title === tool)?.sliders ?? [];
  const mixerSliders = getMixerSliders(mixerColor);
  const getMixerName = ({ label }: SliderConfig) => `${upperFirst(mixerColor)} ${label.toLowerCase()}`;
  const hasCurveEdits = !isEqual(curves, DEFAULT_CURVES);

  const curveHint = (
    <p className="mt-2 flex min-h-6 items-center justify-between gap-3 px-1.5 text-xs text-slate-600 dark:text-slate-400 lg:px-0">
      {hasCurveEdits ? (
        <span>
          Double <span className="[@media(hover:none)]:hidden">click</span>
          <span className="hidden [@media(hover:none)]:inline">tap</span> a point to remove it.
        </span>
      ) : (
        'Press the line and drag to change the tones.'
      )}
      {hasCurveEdits && (
        <button
          type="button"
          onClick={() => onCurvesChange(DEFAULT_CURVES)}
          className="shrink-0 py-1 font-medium text-slate-900 hover:underline dark:text-slate-100"
        >
          Reset curve
        </button>
      )}
    </p>
  );

  const getPhoneExtra = (): SettingPickerProps['extra'] => {
    if (isLight) {
      return { label: 'Curve', isChanged: !isStraight(curves), onOpen: () => onPhoneCurveOpenChange(true) };
    }
    if (isColor) {
      return {
        label: 'Mixer',
        isChanged: MIXER_COLORS.some((color) => isColorMixed(adjustments, color)),
        onOpen: () => setIsPhoneMixerOpen(true),
      };
    }
    return undefined;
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
              getName={getMixerName}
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
    return (
      <SettingPicker
        key={tool}
        sliders={sliders}
        selected={sliders.find(({ key }) => key === selectedKeys[tool]) ?? sliders[0]}
        adjustments={adjustments}
        extra={getPhoneExtra()}
        onSelect={(key) => setSelectedKeys((current) => ({ ...current, [tool]: key }))}
        onChange={onChange}
      />
    );
  };

  return (
    <div {...stepHandlers}>
      <div className="lg:hidden">{renderPhone()}</div>
      <div className="hidden lg:block">
        {sliders.map((config) => (
          <AdjustmentSlider
            key={config.key}
            config={config}
            value={adjustments[config.key]}
            onChange={(value) => onChange(config.key, value)}
          />
        ))}
        {(isLight || isColor) && <hr className="my-4 border-slate-200 dark:border-slate-800" />}
        {isLight && (
          <section aria-label="Curve">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">Curve</h3>
              <CurveChannels curves={curves} channel={curveChannel} onChannelChange={onCurveChannelChange} />
            </div>
            <CurveEditor curves={curves} channel={curveChannel} onChange={onCurvesChange} onStepEnd={onStepEnd} />
            {curveHint}
          </section>
        )}
        {isColor && (
          <ColorMixer
            adjustments={adjustments}
            color={mixerColor}
            onColorChange={setMixerColor}
            onChange={onChange}
          />
        )}
        {tool === 'Detail' && (
          <p className="mt-3 text-xs text-slate-600 dark:text-slate-400">Zoom to 100% to see these clearly.</p>
        )}
      </div>
    </div>
  );
};

export default AdjustmentPanel;
