import { useEffect, useState } from 'react';
import { compact } from 'lodash-es';
import { Download, Film, Scissors, Share2, type LucideIcon } from 'lucide-react';
import EditorDialog from '@/components/Editor/EditorDialog';
import ReportLink from '@/components/Report/ReportLink';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { downloadBlob } from '@/lib/editor/download';
import { noteError, noteStep } from '@/lib/report/lastSteps';
import { askForAccess } from '@/lib/videoEditor/linkedFiles';
import { estimateWithClips, loadProjectMedia, makeProjectFile, type ProjectToSave, type SavedProjectFile } from '@/lib/videoEditor/projectFile';
import { loadFile } from '@/lib/videoEditor/storage';
import type { Media } from '@/lib/videoEditor/types';
import { formatBytes } from './formatBytes';

const MEGABYTE = 2 ** 20;

interface ProjectFileDialogProps {
  saved: ProjectToSave;
  onClose: () => void;
}

interface ChoiceProps {
  icon: LucideIcon;
  title: string;
  about: string;
  size: string;
  isDisabled: boolean;
  onChoose: () => void;
}

const Choice = ({ icon: Icon, title, about, size, isDisabled, onChoose }: ChoiceProps) => (
  <button
    type="button"
    disabled={isDisabled}
    onClick={onChoose}
    className="flex w-full items-start gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 text-left transition-colors hover:border-slate-400 disabled:cursor-default disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:border-slate-700 dark:bg-slate-950 dark:hover:border-slate-500"
  >
    <Icon className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
    <span className="min-w-0 flex-1">
      <span className="flex items-baseline justify-between gap-3">
        <span className="font-semibold">{title}</span>
        <span className="shrink-0 text-sm font-semibold tabular-nums">{size}</span>
      </span>
      <span className="mt-0.5 block text-sm text-slate-600 dark:text-slate-400">{about}</span>
    </span>
  </button>
);

/** Browsers ask before a site reads originals again, and only right after a click. */
const askForOriginals = async (media: Media[]): Promise<void> => {
  const stored = await Promise.all(media.map(({ id }) => loadFile(id)));
  await askForAccess(compact(stored.map((item) => item?.link)));
};

/** Saves a whole video as one file, to go on somewhere else or to keep it safe. */
const ProjectFileDialog = ({ saved, onClose }: ProjectFileDialogProps) => {
  const { t } = usePageText();
  const describeSize = (bytes: number): string => (bytes < MEGABYTE ? t('Under 1 MB') : formatBytes(bytes));
  const [media, setMedia] = useState<Media[] | null>(null);
  const [editSize, setEditSize] = useState<number | null>(null);
  const [isMaking, setIsMaking] = useState(false);
  const [hasFailed, setHasFailed] = useState(false);
  const [made, setMade] = useState<SavedProjectFile | null>(null);
  const [isDownloaded, setIsDownloaded] = useState(false);

  useEffect(() => {
    void Promise.all([loadProjectMedia(saved), makeProjectFile(saved, false)])
      .then(([items, { file }]) => {
        setMedia(items);
        setEditSize(file.size);
      })
      .catch(() => setHasFailed(true));
  }, [saved]);

  const make = async (hasClips: boolean) => {
    setIsMaking(true);
    setHasFailed(false);
    try {
      if (hasClips) {
        await askForOriginals(media ?? []);
      }
      setMade(await makeProjectFile(saved, hasClips, hasClips ? '' : t('only the edit')));
      noteStep('saved a project file');
    } catch (error) {
      noteError(error);
      setHasFailed(true);
    } finally {
      setIsMaking(false);
    }
  };

  const share = async (file: File) => {
    try {
      await navigator.share({ files: [file] });
    } catch {
      // They closed the share menu
    }
  };

  if (made) {
    const { file, left } = made;
    return (
      <EditorDialog title={t('Your project file is ready')} description={`${file.name}, ${describeSize(file.size)}`} onClose={onClose}>
        {left > 0 && (
          <p role="status" className="rounded-md bg-amber-100 px-3 py-2.5 text-sm text-amber-900">
            {left === 1
              ? t("1 clip isn't in it, because this browser can't read its file right now. The other device will ask for it.")
              : t("{count} clips aren't in it, because this browser can't read their files right now. The other device will ask for them.", { count: left })}
          </p>
        )}
        <div className="flex gap-2">
          {navigator.canShare?.({ files: [file] }) === true && (
            <Button variant="secondary-cta" className="h-12 flex-1" onClick={() => void share(file)}>
              <Share2 />
              {t('Share')}
            </Button>
          )}
          <Button
            variant="primary-cta"
            className="h-12 flex-1"
            onClick={() => {
              downloadBlob(file, file.name);
              setIsDownloaded(true);
            }}
          >
            <Download />
            {t('Download')}
          </Button>
        </div>
        <p className="text-sm text-slate-600 dark:text-slate-400" role="status">
          {isDownloaded && `${t('Keep this page open until the download is finished.')} `}
          {t('On the other device, go to the video editor and choose "Open a project file."')}
        </p>
      </EditorDialog>
    );
  }

  const isWaiting = isMaking || editSize === null || media === null;
  return (
    <EditorDialog
      title={t('Save the project as a file')}
      description={t('Go on editing on another device, or keep it safe. It is a copy, so later changes here are not in it.')}
      onClose={onClose}
    >
      {hasFailed && (
        <p role="alert" className="rounded-md bg-amber-100 px-3 py-2.5 text-sm text-amber-900">
          {t("The project file couldn't be made. Try it again.")} <ReportLink area="video" className="underline" />
        </p>
      )}
      <Choice
        icon={Film}
        title={t('With the clips')}
        about={t('Everything is in it, so it opens on any device right away.')}
        size={media ? describeSize(estimateWithClips(media)) : ''}
        isDisabled={isWaiting}
        onChoose={() => void make(true)}
      />
      <Choice
        icon={Scissors}
        title={t('Only the edit')}
        about={t('A small file. The other device asks for the same clips, so they have to be there too.')}
        size={editSize === null ? '' : describeSize(editSize)}
        isDisabled={isWaiting}
        onChoose={() => void make(false)}
      />
    </EditorDialog>
  );
};

export default ProjectFileDialog;
