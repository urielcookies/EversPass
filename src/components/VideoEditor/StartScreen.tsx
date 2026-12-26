import { useEffect, useState } from 'react';
import { Film, Lock, MoreHorizontal } from 'lucide-react';
import EditorDialog from '@/components/Editor/EditorDialog';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { usePageText } from '@/i18n/usePageText';
import { getFreeSpace } from '@/lib/videoEditor/storage';
import { getLength } from '@/lib/videoEditor/timeline';
import type { Shape, VideoProject } from '@/lib/videoEditor/types';
import { cn } from '@/lib/utils';
import { formatTime } from './formatTime';
import ShapePicker from './ShapePicker';

interface StartScreenProps {
  projects: VideoProject[];
  onCreate: (shape: Shape) => void;
  onOpen: (project: VideoProject) => void;
  onDelete: (project: VideoProject) => void;
}

const GIGABYTE = 1e9;
/** With more room than this, there is no reason to bring it up. */
const LOW_SPACE = 5 * GIGABYTE;
const HEADING_CLASS = 'text-xl font-bold text-slate-950 [font-stretch:112%] dark:text-white';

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
    <span className="flex aspect-video w-full items-center justify-center overflow-hidden rounded-md bg-slate-200 text-slate-400 dark:bg-slate-900 dark:text-slate-500">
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
    // Starts as high as the albums page, unless a warning comes first
    <div className="pb-10 first:-mt-[72px] lg:first:-mt-12">
      <h1 className="text-3xl font-bold leading-none text-slate-950 [font-stretch:115%] dark:text-white lg:text-4xl">
        {t('Video Editor')}
      </h1>
      <p className="mt-4 flex items-start gap-2 text-sm font-medium text-slate-700 dark:text-slate-300">
        <Lock className="mt-0.5 h-4 w-4 shrink-0 text-sky-700 dark:text-sky-300" aria-hidden />
        {t('Your clips stay on this device.')}
      </p>

      <h2 className={cn(HEADING_CLASS, 'mt-8 lg:mt-9')}>{t('New video')}</h2>
      <ShapePicker className="mt-5 max-w-xl" onChange={onCreate} />

      {projects.length > 0 && (
        <>
          <h2 className={cn(HEADING_CLASS, 'mt-10')}>{t('Your videos')}</h2>
          <ul className="mt-5 grid grid-cols-2 gap-x-3 gap-y-5 sm:gap-x-4 md:grid-cols-3 lg:grid-cols-4 lg:gap-x-6">
            {projects.map((project) => (
              <li key={project.id} className="min-w-0">
                <button
                  type="button"
                  onClick={() => onOpen(project)}
                  className="block w-full rounded-md transition-opacity hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
                >
                  <Thumbnail thumbnail={project.thumbnail} />
                  <span className="sr-only">{t('Open {name}', { name: project.name })}</span>
                </button>
                <div className="mt-1 flex items-center">
                  <div className="min-w-0 flex-1 text-sm">
                    <p className="truncate font-semibold text-slate-950 dark:text-white">{project.name}</p>
                    <p className="tabular-nums text-slate-600 dark:text-slate-400">{formatTime(getLength(project.timeline))}</p>
                  </div>
                  <DropdownMenu modal={false}>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-11 w-11 shrink-0"
                        aria-label={t('More options for {name}', { name: project.name })}
                      >
                        <MoreHorizontal />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem
                        onSelect={() => setToDelete(project)}
                        className="cursor-pointer text-red-700 focus:text-red-700 dark:text-red-400 dark:focus:text-red-400"
                      >
                        {t('Delete')}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      {freeSpace !== null && freeSpace < LOW_SPACE && (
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
