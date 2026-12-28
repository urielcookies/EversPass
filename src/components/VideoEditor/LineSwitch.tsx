import { AlignCenterVertical, MoveHorizontal } from 'lucide-react';
import { SlidingMarker } from '@/components/Editor/MotionParts';
import { usePageText } from '@/i18n/usePageText';
import { cn } from '@/lib/utils';

const CHOICES = [
  { isFixed: false, name: 'Line moves', hint: 'The red line moves over the timeline', icon: MoveHorizontal },
  { isFixed: true, name: 'Timeline moves', hint: 'The red line stays in the middle and the timeline moves', icon: AlignCenterVertical },
];

interface LineSwitchProps {
  isFixed: boolean;
  onChange: (isFixed: boolean) => void;
}

/** What moves while a video plays: the red line, or everything under it. */
const LineSwitch = ({ isFixed, onChange }: LineSwitchProps) => {
  const { t } = usePageText();
  return (
    <div role="group" aria-label={t('What moves')} className="relative ml-3 flex shrink-0 rounded-md bg-slate-100 p-[3px] dark:bg-slate-800">
      <SlidingMarker className="inset-y-[3px] w-[var(--marker-width)] translate-x-[var(--marker-x)] rounded bg-white shadow-sm dark:bg-slate-100" />
      {CHOICES.map(({ isFixed: value, name, hint, icon: Icon }) => (
        <button
          key={name}
          type="button"
          aria-pressed={value === isFixed}
          aria-label={t(name)}
          title={t(hint)}
          onClick={() => onChange(value)}
          className={cn(
            'relative flex h-[30px] items-center gap-1.5 rounded px-2.5 text-[13px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500',
            value === isFixed ? 'text-slate-950' : 'text-slate-600 hover:text-slate-950 dark:text-slate-400 dark:hover:text-white',
          )}
        >
          <Icon className="h-4 w-4 shrink-0" aria-hidden />
          <span className="whitespace-nowrap max-xl:hidden">{t(name)}</span>
        </button>
      ))}
    </div>
  );
};

export default LineSwitch;
