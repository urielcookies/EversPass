import { upperFirst } from 'lodash-es';
import { usePageText, type Translate } from '@/i18n/usePageText';
import {
  getMixerKeys,
  MIXER_CHANNELS,
  MIXER_COLORS,
  percentSlider,
  type AdjustmentKey,
  type Adjustments,
  type MixerColor,
  type SliderConfig,
} from '@/lib/editor/types';
import { cn } from '@/lib/utils';
import AdjustmentSlider from './AdjustmentSlider';

const SWATCHES: Record<MixerColor, string> = {
  red: '#c9503f',
  orange: '#d98a3a',
  yellow: '#d9bf4a',
  green: '#5f9a5c',
  aqua: '#4fa3a0',
  blue: '#4b83c0',
  purple: '#8168b8',
  magenta: '#bf5f95',
};

const VIVID: Record<MixerColor, string> = {
  red: '#e02c12',
  orange: '#f27f00',
  yellow: '#efc400',
  green: '#1fa31a',
  aqua: '#00aca7',
  blue: '#0b6fd6',
  purple: '#6b35cf',
  magenta: '#d4268b',
};

/** Each slider shows where that color can go. */
export const getMixerSliders = (color: MixerColor): SliderConfig[] => {
  const index = MIXER_COLORS.indexOf(color);
  const count = MIXER_COLORS.length;
  const swatch = SWATCHES[color];
  const before = SWATCHES[MIXER_COLORS[(index + count - 1) % count]];
  const after = SWATCHES[MIXER_COLORS[(index + 1) % count]];
  const tracks = [
    `linear-gradient(90deg, ${before}, ${swatch}, ${after})`,
    `linear-gradient(90deg, #7d8279, ${swatch}, ${VIVID[color]})`,
    `linear-gradient(90deg, #1c201b, ${swatch}, #eceee6)`,
  ];
  return getMixerKeys(color).map((key, channel) => percentSlider(key, MIXER_CHANNELS[channel], tracks[channel]));
};

export const isColorMixed = (adjustments: Adjustments, color: MixerColor): boolean =>
  getMixerKeys(color).some((key) => adjustments[key] !== 0);

interface MixerSwatchesProps {
  adjustments: Adjustments;
  color: MixerColor;
  onColorChange: (color: MixerColor) => void;
}

/** For example "Red hue", for screen readers. */
export const getMixerName = (color: MixerColor, { label }: SliderConfig, t: Translate): string =>
  t('{color} {setting}', { color: t(upperFirst(color)), setting: t(label).toLowerCase() });

export const MixerSwatches = ({ adjustments, color, onColorChange }: MixerSwatchesProps) => {
  const { t } = usePageText('editor');
  return (
  <div role="group" aria-label={t('Color to change')} className="flex justify-between">
    {MIXER_COLORS.map((item) => {
      const isMixed = isColorMixed(adjustments, item);
      return (
        <button
          key={item}
          type="button"
          aria-pressed={item === color}
          aria-label={isMixed ? t('{name}, changed', { name: t(upperFirst(item)) }) : t(upperFirst(item))}
          title={t(upperFirst(item))}
          onClick={() => onColorChange(item)}
          className="group relative flex h-11 w-9 items-center justify-center focus:outline-none lg:h-10 lg:w-8"
        >
          <span
            className={cn(
              'h-6 w-6 rounded-full group-focus-visible:ring-2 group-focus-visible:ring-sky-500 group-focus-visible:ring-offset-2 dark:group-focus-visible:ring-offset-slate-950',
              item === color &&
                'ring-2 ring-slate-900 ring-offset-2 ring-offset-white dark:ring-slate-50 dark:ring-offset-slate-950',
            )}
            style={{ background: SWATCHES[item] }}
          />
          {isMixed && <span className="absolute bottom-0 h-1 w-1 rounded-full bg-amber-500 dark:bg-amber-300" />}
        </button>
      );
    })}
  </div>
  );
};

interface ColorMixerProps extends MixerSwatchesProps {
  onChange: (key: AdjustmentKey, value: number) => void;
}

const ColorMixer = ({ onChange, ...swatches }: ColorMixerProps) => {
  const { t } = usePageText('editor');
  const { adjustments, color } = swatches;
  return (
    <section aria-label={t('Color mixer')}>
      <h3 className="flex items-baseline justify-between text-sm font-semibold text-slate-900 dark:text-slate-50">
        {t('Color mixer')}
        <span className="font-normal text-slate-600 dark:text-slate-400">{t(upperFirst(color))}</span>
      </h3>
      <div className="-mx-1.5 my-2">
        <MixerSwatches {...swatches} />
      </div>
      {getMixerSliders(color).map((config) => (
        <AdjustmentSlider
          key={config.key}
          config={config}
          name={getMixerName(color, config, t)}
          value={adjustments[config.key]}
          onChange={(value) => onChange(config.key, value)}
        />
      ))}
    </section>
  );
};

export default ColorMixer;
