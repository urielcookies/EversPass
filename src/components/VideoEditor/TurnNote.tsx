import { useRef } from 'react';
import { MoveHorizontal, Smartphone, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { useSoftly } from '@/lib/motion';
import type { Way } from '@/lib/videoEditor/turnScreen';

interface TurnNoteProps {
  way: Way;
  /** Someone holds this device, so it can be turned. */
  canTurn: boolean;
  /** Shows a button for it instead of asking. */
  onTurn?: () => void;
  onClose: () => void;
}

/** Asks for the other way to hold the phone, where the browser can't turn the screen by itself. */
const TurnNote = ({ way, canTurn, onTurn, onClose }: TurnNoteProps) => {
  const { t } = usePageText();
  const ref = useRef<HTMLDivElement>(null);
  useSoftly(ref, { from: { opacity: 0, transform: 'translateY(14px) scale(0.96)' } });
  const Icon = canTurn ? Smartphone : MoveHorizontal;
  const words = !canTurn ? 'Make this window wider for Pro' : way === 'landscape' ? 'Turn sideways for Pro' : 'Turn upright for Simple';
  return (
    <div className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center p-4">
      <div ref={ref} role="status" className="pointer-events-auto flex max-w-sm items-center gap-3 rounded-lg bg-slate-950 py-3 pl-4 pr-1.5 text-white shadow-xl ring-1 ring-white/15">
        <Icon className={canTurn ? (way === 'landscape' ? 'turns-sideways h-9 w-9 shrink-0' : 'turns-upright h-9 w-9 shrink-0') : 'h-9 w-9 shrink-0'} strokeWidth={1.5} aria-hidden />
        {onTurn ? (
          <button type="button" onClick={onTurn} className="min-h-11 rounded bg-white px-4 text-base font-semibold text-slate-950">
            {t('Back to Pro')}
          </button>
        ) : (
          <p className="text-base font-semibold leading-snug">{t(words)}</p>
        )}
        <Button variant="icon-ghost" size="icon" className="h-11 w-11 shrink-0 text-white" onClick={onClose} aria-label={t('Close')}>
          <X className="!size-5" />
        </Button>
      </div>
    </div>
  );
};

export default TurnNote;
