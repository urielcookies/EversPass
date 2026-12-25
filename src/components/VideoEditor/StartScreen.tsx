import { Lock } from 'lucide-react';
import { usePageText } from '@/i18n/usePageText';
import { cn } from '@/lib/utils';

const TRACKS = [
  { name: 'text', className: 'h-5', clips: ['ml-[18%] w-[30%] bg-amber-300 dark:bg-amber-600'] },
  {
    name: 'video',
    className: 'h-12',
    clips: ['w-[26%] bg-sky-700', 'w-[34%] bg-[#e3b04b]', 'w-[17%] bg-[#b5533c]', 'flex-1 bg-sky-500'],
  },
  { name: 'music', className: 'h-7', clips: ['flex-1 bg-sky-200 dark:bg-sky-800'] },
];

/** Shown while there is nothing to edit yet. */
const StartScreen = () => {
  const { t } = usePageText();
  return (
    <section className="mx-auto flex min-h-[60dvh] max-w-lg flex-col items-center justify-center py-10 text-center">
      <div aria-hidden className="relative w-full max-w-xs space-y-1.5">
        {TRACKS.map(({ name, className, clips }) => (
          <div key={name} className={cn('flex gap-1', className)}>
            {clips.map((clip) => (
              <span key={clip} className={cn('rounded', clip)} />
            ))}
          </div>
        ))}
        <span className="absolute -inset-y-3 left-[38%] !mt-0 w-0.5 rounded-full bg-red-500" />
      </div>
      <h1 className="display mt-12 text-4xl text-slate-950 dark:text-white sm:text-5xl">{t('Turn your clips into a video')}</h1>
      <p className="mt-5 leading-relaxed text-slate-600 dark:text-slate-400">
        {t("We're still building this. Soon you'll cut clips, add music and export in up to 4K, right in your browser.")}
      </p>
      <p className="mt-5 flex items-center gap-2 text-sm font-medium text-slate-800 dark:text-slate-200">
        <Lock className="h-4 w-4 shrink-0 text-sky-700 dark:text-sky-300" aria-hidden />
        {t('Your clips will stay on this device.')}
      </p>
    </section>
  );
};

export default StartScreen;
