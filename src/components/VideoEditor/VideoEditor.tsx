import { Component, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { omit } from 'lodash-es';
import EditorDialog from '@/components/Editor/EditorDialog';
import { closeIntoList } from '@/components/Editor/editorMotion';
import LoadFailed from '@/components/LoadFailed';
import { Button } from '@/components/ui/button';
import type { GuideAnswers } from '@/components/VideoEditor/Guide';
import StartScreen from '@/components/VideoEditor/StartScreen';
import { localizePath } from '@/i18n';
import { getPageLang, usePageText } from '@/i18n/usePageText';
import { forgetAskedEdit, loadAskedFile, readAskedEdit, rememberEditedAlbum, type EditedAlbum } from '@/lib/albumEdit';
import { findClosed } from '@/lib/report/closedEarly';
import { noteError, noteStep } from '@/lib/report/lastSteps';
import { clearExports } from '@/lib/videoEditor/pickedFiles';
import { changeEditorMode } from '@/lib/videoEditor/editorMode';
import type { AddedFile } from '@/lib/videoEditor/linkedFiles';
import { ProjectError } from '@/lib/videoEditor/convertProject';
import { needsReload } from '@/lib/videoEditor/ownParts';
import { forgetView } from '@/lib/videoEditor/lastView';
import { reloadLuts } from '@/lib/videoEditor/luts';
import { removeTemplatesOf } from '@/lib/videoEditor/titleTemplates';
import { forgetWorkflows } from '@/lib/videoEditor/workflows';
import { deleteProject, listProjects, removeCopies, saveProject, updateProject } from '@/lib/videoEditor/storage';
import { createId, createTimeline } from '@/lib/videoEditor/timeline';
import type { ProjectProblem, Shape, VideoProject } from '@/lib/videoEditor/types';

const OPEN_VIDEO_KEY = 'everspass-open-video';

/** Kept for this tab only, so reloading opens the same video again. */
const rememberOpen = (id: string | null): void => {
  try {
    if (id) {
      sessionStorage.setItem(OPEN_VIDEO_KEY, id);
    } else {
      sessionStorage.removeItem(OPEN_VIDEO_KEY);
    }
  } catch {
    // The video is still saved. It just won't open by itself.
  }
};

const readOpen = (): string | null => {
  try {
    return sessionStorage.getItem(OPEN_VIDEO_KEY);
  } catch {
    return null;
  }
};

/** Most of the code is in here, so it comes after the start screen. */
const loadEditorScreen = () => import('@/components/VideoEditor/EditorScreen');
type EditorScreenType = Awaited<ReturnType<typeof loadEditorScreen>>['default'];

// A video that opens by itself needs it right away
if (readOpen()) {
  void loadEditorScreen().catch(() => undefined);
}

const GUIDED_KEY = 'everspass-guided-video';
/** The answers so far, for each of those videos. */
type GuidedVideos = Record<string, Partial<GuideAnswers>>;

/** The video whose questions aren't all answered yet, so they come back after leaving in the middle. */
const readGuided = (): GuidedVideos => {
  try {
    const saved = localStorage.getItem(GUIDED_KEY) ?? '{}';
    // It used to be only the id of one video
    return saved.startsWith('{') ? JSON.parse(saved) : { [saved]: {} };
  } catch {
    return {};
  }
};
const saveGuided = (videos: GuidedVideos): void => {
  try {
    localStorage.setItem(GUIDED_KEY, JSON.stringify(videos));
  } catch {
    // The questions are still there until the page closes
  }
};

const isVideoStep = (state: unknown): boolean =>
  typeof state === 'object' && state !== null && 'isEditorVideo' in state && state.isEditorVideo === true;

/** The routers on this page replace this method, and would load the page again. */
const setHistoryStep = (method: 'pushState' | 'replaceState', isVideo: boolean, address?: string): void =>
  History.prototype[method].call(window.history, { ...window.history.state, isEditorVideo: isVideo }, '', address);

const REASONS: Record<ProjectProblem, { title: string; description: string }> = {
  newer: { title: 'Reload the page to open this project', description: 'It was last changed with a newer version of EversPass.' },
  broken: { title: "This project can't be opened right now", description: 'It was made with an older version of EversPass, and something went wrong when opening it. Nothing in it was changed or deleted. Please report this problem.' },
};

const VideoEditor = () => {
  const { t } = usePageText();
  const [projects, setProjects] = useState<VideoProject[]>([]);
  const [open, setOpen] = useState<VideoProject | null>(null);
  const [hasLoaded, setHasLoaded] = useState(false);
  /** Someone chose Edit on it in an album. */
  const [askedEdit, setAskedEdit] = useState(() => readAskedEdit('video'));
  const [askedShare, setAskedShare] = useState(0);
  const [hasAskedFailed, setHasAskedFailed] = useState(false);
  const askedStopRef = useRef<AbortController | null>(null);
  const [isBlocked, setIsBlocked] = useState(false);
  const [isOutdated, setIsOutdated] = useState(false);
  const [problem, setProblem] = useState<ProjectProblem | null>(null);
  const [EditorScreen, setEditorScreen] = useState<EditorScreenType | null>(null);
  const [failure, setFailure] = useState<Error | null>(null);
  const openRef = useRef(open);
  openRef.current = open;
  /** The video as it was left, which can be newer than what is saved. */
  const latestRef = useRef<VideoProject | null>(null);
  /** Where its picture was in the list, so it grows out of there. */
  const placeRef = useRef<DOMRect | null>(null);
  const leaveRef = useRef<(() => boolean) | null>(null);
  const guidedRef = useRef<GuidedVideos | null>(null);
  guidedRef.current ??= readGuided();
  /** What a new video begins with. */
  const firstRef = useRef<{ id: string; files: AddedFile[] } | null>(null);

  const showProblem = useCallback((found: ProjectProblem) => {
    noteError(new Error(`A saved video can't be opened: ${found}`));
    setProblem(found);
  }, []);

  /** Whether it is only because a newer version of the page was here. */
  const showBlocked = useCallback((error: unknown): boolean => {
    const isOld = error instanceof ProjectError && error.problem === 'newer';
    setIsOutdated(isOld);
    setIsBlocked(!isOld);
    return isOld;
  }, []);

  const refresh = useCallback(async () => {
    const saved = await listProjects();
    const latest = latestRef.current;
    setProjects(saved.map((item) => (latest?.id === item.id && !item.problem && latest.updatedAt > item.updatedAt ? latest : item)));
    return saved;
  }, []);

  useEffect(() => {
    findClosed()
      .then(async (closed) => {
        const saved = await refresh();
        // The same video could close the page again
        const last = closed !== 'video' && !readAskedEdit('video') && saved.find(({ id }) => id === readOpen());
        if (last && last.problem) {
          showProblem(last.problem);
        } else {
          setOpen(last || null);
        }
      })
      .catch(showBlocked)
      .finally(() => setHasLoaded(true));
    void clearExports();
  }, [refresh, showBlocked, showProblem]);

  const openId = open?.id ?? null;
  const isWaiting = EditorScreen === null;
  // Asks again when a video is opened, in case the internet was gone the first time
  useEffect(() => {
    if (!isWaiting) {
      return;
    }
    let isCurrent = true;
    loadEditorScreen().then(
      ({ default: loaded }) => isCurrent && setEditorScreen(() => loaded),
      (error: unknown) => isCurrent && openId && setFailure(error instanceof Error ? error : new Error(String(error))),
    );
    return () => {
      isCurrent = false;
    };
  }, [isWaiting, openId]);

  if (openId && latestRef.current?.id !== openId) {
    latestRef.current = null;
  }
  useEffect(() => {
    if (!hasLoaded) {
      return;
    }
    rememberOpen(openId);
    // The nav bar is shorter while something is being edited
    document.documentElement.toggleAttribute('data-photo-open', openId !== null);
    // A video needs all the room there is, so here it leaves
    document.documentElement.toggleAttribute('data-video-open', openId !== null);
    if (openId && !isVideoStep(window.history.state)) {
      setHistoryStep('pushState', true);
    }
    return () => ['data-photo-open', 'data-video-open'].forEach((name) => document.documentElement.removeAttribute(name));
  }, [hasLoaded, openId]);

  const change = useCallback((id: string, changes: Partial<VideoProject>) => {
    const latest = latestRef.current ?? openRef.current;
    if (latest?.id === id) {
      latestRef.current = { ...latest, ...changes, updatedAt: Date.now() };
    }
    if (openRef.current?.id !== id) {
      setProjects((current) => current.map((item) => (item.id === id ? { ...item, ...changes } : item)));
    }
  }, []);

  const close = useCallback(async () => {
    const openVideo = openRef.current;
    if (!openVideo) {
      return;
    }
    openRef.current = null;
    placeRef.current = null;
    closeIntoList(openVideo.id, () => {
      setOpen(null);
      const latest = latestRef.current;
      if (latest && latest.timeline.clips.length > 0) {
        setProjects((current) => [latest, ...current.filter(({ id }) => id !== latest.id)]);
      }
    });
    await refresh().catch(() => undefined);
  }, [refresh]);

  // The phone's back button goes back to all videos first
  useEffect(() => {
    const handleBack = (event: Event) => {
      if (!openRef.current) {
        return;
      }
      event.preventDefault();
      // The language can have changed since this step was made
      setHistoryStep('replaceState', false, localizePath('/video-editor', getPageLang()));
      if (leaveRef.current?.()) {
        // It only went one question back
        setHistoryStep('pushState', true);
      }
    };
    document.addEventListener('everspass:back', handleBack);
    return () => document.removeEventListener('everspass:back', handleBack);
  }, []);

  // Opening the same video again would add them twice
  useEffect(() => {
    if (!open) {
      firstRef.current = null;
    }
  }, [open]);

  /** Without answers, it isn't guided anymore. */
  const changeGuided = useCallback((id: string, answers: Partial<GuideAnswers> | null) => {
    // Another tab can have changed its own videos
    const others = omit({ ...guidedRef.current, ...readGuided() }, id);
    guidedRef.current = answers ? { ...others, [id]: answers } : others;
    saveGuided(guidedRef.current);
  }, []);

  /** Without a shape, the clips decide it. */
  const create = async (files: AddedFile[], { shape = 'portrait', isGuided = false, album }: { shape?: Shape; isGuided?: boolean; album?: EditedAlbum } = {}) => {
    const project: VideoProject = {
      id: createId(),
      name: t('My project'),
      timeline: createTimeline(shape),
      updatedAt: Date.now(),
    };
    // Without storage it can still be edited, just not kept
    const isOld = await saveProject(project).then(() => false, showBlocked);
    if (isOld) {
      return;
    }
    if (album) {
      rememberEditedAlbum(project.id, album);
    }
    placeRef.current = null;
    firstRef.current = { id: project.id, files };
    if (isGuided) {
      // The questions only exist there
      changeEditorMode('simple');
      changeGuided(project.id, {});
    }
    setOpen(project);
  };

  const openAskedEdit = async (signal: AbortSignal) => {
    if (!askedEdit) {
      return;
    }
    try {
      const file = await loadAskedFile(askedEdit, signal, setAskedShare);
      await create([{ file }], { album: askedEdit.album });
    } catch (error) {
      if (signal.aborted) {
        return;
      }
      noteError(error);
      setHasAskedFailed(true);
    }
    forgetAskedEdit();
    setAskedEdit(null);
  };
  const openAskedEditRef = useRef(openAskedEdit);
  openAskedEditRef.current = openAskedEdit;
  useEffect(() => {
    if (!hasLoaded) {
      return;
    }
    const stop = new AbortController();
    askedStopRef.current = stop;
    void openAskedEditRef.current(stop.signal);
    return () => stop.abort();
  }, [hasLoaded]);

  const stopAskedEdit = () => {
    askedStopRef.current?.abort();
    forgetAskedEdit();
    setAskedEdit(null);
  };

  const rename = async ({ id }: VideoProject, name: string) => {
    setProjects((current) => current.map((item) => (item.id === id ? { ...item, name } : item)));
    await updateProject(id, { name }).catch(() => undefined);
    // It can still be the one that was open last
    if (latestRef.current?.id === id) {
      latestRef.current = { ...latestRef.current, name };
    }
    await refresh();
  };

  const freeUp = async ({ id }: VideoProject) => {
    await removeCopies(id);
    await refresh();
  };

  const remove = async ({ id }: VideoProject) => {
    setProjects((current) => current.filter((item) => item.id !== id));
    // One that couldn't be deleted comes back
    await deleteProject(id).then(() => removeTemplatesOf(id)).catch(() => undefined);
    await reloadLuts();
    forgetView(id);
    forgetWorkflows(id);
    changeGuided(id, null);
    await refresh();
  };

  if (failure) {
    throw failure;
  }
  if (!hasLoaded) {
    return null;
  }
  if (open) {
    if (!EditorScreen) {
      return <div data-editor-full data-page-waiting />;
    }
    return (
      <div data-editor-full className="contents">
        <EditorScreen
          key={open.id}
          project={open}
          firstFiles={firstRef.current?.id === open.id ? firstRef.current.files : undefined}
          isGuided={guidedRef.current[open.id] !== undefined && !guidedRef.current[open.id].leftAt}
          onGuideLeave={(leftAt) => changeGuided(open.id, { ...guidedRef.current?.[open.id], leftAt })}
          onGuideEnd={() => changeGuided(open.id, null)}
          guideAnswers={guidedRef.current[open.id]}
          onGuideAnswers={(answers) => changeGuided(open.id, answers)}
          from={placeRef.current}
          onChange={change}
          onRisk={() => rememberOpen(null)}
          onClose={() => void close()}
          leaveRef={leaveRef}
        />
      </div>
    );
  }
  return (
    <>
      {isBlocked && (
        <p role="alert" className="mb-4 rounded-md bg-amber-100 px-3 py-2 text-sm text-amber-900">
          {t("This browser is blocking storage, so projects won't be kept after you leave.")}
        </p>
      )}
      {isOutdated && (
        <div role="alert" className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md bg-amber-100 px-3 py-2 text-sm text-amber-900">
          <p>{t('Your projects were saved with a newer version of EversPass. Connect to the internet and reload the page to see them.')}</p>
          <button type="button" onClick={() => window.location.reload()} className="py-1.5 font-semibold underline underline-offset-4">
            {t('Reload the page')}
          </button>
        </div>
      )}
      <StartScreen
        projects={projects}
        onCreate={(files, isGuided) => void create(files, { isGuided })}
        onCreateEmpty={(shape) => void create([], { shape })}
        onOpen={(project, place) => {
          if (project.problem) {
            showProblem(project.problem);
            return;
          }
          placeRef.current = place;
          noteStep('opened a video');
          setOpen(project);
        }}
        onOpenFile={(project) => {
          if (needsReload) {
            rememberOpen(project.id);
            // After the dialog is gone, because it asks before the page closes
            window.setTimeout(() => window.location.reload());
            return;
          }
          placeRef.current = null;
          setOpen(project);
        }}
        onRename={(project, name) => void rename(project, name)}
        onFreeUp={(project) => void freeUp(project)}
        onDelete={(project) => void remove(project)}
      />
      {askedEdit && (
        <EditorDialog title={t('Getting your video')} description={t('It comes from {name}. The one in the album stays as it is.', { name: askedEdit.album.name })} onClose={stopAskedEdit} canClose={false}>
          <p className="display text-6xl tabular-nums" role="status">
            {Math.floor(askedShare * 100)}%
          </p>
          <Button variant="ghost" className="h-11 w-full" onClick={stopAskedEdit}>
            {t('Stop')}
          </Button>
        </EditorDialog>
      )}
      {hasAskedFailed && (
        <EditorDialog title={t("That video couldn't be opened")} description={t('It could not be downloaded from the album. Check your internet and try again.')} onClose={() => setHasAskedFailed(false)}>
          <Button variant="primary-cta" className="h-11 w-full" onClick={() => setHasAskedFailed(false)}>
            {t('Close')}
          </Button>
        </EditorDialog>
      )}
      {problem && (
        <EditorDialog title={t(REASONS[problem].title)} description={t(REASONS[problem].description)} onClose={() => setProblem(null)}>
          <Button variant="primary-cta" className="h-11 w-full" onClick={() => window.location.reload()}>
            {t('Reload the page')}
          </Button>
        </EditorDialog>
      )}
    </>
  );
};

/** Without this, a mistake in the code would leave the page loading forever. */
class SafeVideoEditor extends Component<object, { hasFailed: boolean }> {
  state = { hasFailed: false };

  static getDerivedStateFromError() {
    return { hasFailed: true };
  }

  render(): ReactNode {
    return this.state.hasFailed ? (
      <LoadFailed
        message="This page couldn't be loaded. Check your connection and try again."
        onRetry={() => window.location.reload()}
        area="video"
      />
    ) : (
      <VideoEditor />
    );
  }
}

export default SafeVideoEditor;
