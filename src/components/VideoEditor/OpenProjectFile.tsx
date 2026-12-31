import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { FolderOpen } from 'lucide-react';
import EditorDialog from '@/components/Editor/EditorDialog';
import ReportLink from '@/components/Report/ReportLink';
import { Button } from '@/components/ui/button';
import { useAwake } from '@/hooks/useAwake';
import { usePageText } from '@/i18n/usePageText';
import { noteError, noteStep } from '@/lib/report/lastSteps';
import { pickProjectFile } from '@/lib/videoEditor/linkedFiles';
import { holdFile } from '@/lib/videoEditor/pickedFiles';
import { keepProject, PROJECT_ENDING, ProjectFileError, readProjectFile, type ProjectFileProblem } from '@/lib/videoEditor/projectFile';
import { getFreeSpace, isStorageFull, protectStorage } from '@/lib/videoEditor/storage';
import type { VideoProject } from '@/lib/videoEditor/types';
import { formatBytes } from './formatBytes';

interface OpenProjectFileProps {
  onOpened: (project: VideoProject) => void;
}

/** iPhones and iPads don't know this ending, and would offer the camera without the first one. */
const ACCEPT = `application/octet-stream,${PROJECT_ENDING}`;

type Problem = ProjectFileProblem | 'unread';
type Step = { is: 'waiting' } | { is: 'opening'; done: number } | { is: 'failed'; problem: Problem } | { is: 'full'; needed: number; free: number | null };

const REASONS: Record<Problem, string> = {
  kind: "This isn't a project file from EversPass. Its name ends with .everspass.",
  newer: 'This file was made with a newer version of EversPass. Reload the page and open it again.',
  incomplete: "Part of this file is missing. It probably didn't finish downloading or copying, so get it from the other device again.",
  broken: "This file is damaged, so it can't be opened. Save it again on the other device.",
  unread: "This device didn't let the browser read the file. Try again, or move the file to another folder first.",
};

/** Opens a project that was saved as a file, as a new video of its own. */
const OpenProjectFile = ({ onOpened }: OpenProjectFileProps) => {
  const { t } = usePageText();
  const [step, setStep] = useState<Step>({ is: 'waiting' });
  const inputRef = useRef<HTMLInputElement>(null);
  const stopRef = useRef<AbortController | null>(null);
  const isOpening = step.is === 'opening';

  useAwake(isOpening);
  useEffect(() => {
    if (!isOpening) {
      return;
    }
    const handleBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isOpening]);
  useEffect(() => () => stopRef.current?.abort(), []);

  const open = async (chosen: File) => {
    const stop = new AbortController();
    stopRef.current = stop;
    setStep({ is: 'opening', done: 0 });
    const { file, letGo } = await holdFile(chosen);
    try {
      const notes = await readProjectFile(file);
      const free = await getFreeSpace();
      if (free !== null && free < file.size) {
        setStep({ is: 'full', needed: file.size, free });
        return;
      }
      void protectStorage();
      const project = await keepProject(notes, { signal: stop.signal, onProgress: (done) => setStep({ is: 'opening', done }) });
      noteStep('opened a project file');
      setStep({ is: 'waiting' });
      onOpened(project);
    } catch (error) {
      if (stop.signal.aborted) {
        setStep({ is: 'waiting' });
        return;
      }
      noteError(error);
      setStep(
        isStorageFull(error)
          ? { is: 'full', needed: file.size, free: await getFreeSpace() }
          : { is: 'failed', problem: error instanceof ProjectFileError ? error.problem : 'unread' },
      );
    } finally {
      letGo();
    }
  };

  const choose = async () => {
    const file = await pickProjectFile(PROJECT_ENDING, t('EversPass project'));
    if (file) {
      await open(file);
    } else if (file === undefined) {
      inputRef.current?.click();
    }
  };

  const handleFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) {
      void open(file);
    }
  };

  const close = () => setStep({ is: 'waiting' });
  const percent = isOpening ? Math.floor(step.done * 100) : 0;
  return (
    <>
      <Button variant="ghost" className="mt-3 h-11 px-3" onClick={() => void choose()}>
        <FolderOpen />
        {t('Open a project file')}
      </Button>
      <input ref={inputRef} type="file" accept={ACCEPT} onChange={handleFile} className="hidden" aria-label={t('Open a project file')} />

      {isOpening && (
        <EditorDialog title={t('Opening your project')} description={t('The clips are copied to this device. Keep this page open until it finishes.')} onClose={close} canClose={false}>
          <p className="display text-6xl tabular-nums" role="status">
            {percent}%
          </p>
          <div role="progressbar" aria-label={t('Opening your project')} aria-valuenow={percent} className="h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
            <div className="h-full origin-left bg-sky-600 transition-transform duration-300 dark:bg-sky-300" style={{ transform: `scaleX(${step.done})` }} />
          </div>
          <Button variant="ghost" className="h-11 w-full" onClick={() => stopRef.current?.abort()}>
            {t('Stop')}
          </Button>
        </EditorDialog>
      )}

      {step.is === 'full' && (
        <EditorDialog
          title={t("This project doesn't fit on this device")}
          description={
            step.free === null
              ? t('It needs {needed}, and this browser has no more room.', { needed: formatBytes(step.needed) })
              : t('It needs {needed}, and this browser has room for about {free}.', { needed: formatBytes(step.needed), free: formatBytes(step.free) })
          }
          onClose={close}
        >
          <p className="text-sm">{t('Delete an old project here or free up space on your device. You can also save only the edit on the other device, which is much smaller.')}</p>
          <Button variant="primary-cta" className="h-11 w-full" onClick={close}>
            {t('Got it')}
          </Button>
        </EditorDialog>
      )}

      {step.is === 'failed' && (
        <EditorDialog title={t("The project didn't open")} description={t(REASONS[step.problem])} onClose={close}>
          <Button variant="primary-cta" className="h-11 w-full" onClick={close}>
            {t('Got it')}
          </Button>
          <div className="text-center">
            <ReportLink area="video" className="h-9 text-sm text-slate-600 dark:text-slate-400" />
          </div>
        </EditorDialog>
      )}
    </>
  );
};

export default OpenProjectFile;
