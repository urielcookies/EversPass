import { useState } from 'react';
import { AudioLines, Drum, Hand, LoaderCircle } from 'lucide-react';
import EditorDialog from '@/components/Editor/EditorDialog';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { PACES, type Pace } from '@/lib/videoEditor/beatCuts';
import type { Beats } from '@/lib/videoEditor/types';
import { cn } from '@/lib/utils';

interface BeatDialogProps {
  /** The first song on the timeline. Its beats are missing while the editor still listens to it. */
  song: { name: string; beats?: Beats } | null;
  hasClips: boolean;
  onAddSong: () => void;
  onMatch: (pace: Pace) => void;
  onTap: () => void;
  onClose: () => void;
}

const PACE_NAMES: Record<Pace, { name: string; hint: string }> = {
  keep: { name: 'Keep my lengths', hint: 'Each cut moves to the closest beat' },
  slow: { name: 'Slow', hint: '8 beats a clip' },
  medium: { name: 'Medium', hint: '4 beats a clip' },
  fast: { name: 'Fast', hint: '2 beats a clip' },
};

const BeatDialog = ({ song, hasClips, onAddSong, onMatch, onTap, onClose }: BeatDialogProps) => {
  const { t } = usePageText();
  const [pace, setPace] = useState<Pace>('keep');

  if (!song || !hasClips) {
    return (
      <EditorDialog
        title={t('Cut to the beat')}
        description={song ? t('Add some clips first, and then they can follow the song.') : t('Add a song first. Then your cuts can follow its beat.')}
        onClose={onClose}
      >
        {song ? (
          <Button variant="primary-cta" className="h-11 w-full" onClick={onClose}>
            {t('Got it')}
          </Button>
        ) : (
          <Button variant="primary-cta" className="h-11 w-full" onClick={onAddSong}>
            <AudioLines />
            {t('Add audio')}
          </Button>
        )}
      </EditorDialog>
    );
  }

  const { beats } = song;
  return (
    <EditorDialog title={t('Cut to the beat')} description={song.name.replace(/\.[^.]+$/, '')} onClose={onClose}>
      {!beats && (
        <p role="status" className="flex items-center gap-2 text-sm">
          <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden />
          {t('Listening to your song')}
        </p>
      )}
      {beats && !beats.isClear && (
        <p className="rounded-md bg-amber-100 px-3 py-2.5 text-sm text-amber-900">
          {t("The beat isn't clear in this one, so it can't be matched by itself. Tapping works better here.")}
        </p>
      )}
      {beats?.isClear && (
        <>
          <div role="group" aria-label={t('How often to cut')} className="grid grid-cols-3 gap-1.5">
            {PACES.map((item) => (
              <button
                key={item}
                type="button"
                aria-pressed={item === pace}
                onClick={() => setPace(item)}
                className={cn(
                  'rounded-md border px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500',
                  item === 'keep' && 'col-span-3',
                  item === pace
                    ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-950'
                    : 'border-slate-200 bg-slate-50 hover:border-slate-400 dark:border-slate-700 dark:bg-slate-950 dark:hover:border-slate-500',
                )}
              >
                <span className="block text-sm font-semibold">{t(PACE_NAMES[item].name)}</span>
                <span className="block text-xs opacity-75">{t(PACE_NAMES[item].hint)}</span>
              </button>
            ))}
          </div>
          <Button variant="primary-cta" className="h-12 w-full text-base" onClick={() => onMatch(pace)}>
            <Drum />
            {t('Match the beat')}
          </Button>
          <p className="!mt-2 text-center text-sm tabular-nums text-slate-600 dark:text-slate-400">{t('{count} beats a minute', { count: beats.perMinute })}</p>
        </>
      )}
      <Button variant={beats && !beats.isClear ? 'primary-cta' : 'ghost'} className="h-11 w-full" onClick={onTap}>
        <Hand />
        {t('Tap your own cuts')}
      </Button>
    </EditorDialog>
  );
};

export default BeatDialog;
