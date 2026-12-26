import { useCallback, useEffect, useRef, useState } from 'react';
import { closeIntoList } from '@/components/Editor/editorMotion';
import ClosedDialog from '@/components/VideoEditor/ClosedDialog';
import EditorScreen from '@/components/VideoEditor/EditorScreen';
import ReportDialog from '@/components/VideoEditor/ReportDialog';
import StartScreen from '@/components/VideoEditor/StartScreen';
import { localizePath } from '@/i18n';
import { getPageLang, usePageText } from '@/i18n/usePageText';
import { hasClosedEarly } from '@/lib/videoEditor/closedEarly';
import { clearExports } from '@/lib/videoEditor/exportVideo';
import { deleteProject, listProjects, removeCopies, saveProject, updateProject } from '@/lib/videoEditor/storage';
import { createId, createTimeline } from '@/lib/videoEditor/timeline';
import type { Shape, VideoProject } from '@/lib/videoEditor/types';
import type { ProblemKind } from '@/services/reportProblem';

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

const isVideoStep = (state: unknown): boolean =>
  typeof state === 'object' && state !== null && 'isEditorVideo' in state && state.isEditorVideo === true;

/** The routers on this page replace this method, and would load the page again. */
const setHistoryStep = (method: 'pushState' | 'replaceState', isVideo: boolean, address?: string): void =>
  History.prototype[method].call(window.history, { ...window.history.state, isEditorVideo: isVideo }, '', address);

const VideoEditor = () => {
  const { t } = usePageText();
  const [projects, setProjects] = useState<VideoProject[]>([]);
  const [open, setOpen] = useState<VideoProject | null>(null);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [isBlocked, setIsBlocked] = useState(false);
  const [hasClosed, setHasClosed] = useState(false);
  const [report, setReport] = useState<{ kind?: ProblemKind } | null>(null);
  const openRef = useRef(open);
  openRef.current = open;
  /** The video as it was left, which can be newer than what is saved. */
  const latestRef = useRef<VideoProject | null>(null);
  /** Where its picture was in the list, so it grows out of there. */
  const placeRef = useRef<DOMRect | null>(null);
  const leaveRef = useRef<(() => void) | null>(null);

  const refresh = useCallback(async () => {
    const saved = await listProjects();
    const latest = latestRef.current;
    setProjects(saved.map((item) => (latest?.id === item.id && latest.updatedAt > item.updatedAt ? latest : item)));
    return saved;
  }, []);

  useEffect(() => {
    // Asked before a video opens, which counts as being on the screen again
    hasClosedEarly()
      .then(async (closed) => {
        setHasClosed(closed);
        const saved = await refresh();
        // The same video could close the page again
        setOpen((!closed && saved.find(({ id }) => id === readOpen())) || null);
      })
      .catch(() => setIsBlocked(true))
      .finally(() => setHasLoaded(true));
    void clearExports();
  }, [refresh]);

  const openId = open?.id ?? null;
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
    if (openId && !isVideoStep(window.history.state)) {
      setHistoryStep('pushState', true);
    }
    return () => document.documentElement.removeAttribute('data-photo-open');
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
      leaveRef.current?.();
    };
    document.addEventListener('everspass:back', handleBack);
    return () => document.removeEventListener('everspass:back', handleBack);
  }, []);

  const create = async (shape: Shape, name: string) => {
    const project: VideoProject = {
      id: createId(),
      name,
      timeline: createTimeline(shape),
      updatedAt: Date.now(),
    };
    // Without storage it can still be edited, just not kept
    await saveProject(project).catch(() => setIsBlocked(true));
    setOpen(project);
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
    await deleteProject(id).catch(() => undefined);
    await refresh();
  };

  if (!hasLoaded) {
    return null;
  }
  if (open) {
    return <EditorScreen key={open.id} project={open} from={placeRef.current} onChange={change} onRisk={() => rememberOpen(null)} onClose={() => void close()} leaveRef={leaveRef} />;
  }
  return (
    <>
      {isBlocked && (
        <p role="alert" className="mb-4 rounded-md bg-amber-100 px-3 py-2 text-sm text-amber-900">
          {t("This browser is blocking storage, so videos won't be kept after you leave.")}
        </p>
      )}
      <StartScreen
        projects={projects}
        onCreate={(shape, name) => void create(shape, name)}
        onOpen={(project, place) => {
          placeRef.current = place;
          setOpen(project);
        }}
        onRename={(project, name) => void rename(project, name)}
        onFreeUp={(project) => void freeUp(project)}
        onDelete={(project) => void remove(project)}
        onReport={() => setReport({})}
      />
      {hasClosed && (
        <ClosedDialog
          onClose={() => setHasClosed(false)}
          onReport={() => {
            setHasClosed(false);
            setReport({ kind: 'closed' });
          }}
        />
      )}
      {report && <ReportDialog kind={report.kind} onClose={() => setReport(null)} />}
    </>
  );
};

export default VideoEditor;
