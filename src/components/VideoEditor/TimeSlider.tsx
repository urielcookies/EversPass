import { usePageText } from '@/i18n/usePageText';
import { Slider } from './controls';

interface TimeSliderProps {
  label: string;
  /** In seconds, like every number here. */
  value: number;
  min: number;
  /** The longest that fits. */
  longest: number;
  /** Says why it can't be longer, with {count} for the seconds. */
  why: string;
  step: number;
  usual: number;
  onChange: (seconds: number) => void;
  onDone: () => void;
}

const toTime = (value: number): string => `${Number(value.toFixed(2))}s`;

/** A time that can be dragged, or typed when it should be exact. */
export const TimeSlider = ({ label, value, min, longest, why, step, usual, onChange, onDone }: TimeSliderProps) => {
  const { t } = usePageText();
  const most = Math.max(min, longest);
  const shown = Math.min(value, most);
  return (
    <div role="group" aria-label={t(label)}>
      <Slider label={t(label)} value={shown} min={min} max={Math.max(min + step, most)} step={step} usual={Math.min(usual, most)} format={toTime} why={t(why, { count: Math.floor(most * 100) / 100 })} onChange={onChange} onDone={onDone} />
    </div>
  );
};
