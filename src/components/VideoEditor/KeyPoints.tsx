import { Check, Diamond, Spline, Trash2 } from 'lucide-react';
import { usePageText } from '@/i18n/usePageText';
import { addKey, dropKey, getEase, getKey, readValue, setEase, toInside } from '@/lib/videoEditor/keyPoints';
import { holdAt, removeMoment } from '@/lib/videoEditor/moves';
import { KEY_EASES, type Clip, type KeyEase, type KeyName } from '@/lib/videoEditor/types';
import { cn } from '@/lib/utils';
import ClipMenu from './ClipMenu';

const EASE_NAMES: Record<KeyEase, string> = { even: 'Always equally fast', start: 'Slow start', end: 'Slow end', hold: 'Stay until the next point' };

interface KeyButtonProps {
  /** The value it belongs to. */
  label: string;
  name: KeyName;
  clip: Clip;
  time: number;
  getTime: () => number;
  onChange: (getChange: (now: Clip) => Partial<Clip>) => void;
}

/** Remembers what a value is at the red line, or forgets it again. */
export const KeyButton = ({ label, name, clip, time, getTime, onChange }: KeyButtonProps) => {
  const { t } = usePageText();
  const hasPoints = Boolean(clip.keys?.[name]?.length);
  const isOnPoint = hasPoints && getKey(clip, name, toInside(clip, time)) !== undefined;
  const text = `${label}: ${t(isOnPoint ? 'Remove this point' : 'Add a point')}`;
  const toggle = () =>
    onChange((now) => {
      const at = toInside(now, getTime());
      return getKey(now, name, at) ? dropKey(now, name, at) : { keys: addKey(now, name, at, readValue(holdAt(now, at), name)) };
    });
  return (
    <button
      type="button"
      aria-label={text}
      aria-pressed={isOnPoint}
      title={text}
      onClick={toggle}
      className={cn(
        'flex h-7 w-7 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500 dark:text-slate-400 dark:hover:bg-slate-800',
        hasPoints && 'text-amber-600 dark:text-amber-300',
      )}
    >
      <Diamond className={cn('h-3.5 w-3.5', isOnPoint && 'fill-current')} aria-hidden />
    </button>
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
        [{ label: 'Remove this point', icon: Trash2, isRed: true, onSelect: () => onChange(removeMoment(clip, spot.at)) }],
      ]}
      onClose={onClose}
    />
  );
};
