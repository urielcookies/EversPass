import { ArrowLeft, ArrowRight, ZoomIn, ZoomOut, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { hasFade, type FadeName, type FadeSide, type SlowMove } from '@/lib/videoEditor/fades';
import type { Clip } from '@/lib/videoEditor/types';
import { cn } from '@/lib/utils';

const FADE_NAMES: Record<FadeName, string> = { opacity: 'Picture', volume: 'Sound' };
const SIDES: { side: FadeSide; name: string }[] = [
  { side: 'in', name: 'Fade in' },
  { side: 'out', name: 'Fade out' },
];
const SLOW_MOVES: { move: SlowMove; name: string; icon: LucideIcon }[] = [
  { move: 'closer', name: 'Slowly closer', icon: ZoomIn },
  { move: 'away', name: 'Slowly away', icon: ZoomOut },
  { move: 'left', name: 'To the left', icon: ArrowLeft },
  { move: 'right', name: 'To the right', icon: ArrowRight },
];

interface FadeButtonsProps {
  name: FadeName;
  clip: Clip;
  /** Picture and sound have their own, so both need a name. */
  hasTitle: boolean;
  onToggle: (side: FadeSide) => void;
}

/** Puts two points at an end of the clip, or takes them away. */
export const FadeButtons = ({ name, clip, hasTitle, onToggle }: FadeButtonsProps) => {
  const { t } = usePageText();
  return (
    <div role="group" aria-label={t(FADE_NAMES[name])} className="space-y-1.5">
      {hasTitle && <p className="text-xs font-semibold text-slate-600 dark:text-slate-400">{t(FADE_NAMES[name])}</p>}
      <div className="grid grid-cols-2 gap-1.5">
        {SIDES.map(({ side, name: label }) => {
          const isOn = hasFade(clip, name, side);
          return (
            <Button
              key={side}
              variant="secondary-cta"
              className={cn('h-10', isOn && 'border-slate-900 bg-slate-900 text-white hover:bg-slate-900 dark:border-slate-100 dark:bg-slate-100 dark:text-slate-950 dark:hover:bg-slate-100')}
              aria-pressed={isOn}
              onClick={() => onToggle(side)}
            >
              {t(label)}
            </Button>
          );
        })}
      </div>
    </div>
  );
};

/** Slow moves that are ready to use. Each one is two points for the size or the place. */
export const SlowMoves = ({ onChoose }: { onChoose: (move: SlowMove) => void }) => {
  const { t } = usePageText();
  return (
    <>
      <div className="grid grid-cols-2 gap-1.5">
        {SLOW_MOVES.map(({ move, name, icon: Icon }) => (
          <Button key={move} variant="secondary-cta" className="h-10 min-w-0 gap-1.5 px-2 text-[13px]" onClick={() => onChoose(move)}>
            <Icon />
            <span className="truncate">{t(name)}</span>
          </Button>
        ))}
      </div>
      <p className="text-xs text-slate-600 dark:text-slate-400">{t('This sets two keyframes for the size or the place under Position. Change them there, or drag them on the timeline.')}</p>
    </>
  );
};
