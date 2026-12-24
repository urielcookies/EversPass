import { useCallback, useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { isEqual } from 'lodash-es';
import { X } from 'lucide-react';
import AdjustmentPanel from '@/components/Editor/AdjustmentPanel';
import EditorCanvas from '@/components/Editor/EditorCanvas';
import EditorToolbar from '@/components/Editor/EditorToolbar';
import ExportButton from '@/components/Editor/ExportButton';
import PhotoStrip from '@/components/Editor/PhotoStrip';
import PresetStrip from '@/components/Editor/PresetStrip';
import StartScreen from '@/components/Editor/StartScreen';
import { useEditHistory } from '@/components/Editor/useEditHistory';
import type { Size } from '@/components/Editor/useZoom';
import { decodePhoto } from '@/lib/editor/exportImage';
import type { Preset } from '@/lib/editor/presets';
import { PHOTO_ACCEPT, type EditorImage } from '@/lib/editor/rawDecoder';
import {
  createProject,
  deletePreset,
  deleteProject,
  listPresets,
  listProjects,
  loadPhoto,
  saveAdjustments,
  savePreset,
  type EditorProject,
  type SavedPreset,
} from '@/lib/editor/storage';
import { DEFAULT_ADJUSTMENTS, type AdjustmentKey, type Adjustments } from '@/lib/editor/types';
import { cn } from '@/lib/utils';

const SAVE_DELAY_MS = 400;
const PHONE_TABS = ['Presets', 'Light', 'Color', 'Photos'] as const;

type PhoneTab = (typeof PHONE_TABS)[number];

interface OpenPhoto {
  id: string;
  name: string;
  file: Blob;
  preview: EditorImage;
  size: Size;
}

interface PendingSave {
  id: string;
  adjustments: Adjustments;
}

const createId = (): string => `${Date.now()}-${Math.random().toString(36).slice(2)}`;

const Editor = () => {
  const [projects, setProjects] = useState<EditorProject[]>([]);
  const [savedPresets, setSavedPresets] = useState<SavedPreset[]>([]);
  const [photo, setPhoto] = useState<OpenPhoto | null>(null);
  const [phoneTab, setPhoneTab] = useState<PhoneTab>('Presets');
  const [isComparing, setIsComparing] = useState(false);
  const [isShowingOriginal, setIsShowingOriginal] = useState(false);
  const [isOpening, setIsOpening] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const history = useEditHistory(photo !== null);
  const { adjustments } = history;

  const fileInputRef = useRef<HTMLInputElement>(null);
  const pendingSaveRef = useRef<PendingSave | null>(null);
  const saveTimerRef = useRef<number | undefined>(undefined);
  const lastQueuedRef = useRef<Adjustments>(DEFAULT_ADJUSTMENTS);

  const flushSave = useCallback(async () => {
    window.clearTimeout(saveTimerRef.current);
    const pending = pendingSaveRef.current;
    pendingSaveRef.current = null;
    if (!pending) {
      return;
    }
    try {
      await saveAdjustments(pending.id, pending.adjustments);
    } catch {
      setMessage("Your latest edits couldn't be saved in this browser.");
    }
  }, []);

  const refreshSaved = useCallback(async () => {
    try {
      const [nextProjects, nextPresets] = await Promise.all([listProjects(), listPresets()]);
      setProjects(nextProjects);
      setSavedPresets(nextPresets);
    } catch {
      setMessage("This browser is blocking storage, so photos won't be kept after you leave.");
    }
  }, []);

  useEffect(() => {
    void refreshSaved();
  }, [refreshSaved]);

  useEffect(() => {
    const handlePageHide = () => void flushSave();
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      void flushSave();
    };
  }, [flushSave]);

  useEffect(() => () => photo?.preview.close(), [photo]);

  // The editor covers the site, so the page underneath must not scroll.
  useEffect(() => {
    const { style } = document.documentElement;
    const previous = style.overflow;
    style.overflow = 'hidden';
    return () => {
      style.overflow = previous;
    };
  }, []);

  useEffect(() => {
    if (!photo || adjustments === lastQueuedRef.current) {
      return;
    }
    lastQueuedRef.current = adjustments;
    pendingSaveRef.current = { id: photo.id, adjustments };
    window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => void flushSave(), SAVE_DELAY_MS);
  }, [adjustments, flushSave, photo]);

  const showPhoto = (next: OpenPhoto | null, nextAdjustments: Adjustments) => {
    lastQueuedRef.current = nextAdjustments;
    setPhoto(next);
    history.reset(nextAdjustments);
  };

  const openWith = async (open: () => Promise<void>) => {
    setIsOpening(true);
    setMessage(null);
    try {
      await flushSave();
      await open();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'The photo could not be opened.');
    } finally {
      setIsOpening(false);
    }
  };

  const openFile = (file: File) =>
    openWith(async () => {
      const { preview, width, height, thumbnail, notice } = await decodePhoto(file);
      const id = createId();
      showPhoto({ id, name: file.name, file, preview, size: { width, height } }, DEFAULT_ADJUSTMENTS);
      setMessage(notice);

      try {
        await createProject(
          { id, name: file.name, thumbnail, adjustments: DEFAULT_ADJUSTMENTS, updatedAt: Date.now() },
          file,
        );
      } catch {
        setMessage("This photo couldn't be saved in this browser. You can still edit and download it.");
        return;
      }
      await refreshSaved();
    });

  const openProject = (id: string) =>
    openWith(async () => {
      const [file, saved] = await Promise.all([loadPhoto(id), listProjects()]);
      const project = saved.find((item) => item.id === id);
      if (!file || !project) {
        throw new Error('That photo is no longer saved in this browser.');
      }
      const { preview, width, height, notice } = await decodePhoto(file);
      showPhoto(
        { id, name: project.name, file, preview, size: { width, height } },
        { ...DEFAULT_ADJUSTMENTS, ...project.adjustments },
      );
      setMessage(notice);
    });

  const removeProject = async (project: EditorProject) => {
    if (!window.confirm(`Remove "${project.name}" and its edits from this browser?`)) {
      return;
    }
    if (pendingSaveRef.current?.id === project.id) {
      window.clearTimeout(saveTimerRef.current);
      pendingSaveRef.current = null;
    }
    try {
      await deleteProject(project.id);
    } catch {
      setMessage("That photo couldn't be removed.");
      return;
    }
    if (photo?.id === project.id) {
      showPhoto(null, DEFAULT_ADJUSTMENTS);
    }
    await refreshSaved();
  };

  const addPreset = async (label: string) => {
    try {
      await savePreset({ id: createId(), label, adjustments, createdAt: Date.now() });
    } catch {
      setMessage("That preset couldn't be saved in this browser.");
      return;
    }
    await refreshSaved();
  };

  const removePreset = async (preset: Preset) => {
    if (!window.confirm(`Delete the preset "${preset.label}"?`)) {
      return;
    }
    try {
      await deletePreset(preset.id);
    } catch {
      setMessage("That preset couldn't be deleted.");
      return;
    }
    await refreshSaved();
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Clearing the value lets the same file be picked again.
    event.target.value = '';
    if (file) {
      void openFile(file);
    }
  };

  const handleDragOver = (event: DragEvent) => {
    if (event.dataTransfer.types.includes('Files')) {
      event.preventDefault();
      setIsDragging(true);
    }
  };

  const handleDragLeave = (event: DragEvent) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setIsDragging(false);
    }
  };

  const handleDrop = (event: DragEvent) => {
    event.preventDefault();
    setIsDragging(false);
    const file = event.dataTransfer.files[0];
    if (file && !isOpening) {
      void openFile(file);
    }
  };

  const handleSliderChange = (key: AdjustmentKey, value: number) =>
    history.change((current) => ({ ...current, [key]: value }), key);

  const choosePhoto = () => fileInputRef.current?.click();

  const photoStrip = (
    <PhotoStrip
      projects={projects}
      openId={photo?.id ?? null}
      isDisabled={isOpening}
      onOpen={(id) => void openProject(id)}
      onRemove={(project) => void removeProject(project)}
    />
  );

  return (
    <div
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="fixed inset-x-0 top-0 z-[60] flex h-dvh flex-col bg-white pb-[env(safe-area-inset-bottom)] text-slate-900 dark:bg-slate-950 dark:text-slate-100"
    >
      <input
        ref={fileInputRef}
        type="file"
        accept={PHOTO_ACCEPT}
        onChange={handleFileChange}
        className="hidden"
        aria-label="Choose a photo"
      />
      <EditorToolbar
        photoName={photo?.name ?? null}
        isOpening={isOpening}
        canUndo={history.canUndo}
        canRedo={history.canRedo}
        canReset={!isEqual(adjustments, DEFAULT_ADJUSTMENTS)}
        isComparing={isComparing}
        isShowingOriginal={isShowingOriginal}
        onOpen={choosePhoto}
        onUndo={history.undo}
        onRedo={history.redo}
        onReset={() => history.change(() => DEFAULT_ADJUSTMENTS)}
        onToggleCompare={() => setIsComparing((current) => !current)}
        onShowOriginal={setIsShowingOriginal}
        exportButton={
          photo && (
            <ExportButton
              file={photo.file}
              name={photo.name}
              adjustments={adjustments}
              onMessage={setMessage}
            />
          )
        }
      />

      <div className="relative min-h-0 flex-1">
        {photo ? (
          <div className="flex h-full flex-col lg:grid lg:grid-cols-[minmax(0,1fr)_320px] lg:grid-rows-[minmax(0,1fr)_auto]">
            <div
              className={cn(
                'min-h-0 flex-1 bg-slate-100 dark:bg-slate-900',
                // Hidden rather than turned off, so the compare line keeps its position.
                isShowingOriginal && '[&_[role=slider]]:invisible',
              )}
            >
              <EditorCanvas
                file={photo.file}
                image={photo.preview}
                photoSize={photo.size}
                adjustments={isShowingOriginal ? DEFAULT_ADJUSTMENTS : adjustments}
                isComparing={isComparing}
                onMessage={setMessage}
              />
            </div>

            <nav
              aria-label="Editing tools"
              className="flex shrink-0 border-y border-slate-200 dark:border-slate-800 lg:hidden"
            >
              {PHONE_TABS.map((tab) => (
                <button
                  key={tab}
                  type="button"
                  aria-pressed={tab === phoneTab}
                  onClick={() => setPhoneTab(tab)}
                  className={cn(
                    'h-11 flex-1 border-b-2 text-sm font-medium',
                    tab === phoneTab
                      ? 'border-sky-500 text-slate-900 dark:text-white'
                      : 'border-transparent text-slate-500 dark:text-slate-400',
                  )}
                >
                  {tab}
                </button>
              ))}
            </nav>

            <div
              className={cn(
                'h-56 shrink-0 overflow-y-auto overscroll-contain px-4 py-3 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:block lg:h-auto lg:border-l lg:border-slate-200 lg:py-4 lg:dark:border-slate-800',
                phoneTab !== 'Light' && phoneTab !== 'Color' && 'hidden',
              )}
            >
              <AdjustmentPanel
                adjustments={adjustments}
                phoneGroup={phoneTab}
                onChange={handleSliderChange}
                onStepEnd={history.endStep}
              />
            </div>

            <div
              className={cn(
                'h-56 shrink-0 px-4 py-3 lg:flex lg:h-auto lg:gap-4 lg:border-t lg:border-slate-200 lg:py-2 lg:dark:border-slate-800',
                phoneTab !== 'Presets' && phoneTab !== 'Photos' && 'hidden',
              )}
            >
              <div className={cn('min-w-0 flex-1 lg:block', phoneTab !== 'Presets' && 'hidden')}>
                <PresetStrip
                  key={photo.id}
                  image={photo.preview}
                  adjustments={adjustments}
                  savedPresets={savedPresets}
                  onSelect={(next) => history.change(() => next)}
                  onStrengthChange={(next) => history.change(() => next, 'strength')}
                  onStepEnd={history.endStep}
                  onSave={(name) => void addPreset(name)}
                  onRemove={(preset) => void removePreset(preset)}
                />
              </div>
              <div
                className={cn(
                  'min-w-0 lg:block lg:max-w-[35%] lg:border-l lg:border-slate-200 lg:pl-4 lg:pt-2 lg:dark:border-slate-800',
                  phoneTab !== 'Photos' && 'hidden',
                )}
              >
                {photoStrip}
              </div>
            </div>
          </div>
        ) : (
          <div className="flex h-full flex-col gap-4 p-4 lg:p-6">
            <div className="min-h-0 flex-1">
              <StartScreen isDragging={isDragging} isOpening={isOpening} onChoose={choosePhoto} />
            </div>
            {projects.length > 0 && photoStrip}
          </div>
        )}

        <div className="pointer-events-none absolute inset-x-0 top-3 z-10 flex flex-col items-center gap-2 px-4 lg:pr-[336px]">
          {isOpening && (
            <p role="status" className="rounded-md bg-black/80 px-3 py-2 text-sm text-white">
              Opening photo. RAW files can take a few seconds.
            </p>
          )}
          {photo && isDragging && (
            <p className="rounded-md bg-sky-600 px-3 py-2 text-sm text-white">Drop to open</p>
          )}
          {message && (
            <div className="pointer-events-auto flex max-w-xl items-start gap-2 rounded-md bg-amber-100 px-3 py-2 text-sm text-amber-900 shadow-lg">
              <p role="status">{message}</p>
              <button type="button" onClick={() => setMessage(null)} aria-label="Dismiss">
                <X className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default Editor;
