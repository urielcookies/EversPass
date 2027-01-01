import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { usePageText } from '@/i18n/usePageText';
import type { Grade, Wheel } from '@/lib/videoEditor/types';
import ColorWheel from './ColorWheel';
import { TypedNumber } from './controls';
import CurveEditor from './CurveEditor';
import Dial, { useDone } from './Dial';

const toSigned = (value: number): string => `${value > 0 ? '+' : ''}${Math.round(value * 100)}`;
const toLight = (value: number): string => `${value > 0 ? '+' : ''}${value.toFixed(2)}`;
/** What most people change comes first, because the rest is below the edge on a phone. */
const VALUES = [
  { name: 'exposure', label: 'Exposure', reach: 5, step: 0.05, format: toLight },
  { name: 'contrast', label: 'Contrast', reach: 1, step: 0.01, format: toSigned },
  { name: 'warmth', label: 'Warmth', reach: 1, step: 0.01, format: toSigned },
  { name: 'saturation', label: 'Saturation', reach: 1, step: 0.01, format: toSigned },
  { name: 'highlights', label: 'Highlights', reach: 1, step: 0.01, format: toSigned },
  { name: 'shadows', label: 'Shadows', reach: 1, step: 0.01, format: toSigned },
  { name: 'tint', label: 'Tint', reach: 1, step: 0.01, format: toSigned },
] as const;

interface DialRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  usual: number;
  format: (value: number) => string;
  onChange: (value: number) => void;
  onDone: () => void;
}

/** A value in one line: its name, the dial and the number, which can be typed. */
export const DialRow = ({ label, value, min, max, step, usual, format, onChange, onDone }: DialRowProps) => {
  const finish = useDone(onDone);
  return (
    <div className="grid grid-cols-[5.1rem_minmax(0,1fr)_3.5rem] items-center gap-1 text-[13px] font-semibold">
      <span className="truncate">{label}</span>
      <Dial label={label} text={format(value)} value={value} min={min} max={max} step={step} usual={usual} onChange={onChange} onDone={onDone} className="h-9 [@media(pointer:coarse)]:h-11" />
      <TypedNumber label={label} value={value} min={min} max={max} format={format} onChange={onChange} onDone={finish} onTooMuch={() => undefined} />
    </div>
  );
};

interface GradeProps {
  grade: Grade;
  onChange: (change: Partial<Grade>, group: string) => void;
  onDone: () => void;
}

export const GradeDials = ({ grade, onChange, onDone }: GradeProps) => {
  const { t } = usePageText();
  return VALUES.map(({ name, label, reach, step, format }) => (
    <DialRow key={name} label={t(label)} value={grade[name] ?? 0} min={-reach} max={reach} step={step} usual={0} format={format} onChange={(value) => onChange({ [name]: value }, name)} onDone={onDone} />
  ));
};

const WHEELS = [
  { name: 'dark', label: 'Shadows' },
  { name: 'middle', label: 'Midtones' },
  { name: 'bright', label: 'Highlights' },
] as const;

export const GradeWheels = ({ grade, onChange, onDone }: GradeProps) => {
  const { t } = usePageText();
  return (
    <div className="grid grid-cols-3 gap-2 pt-1">
      {WHEELS.map(({ name, label }) => (
        <ColorWheel key={name} label={t(label)} value={grade[name]} onChange={(value: Wheel | undefined) => onChange({ [name]: value }, name)} onDone={onDone} />
      ))}
    </div>
  );
};

export const GradeCurves = ({ grade, onChange, onDone }: GradeProps) => <CurveEditor curves={grade.curves} onChange={(curves) => onChange({ curves }, 'curves')} onDone={onDone} />;

export const GradeWideCurves = ({ grade, onChange, onDone }: GradeProps) => <CurveEditor isWide curves={grade.curves} onChange={(curves) => onChange({ curves }, 'curves')} onDone={onDone} />;

/** Opens more of the same, under the values. */
export const MoreButton = ({ label, icon: Icon, onClick, isDisabled }: { label: string; icon: LucideIcon; onClick: () => void; isDisabled?: boolean }) => {
  const { t } = usePageText();
  return (
    <button
      type="button"
      disabled={isDisabled}
      onClick={onClick}
      className="flex h-9 items-center gap-1.5 rounded-md bg-slate-100 px-2.5 text-[13px] font-semibold transition-colors hover:bg-slate-200 disabled:pointer-events-none disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500 dark:bg-slate-800 dark:hover:bg-slate-700 [@media(pointer:coarse)]:h-11"
    >
      <Icon className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden />
      {t(label)}
    </button>
  );
};

export const MoreRow = ({ children }: { children: ReactNode }) => <div className="flex flex-wrap gap-1.5 pt-1.5">{children}</div>;
