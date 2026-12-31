import { usePageText } from '@/i18n/usePageText';
import { NumberField, Slider } from './controls';

interface TimeSliderProps {
  label: string;
  /** In seconds, like every number here. */
  value: number;
  min: number;
  /** How far the slider goes, so it's still easy to aim. */
  reach: number;
  /** The longest that fits. */
  longest: number;
  /** Says why it can't be longer, with {count} for the seconds. */
  why: string;
  step: number;
  usual: number;
  onChange: (seconds: number) => void;
  onDone: () => void;
}

const toTime = (value: number): string => `${value.toFixed(1)}s`;

/** A time that can be dragged, or typed when it should be exact or longer than the slider goes. */
export const TimeSlider = ({ label, value, min, reach, longest, why, step, usual, onChange, onDone }: TimeSliderProps) => {
  const { t } = usePageText();
  const most = Math.max(min, longest);
  const shown = Math.min(value, most);
  return (
    <div role="group" aria-label={t(label)} className="space-y-1">
      <Slider label={t(label)} value={shown} min={min} max={Math.max(min + step, Math.min(reach, most))} step={step} usual={Math.min(usual, most)} format={toTime} onChange={onChange} onDone={onDone} />
      <NumberField
        label={t('Or type it')}
        value={shown}
        min={min}
        max={most}
        unit={t('seconds')}
        why={t(why, { count: Math.floor(most * 100) / 100 })}
        onChange={(seconds) => {
          onChange(seconds);
          onDone();
        }}
      />
    </div>
  );
};
