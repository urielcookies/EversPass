import { Button } from '@/components/ui/button';
import { useAwake } from '@/hooks/useAwake';
import { usePageText } from '@/i18n/usePageText';
import { describeTime } from './describeTime';
import type { CopyProgress } from './useSoftCopies';

interface ClipsLoadingProps {
  progress: CopyProgress;
  onStop: () => void;
  onContinue: () => void;
}

/** Shows how far the copies are, above the video, so people can already edit what is ready. */
const ClipsLoading = ({ progress: { isWorking, done, total, share, secondsLeft }, onStop, onContinue }: ClipsLoadingProps) => {
  const { t } = usePageText();
  useAwake(isWorking);
  const percent = Math.floor(share * 100);
  const count = total - done;
  return (
    <section aria-label={t('Getting your clips ready')} className="shrink-0 border-t border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950">
      <div className="flex items-center gap-3 px-3 py-2 lg:px-4 [[data-sideways]_&]:gap-1 [[data-sideways]_&]:py-1">
        <div className="min-w-0 flex-1 text-sm [[data-sideways]_&]:text-[11px] [[data-sideways]_&]:leading-snug">
          <p className="font-semibold tabular-nums">
            {isWorking
              ? `${t('Getting your clips ready')} ${percent}%`
              : count === 1
                ? t("1 clip isn't ready yet")
                : t("{count} clips aren't ready yet", { count })}
          </p>
          <p className="tabular-nums text-slate-600 dark:text-slate-400">
            {isWorking
              ? [
                  total > 1 && t('{done} of {total} clips', { done, total }),
                  secondsLeft === null ? t('Getting started') : t('{time} left', { time: describeTime(t, secondsLeft) }),
                ]
                  .filter(Boolean)
                  .join(' · ')
              : t('They show up black until then.')}
          </p>
          {isWorking && <p className="text-slate-600 dark:text-slate-400">{t("You can start editing now. Clips that aren't ready show up black, and you can export when all are done.")}</p>}
        </div>
        <Button variant="ghost" className="h-10 shrink-0 px-3" onClick={isWorking ? onStop : onContinue}>
          {isWorking ? t('Stop') : t('Go on')}
        </Button>
      </div>
      <div role="progressbar" aria-label={t('Getting your clips ready')} aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} className="h-0.5 bg-slate-200 dark:bg-slate-800">
        <div className="h-full origin-left bg-sky-600 motion-safe:transition-transform motion-safe:duration-500" style={{ transform: `scaleX(${share})` }} />
      </div>
    </section>
  );
};

export default ClipsLoading;
