import { useEffect, useLayoutEffect, useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from 'react';
import { sumBy } from 'lodash-es';
import { Film, Lock, MoreHorizontal, Plus, Sparkles } from 'lucide-react';
import DeviceNote from '@/components/Editor/DeviceNote';
import EditorDialog from '@/components/Editor/EditorDialog';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { usePageText } from '@/i18n/usePageText';
import { fadeBetween, useGlide, waitForClosed } from '@/lib/motion';
import { opensWithoutAsking, pickLinkedFiles, readDroppedFiles, type AddedFile, type FileKind } from '@/lib/videoEditor/linkedFiles';
import { MEDIA_ACCEPT } from '@/lib/videoEditor/pickedFiles';
import type { ProjectToSave } from '@/lib/videoEditor/projectFile';
import { getFreeSpace, measureProjects, type SpaceUsed } from '@/lib/videoEditor/storage';
import { getLength } from '@/lib/videoEditor/timeline';
import type { Shape, VideoProject } from '@/lib/videoEditor/types';
import { cn } from '@/lib/utils';
import { formatBytes } from './formatBytes';
import { formatTime } from './formatTime';
import OpenProjectFile from './OpenProjectFile';
import ProjectFileDialog from './ProjectFileDialog';
import ShapePicker from './ShapePicker';
import { useMediaQuery } from './useMediaQuery';

interface StartScreenProps {
  projects: VideoProject[];
  /** A new video with these clips. Guided asks a few questions and makes a first version of it. */
  onCreate: (files: AddedFile[], isGuided: boolean) => void;
  /** A new video without anything in it yet. */
  onCreateEmpty: (shape: Shape) => void;
  /** The place is where its picture is on the screen. */
  onOpen: (project: VideoProject, place: DOMRect | null) => void;
  /** A video that came out of a project file. */
  onOpenFile: (project: VideoProject) => void;
  onRename: (project: VideoProject, name: string) => void;
  /** Removes the copies of its clips, and keeps the edits. */
  onFreeUp: (project: VideoProject) => void;
  onDelete: (project: VideoProject) => void;
}

const NAME_CLASS =
  'h-11 w-full rounded-md border border-slate-300 bg-white px-3 text-base focus:outline-none focus:ring-2 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-950';
const HEADING_CLASS = 'text-xl font-bold text-slate-950 [font-stretch:112%] dark:text-white';

const Thumbnail = ({ id, thumbnail }: { id: string; thumbnail?: Blob }) => {
  const [address, setAddress] = useState<string | null>(null);

  // Before the first paint, so the icon doesn't flash first
  useLayoutEffect(() => {
    if (!thumbnail) {
      return;
    }
    const next = URL.createObjectURL(thumbnail);
    setAddress(next);
    return () => URL.revokeObjectURL(next);
  }, [thumbnail]);

  return (
    <span data-photo-tile={id} className="flex aspect-video w-full items-center justify-center overflow-hidden rounded-md bg-slate-200 text-slate-400 dark:bg-slate-900 dark:text-slate-500">
      {address ? <img src={address} alt="" className="h-full w-full object-contain" /> : <Film className="h-7 w-7" aria-hidden />}
    </span>
  );
};

const StartScreen = ({ projects, onCreate, onCreateEmpty, onOpen, onOpenFile, onRename, onFreeUp, onDelete }: StartScreenProps) => {
  const { t } = usePageText();
  const [toDelete, setToDelete] = useState<VideoProject | null>(null);
  const [toFreeUp, setToFreeUp] = useState<VideoProject | null>(null);
  const [toRename, setToRename] = useState<VideoProject | null>(null);
  const [toSave, setToSave] = useState<ProjectToSave | null>(null);
  const [isStartingEmpty, setIsStartingEmpty] = useState(false);
  const [isDropping, setIsDropping] = useState(false);
  const [used, setUsed] = useState<Record<string, SpaceUsed | undefined>>({});
  const [freeSpace, setFreeSpace] = useState<number | null>(null);

  useEffect(() => {
    void getFreeSpace().then(setFreeSpace);
    void measureProjects()
      .then(setUsed)
      .catch(() => undefined);
  }, [projects]);

  const listRef = useRef<HTMLDivElement>(null);
  useGlide(listRef, projects.map(({ id }) => id).join());

  const remove = async (project: VideoProject) => {
    await waitForClosed();
    if (projects.length === 1) {
      await fadeBetween(() => onDelete(project));
    } else {
      onDelete(project);
    }
  };

  const total = sumBy(Object.values(used), (item) => item?.total ?? 0);

  const isPhone = useMediaQuery('(max-width: 899px)');
  const inputRef = useRef<HTMLInputElement>(null);
  const create = (files: AddedFile[], isGuided: boolean) => {
    if (files.length > 0) {
      onCreate(files, isGuided);
    }
  };
  const chooseClips = async () => {
    // On a phone, songs would open another way to choose files
    const kinds: FileKind[] = isPhone ? ['video', 'image'] : ['video', 'audio', 'image'];
    const files = opensWithoutAsking(kinds) ? await pickLinkedFiles(kinds, t('Videos, photos and audio')) : null;
    if (files) {
      create(files, true);
    } else if (inputRef.current) {
      inputRef.current.accept = isPhone ? 'video/*,image/*' : MEDIA_ACCEPT;
      inputRef.current.click();
    }
  };
  const handleFiles = (event: ChangeEvent<HTMLInputElement>) => {
    const files = [...(event.target.files ?? [])].map((file) => ({ file }));
    event.target.value = '';
    create(files, true);
  };
  const handleDrop = (event: DragEvent) => {
    event.preventDefault();
    setIsDropping(false);
    void readDroppedFiles(event.dataTransfer).then((files) => create(files, false));
  };

  const rename = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get('name') ?? '').trim();
    if (toRename && name) {
      onRename(toRename, name);
    }
    setToRename(null);
  };

  return (
    // Starts as high as the albums page, unless a warning comes first
    <div ref={listRef} data-photo-scroll data-editor-full={projects.length > 0 || undefined} className="relative pb-10 first:-mt-[72px] lg:first:-mt-12">
      <h1 className="text-3xl font-bold leading-none text-slate-950 [font-stretch:115%] dark:text-white lg:text-4xl">
        {t('Video Editor')}
      </h1>
      <p className="mt-4 flex items-start gap-2 text-sm font-medium text-slate-700 dark:text-slate-300">
        <Lock className="mt-0.5 h-4 w-4 shrink-0 text-sky-700 dark:text-sky-300" aria-hidden />
        {t('Your clips stay on this device.')}
      </p>

      <input ref={inputRef} type="file" multiple accept={MEDIA_ACCEPT} onChange={handleFiles} className="hidden" />
      <button
        type="button"
        data-make-video
        onClick={() => setIsStartingEmpty(true)}
        onDragOver={(event) => {
          event.preventDefault();
          setIsDropping(true);
        }}
        onDragLeave={() => setIsDropping(false)}
        onDrop={handleDrop}
        className={cn(
          'mt-8 flex h-52 w-full flex-col items-center justify-center rounded-lg bg-sky-600 px-6 text-center text-white transition-colors hover:bg-sky-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:ring-offset-2 motion-safe:active:scale-[0.99] dark:bg-sky-800 dark:hover:bg-sky-700 dark:focus-visible:ring-offset-slate-950 lg:mt-9 lg:max-w-2xl',
          isDropping && 'bg-sky-700 ring-2 ring-sky-500 ring-offset-2 dark:bg-sky-700 dark:ring-offset-slate-950',
        )}
      >
        <span className="flex h-14 w-14 items-center justify-center rounded-full bg-white text-sky-700 dark:bg-sky-300 dark:text-sky-950">
          <Plus className="h-7 w-7" aria-hidden />
        </span>
        <span className="mt-4 text-2xl font-bold [font-stretch:115%]">{t('Make a video')}</span>
        <span className="mt-1 text-sm">
          <span className="[@media(hover:none)]:hidden">{t('Pick a shape, or drop your clips here')}</span>
          <span className="[@media(hover:hover)]:hidden">{t('Pick a shape and add your clips')}</span>
        </span>
      </button>
      <div className="flex flex-wrap items-center gap-x-2">
        <Button variant="ghost" className="mt-3 h-11 px-3" onClick={() => void chooseClips()}>
          <Sparkles />
          {t('Start guided mode')}
        </Button>
        <OpenProjectFile onOpened={onOpenFile} />
      </div>

      {projects.length > 0 && (
        <>
          <h2 className={cn(HEADING_CLASS, 'mt-10')}>{t('Your projects')}</h2>
          <ul className="mt-5 grid grid-cols-2 gap-x-3 gap-y-5 sm:gap-x-4 md:grid-cols-3 lg:grid-cols-4 lg:gap-x-6">
            {projects.map((project) => (
              <li key={project.id} data-glide={project.id} className="min-w-0">
                <button
                  type="button"
                  onClick={(event) => onOpen(project, event.currentTarget.getBoundingClientRect())}
                  className="block w-full rounded-md transition duration-150 hover:opacity-85 motion-safe:active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
                >
                  <Thumbnail id={project.id} thumbnail={project.thumbnail} />
                  <span className="sr-only">{t('Open {name}', { name: project.name })}</span>
                </button>
                <div className="mt-1 flex items-center">
                  <div className="min-w-0 flex-1 text-sm">
                    <p className="truncate font-semibold text-slate-950 dark:text-white">{project.name}</p>
                    <p className="tabular-nums text-slate-600 dark:text-slate-400">
                      {formatTime(getLength(project.timeline))}
                      {used[project.id] && `, ${formatBytes(used[project.id]?.total ?? 0)}`}
                    </p>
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
                      <DropdownMenuItem onSelect={() => setToRename(project)} className="cursor-pointer">
                        {t('Rename')}
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => setToSave({ project })} className="cursor-pointer">
                        {t('Save as a file')}
                      </DropdownMenuItem>
                      {(used[project.id]?.copies ?? 0) > 0 && (
                        <DropdownMenuItem onSelect={() => setToFreeUp(project)} className="cursor-pointer">
                          {t('Free up space')}
                        </DropdownMenuItem>
                      )}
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

      <DeviceNote
        area="video"
        usage={`${total > 0 ? `${t('Your projects use {size}.', { size: formatBytes(total) })} ` : ''}${
          freeSpace === null
            ? t("Projects can use up to about 60% of this device's storage, as long as it's free.")
            : t("There's room for about {size} more.", { size: formatBytes(freeSpace) })
        }`}
        advice={t("If you clear this browser's data or switch devices, they won't be there. Export the ones you want to keep, or save them as a project file.")}
      />

      {isStartingEmpty && (
        <EditorDialog title={t('Make a video')} description={t('Choose a shape. You can change it when you export.')} onClose={() => setIsStartingEmpty(false)}>
          <ShapePicker onChange={onCreateEmpty} />
        </EditorDialog>
      )}

      {toRename && (
        <EditorDialog title={t('Rename')} description={t('Exported videos get this name too.')} onClose={() => setToRename(null)}>
          <form onSubmit={rename} className="space-y-4">
            <input
              name="name"
              defaultValue={toRename.name}
              autoFocus
              onFocus={(event) => event.currentTarget.select()}
              aria-label={t('Name of this project')}
              className={NAME_CLASS}
            />
            <Button type="submit" variant="primary-cta" className="h-11 w-full">
              {t('Save')}
            </Button>
          </form>
        </EditorDialog>
      )}

      {toSave && <ProjectFileDialog saved={toSave} onClose={() => setToSave(null)} />}

      {toFreeUp && (
        <EditorDialog
          title={t('Free up {size}?', { size: formatBytes(used[toFreeUp.id]?.copies ?? 0) })}
          description={t('This removes the copies of the clips and keeps your edits. To go on editing, you choose the same clips again, so make sure you still have them.')}
          onClose={() => setToFreeUp(null)}
        >
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" className="h-11 px-4" onClick={() => setToFreeUp(null)}>
              {t('Cancel')}
            </Button>
            <Button
              variant="primary-cta"
              className="h-11 px-4"
              onClick={() => {
                onFreeUp(toFreeUp);
                setToFreeUp(null);
              }}
            >
              {t('Free up space')}
            </Button>
          </div>
        </EditorDialog>
      )}

      {toDelete && (
        <EditorDialog
          title={t('Delete {name}?', { name: toDelete.name })}
          description={t('The project and the copies of its clips in this browser will be gone. Your original files stay where they are.')}
          onClose={() => setToDelete(null)}
        >
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" className="h-11 px-4" onClick={() => setToDelete(null)}>
              {t('Cancel')}
            </Button>
            <Button
              className="h-11 bg-red-700 px-4 text-white hover:bg-red-800"
              onClick={() => {
                void remove(toDelete);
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
