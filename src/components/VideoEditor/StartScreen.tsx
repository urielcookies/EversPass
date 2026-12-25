import { useEffect, useState } from 'react';
import { Film, Lock, Trash2 } from 'lucide-react';
import EditorDialog from '@/components/Editor/EditorDialog';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { getFreeSpace } from '@/lib/videoEditor/storage';
import { getLength } from '@/lib/videoEditor/timeline';
import type { Shape, VideoProject } from '@/lib/videoEditor/types';
import { formatTime } from './formatTime';
import ShapePicker from './ShapePicker';

interface StartScreenProps {
  projects: VideoProject[];
  onCreate: (shape: Shape) => void;
  onOpen: (project: VideoProject) => void;
  onDelete: (project: VideoProject) => void;
}

const GIGABYTE = 1e9;

const Thumbnail = ({ thumbnail }: { thumbnail?: Blob }) => {
  const [address, setAddress] = useState<string | null>(null);

  useEffect(() => {
    if (!thumbnail) {
      return;
    }
    const next = URL.createObjectURL(thumbnail);
    setAddress(next);
    return () => URL.revokeObjectURL(next);
  }, [thumbnail]);

  return (
    <span className="flex aspect-video w-full items-center justify-center overflow-hidden rounded-lg bg-slate-200 text-slate-400 dark:bg-slate-900 dark:text-slate-500">
      {address ? <img src={address} alt="" className="h-full w-full object-contain" /> : <Film className="h-7 w-7" aria-hidden />}
    </span>
  );
};

const StartScreen = ({ projects, onCreate, onOpen, onDelete }: StartScreenProps) => {
  const { t } = usePageText();
  const [toDelete, setToDelete] = useState<VideoProject | null>(null);
  const [freeSpace, setFreeSpace] = useState<number | null>(null);

  useEffect(() => {
    void getFreeSpace().then(setFreeSpace);
  }, [projects]);

  return (
    <div className="mx-auto max-w-4xl py-4 sm:py-8">
      <h1 className="display text-4xl text-slate-950 dark:text-white sm:text-6xl">{t('Turn your clips into a video')}</h1>
      <p className="mt-4 flex items-start gap-2 text-sm font-medium text-slate-700 dark:text-slate-300">
        <Lock className="mt-0.5 h-4 w-4 shrink-0 text-sky-700 dark:text-sky-300" aria-hidden />
        {t('Your clips stay on this device.')}
      </p>

      <h2 className="mt-10 text-xl font-bold text-slate-950 dark:text-white">{t('Start a new video')}</h2>
      <ShapePicker className="mt-3" onChange={onCreate} />

      {projects.length > 0 && (
        <>
          <h2 className="mt-10 text-xl font-bold text-slate-950 dark:text-white">{t('Your videos')}</h2>
          <ul className="mt-3 grid grid-cols-2 gap-x-3 gap-y-5 sm:gap-x-4 md:grid-cols-3">
            {projects.map((project) => (
              <li key={project.id} className="min-w-0">
                <button
                  type="button"
                  onClick={() => onOpen(project)}
                  className="block w-full rounded-lg transition-opacity hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
                >
                  <Thumbnail thumbnail={project.thumbnail} />
                  <span className="sr-only">{t('Open {name}', { name: project.name })}</span>
                </button>
                <div className="mt-1 flex items-center">
                  <div className="min-w-0 flex-1 text-sm">
                    <p className="truncate font-semibold text-slate-950 dark:text-white">{project.name}</p>
                    <p className="tabular-nums text-slate-600 dark:text-slate-400">{formatTime(getLength(project.timeline))}</p>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-11 w-11 shrink-0 text-slate-500 dark:text-slate-400"
                    onClick={() => setToDelete(project)}
                    aria-label={t('Delete {name}', { name: project.name })}
                  >
                    <Trash2 />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      {freeSpace !== null && (
        <p className="mt-10 text-sm text-slate-600 dark:text-slate-400">
          {t('At least {size} GB free for videos in this browser.', { size: Math.round((freeSpace / GIGABYTE) * 10) / 10 })}
        </p>
      )}

      {toDelete && (
        <EditorDialog
          title={t('Delete {name}?', { name: toDelete.name })}
          description={t('The video and the copies of its clips in this browser will be gone. Your original files stay where they are.')}
          onClose={() => setToDelete(null)}
        >
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" className="h-11 px-4" onClick={() => setToDelete(null)}>
              {t('Cancel')}
            </Button>
            <Button
              className="h-11 bg-red-700 px-4 text-white hover:bg-red-800"
              onClick={() => {
                onDelete(toDelete);
                setToDelete(null);
              }}
            >
              {t('Delete')}
            </Button>
          </div>
        </EditorDialog>
      )}
    </div>
  );
};

export default StartScreen;
