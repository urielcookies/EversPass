import { Check, Diamond, Spline, Trash2 } from 'lucide-react';
import { usePageText } from '@/i18n/usePageText';
import { dropKeys, getEase, setEase } from '@/lib/videoEditor/keyPoints';
import { getKeyState, removeMoment, toggleKey } from '@/lib/videoEditor/moves';
import { KEY_EASES, type Clip, type KeyEase, type KeyName } from '@/lib/videoEditor/types';
import { cn } from '@/lib/utils';
import ClipMenu from './ClipMenu';

const EASE_NAMES: Record<KeyEase, string> = { even: 'Always equally fast', start: 'Slow start', end: 'Slow end', hold: 'Stay until the next keyframe' };

interface KeyButtonProps {
  /** The value it belongs to. */
  label: string;
  name: KeyName;
  clip: Clip;
  time: number;
  getTime: () => number;
  onChange: (getChange: (now: Clip) => Partial<Clip>) => void;
}

/** Remembers what a value is at the red line, or forgets it again. Below the name of a value with keyframes, all of them can go at once. */
export const KeyButton = ({ label, name, clip, time, getTime, onChange }: KeyButtonProps) => {
  const { t } = usePageText();
  const { hasPoints, isOnPoint } = getKeyState(clip, name, time);
  const text = `${label}: ${t(isOnPoint ? 'Remove this keyframe' : 'Add a keyframe')}`;
  const toggle = () => onChange((now) => toggleKey(now, name, getTime()));
  return (
    <>
      <button
        type="button"
        aria-label={text}
        aria-pressed={isOnPoint}
        title={text}
        onClick={toggle}
        className={cn(
          '-mr-1.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500 dark:text-slate-400 dark:hover:bg-slate-800',
          hasPoints && 'text-amber-600 dark:text-amber-300',
        )}
      >
        <Diamond className={cn('h-3.5 w-3.5', isOnPoint && 'fill-current')} aria-hidden />
      </button>
      {hasPoints && (
        <button
          type="button"
          aria-label={`${label}: ${t('Remove all keyframes')}`}
          onClick={() => onChange((now) => dropKeys(now, [name], getTime()))}
          className="order-last flex h-7 basis-full items-center gap-1.5 rounded text-left text-xs font-semibold text-slate-600 hover:text-slate-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:text-slate-400 dark:hover:text-white"
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden />
          {t('Remove all keyframes')}
        </button>
      )}
    </>
  );
};

export interface KeySpot {
  clipId: string;
  /** Where the point is, from the start of its clip. */
  at: number;
  /** On the screen. */
  x: number;
  y: number;
}

interface KeyMenuProps {
  clip: Clip;
  spot: KeySpot;
  onChange: (change: Partial<Clip>) => void;
  onClose: () => void;
}

/** How the values go on from a point on the timeline. */
export const KeyMenu = ({ clip, spot, onChange, onClose }: KeyMenuProps) => {
  const current = getEase(clip, spot.at);
  const choice = (label: string, ease: KeyEase | undefined) => ({ label, icon: current === ease ? Check : Spline, onSelect: () => onChange(setEase(clip, spot.at, ease)) });
  return (
    <ClipMenu
      x={spot.x}
      y={spot.y}
      groups={[
        [choice('Soft', undefined), ...KEY_EASES.map((ease) => choice(EASE_NAMES[ease], ease))],
        [{ label: 'Remove this keyframe', icon: Trash2, isRed: true, onSelect: () => onChange(removeMoment(clip, spot.at)) }],
      ]}
      onClose={onClose}
    />
  );
};
