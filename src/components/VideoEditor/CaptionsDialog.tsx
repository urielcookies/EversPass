import { useEffect, useRef, useState } from 'react';
import { Captions } from 'lucide-react';
import EditorDialog from '@/components/Editor/EditorDialog';
import ReportLink from '@/components/Report/ReportLink';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { noteError, noteStep } from '@/lib/report/lastSteps';
import { LANGUAGES, listenTo, type Language, type ListenProgress, type SpokenPart } from '@/lib/videoEditor/listen';
import type { CaptionWord } from '@/lib/videoEditor/types';
import { Chips } from './controls';

interface CaptionsDialogProps {
  /** What nobody has listened to yet. */
  parts: SpokenPart[];
  onDone: (heard: Record<string, CaptionWord[]>) => void;
  onClose: () => void;
}

type Problem = 'silent' | 'failed';

const PROBLEMS: Record<Problem, string> = {
  silent: "Nobody seems to talk in these clips. If someone does, try the other language, or clips where they're closer.",
  failed: "The captions couldn't be made. Check your internet and try again.",
};

/** Asks for the language, and then listens on this device. */
const CaptionsDialog = ({ parts, onDone, onClose }: CaptionsDialogProps) => {
  const { t, lang } = usePageText();
  const [language, setLanguage] = useState<Language>(lang === 'es' ? 'spanish' : 'english');
  const [progress, setProgress] = useState<ListenProgress | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const stopRef = useRef<AbortController | null>(null);
  useEffect(() => () => stopRef.current?.abort(), []);

  const start = async () => {
    const stop = new AbortController();
    stopRef.current = stop;
    setProblem(null);
    setProgress({ is: 'loading', done: 0 });
    noteStep('started captions');
    try {
      const heard = await listenTo({ parts, language, signal: stop.signal, onProgress: setProgress });
      if (Object.values(heard).some((words) => words.length > 0)) {
        noteStep('finished captions');
        onDone(heard);
        return;
      }
      setProblem('silent');
    } catch (error) {
      if (!stop.signal.aborted) {
        noteError(error);
        noteStep('something failed');
        setProblem('failed');
      }
    }
    setProgress(null);
  };

  if (progress) {
    const percent = Math.floor(progress.done * 100);
    const isLoading = progress.is === 'loading';
    return (
      <EditorDialog
        title={isLoading ? t('Getting ready to listen') : t('Listening to your clips')}
        description={isLoading ? t('This happens only the first time. After that it stays on this device.') : t('It writes down what people say. Keep this page open.')}
        onClose={onClose}
        canClose={false}
      >
        <p className="display text-6xl tabular-nums" role="status">
          {percent}%
        </p>
        <div role="progressbar" aria-label={t('Captions')} aria-valuenow={percent} className="h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
          <div className="h-full origin-left bg-sky-600 transition-transform duration-300 dark:bg-sky-300" style={{ transform: `scaleX(${progress.done})` }} />
        </div>
        <Button
          variant="ghost"
          className="h-11 w-full"
          onClick={() => {
            stopRef.current?.abort();
            setProgress(null);
          }}
        >
          {t('Stop')}
        </Button>
      </EditorDialog>
    );
  }

  return (
    <EditorDialog title={t('Captions')} description={t('EversPass listens to your clips and writes what people say on the video.')} onClose={onClose}>
      {problem && (
        <p role="alert" className="rounded-md bg-amber-100 px-3 py-2.5 text-sm text-amber-900">
          {t(PROBLEMS[problem])} {problem === 'failed' && <ReportLink area="video" className="underline" />}
        </p>
      )}
      <div>
        <p className="mb-2 text-sm font-semibold">{t('What language do they speak?')}</p>
        <Chips<Language> label={t('What language do they speak?')} items={LANGUAGES.map(({ id, name }) => ({ value: id, name }))} value={language} onChange={setLanguage} />
      </div>
      <Button variant="primary-cta" className="h-12 w-full text-base" onClick={() => void start()}>
        <Captions />
        {t('Make captions')}
      </Button>
      <p className="text-sm text-slate-600 dark:text-slate-400">{t('Your voices stay on this device. The first time it downloads about 140 MB, so Wi-Fi is best.')}</p>
    </EditorDialog>
  );
};

export default CaptionsDialog;
