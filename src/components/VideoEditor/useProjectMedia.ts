import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { keyBy } from 'lodash-es';
import { createId } from '@/lib/videoEditor/timeline';
import { inspectMedia, makeCopy, makePeaks, makeStrip, MediaError, openMedia, type OpenMedia, type Turns } from '@/lib/videoEditor/media';
import { addsBeforeDrawing } from '@/lib/videoEditor/limits';
import { isStorageFull, listMedia, loadFile, protectStorage, saveFile, saveMedia } from '@/lib/videoEditor/storage';
import { toSeconds, type Media, type MediaProblem } from '@/lib/videoEditor/types';

export interface FailedFile {
  name: string;
  problem: MediaProblem;
  file: File;
}

/** Playing and exporting, a finger that slides through the video, or clips that are being added. */
type PauseReason = 'busy' | 'moving' | 'adding';

/** iPads and iPhones can run out of memory for a moment, so what failed gets another try. */
const COPY_TRIES = 3;
const TRY_AGAIN_MS = 1_500;

/** People often slide a few times in a row, so background work waits this long after each. */
const AFTER_MOVING_MS = 1_000;

interface AddOptions {
  files: File[];
  /** Someone read that the page could close, and wants to try. */
  allowsRisky?: boolean;
  onAdded: (media: Media) => void;
}

/** The files in a project: read right away, and saved and drawn in the background. */
export const useProjectMedia = (projectId: string) => {
  const [media, setMedia] = useState<Media[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isStorageLow, setIsStorageLow] = useState(false);
  const openRef = useRef(new Map<string, OpenMedia>());
  const mediaRef = useRef<Media[]>([]);
  const jobsRef = useRef(Promise.resolve());
  const copiesRef = useRef(Promise.resolve());
  const copyRef = useRef<(id: string, tries?: number) => void>(() => undefined);
  const savesRef = useRef(0);
  const isClosedRef = useRef(false);
  const pauseRef = useRef<{ promise: Promise<void>; end: () => void } | null>(null);
  const reasonsRef = useRef(new Set<PauseReason>());
  const movedTimerRef = useRef<number | undefined>(undefined);

  /** Playing needs the whole device, so drawing the timeline waits for it. */
  const updatePause = useCallback(() => {
    const isPaused = reasonsRef.current.size > 0;
    if (isPaused && !pauseRef.current) {
      let end = () => {};
      const promise = new Promise<void>((resolve) => {
        end = resolve;
      });
      pauseRef.current = { promise, end };
    } else if (!isPaused) {
      pauseRef.current?.end();
      pauseRef.current = null;
    }
  }, []);
  const setIsPaused = useCallback(
    (reason: PauseReason, isPaused: boolean) => {
      const end = () => {
        reasonsRef.current.delete(reason);
        updatePause();
      };
      if (reason === 'moving') {
        window.clearTimeout(movedTimerRef.current);
      }
      if (isPaused) {
        reasonsRef.current.add(reason);
        updatePause();
      } else if (reason === 'moving') {
        movedTimerRef.current = window.setTimeout(end, AFTER_MOVING_MS);
      } else {
        end();
      }
    },
    [updatePause],
  );
  const turns = useMemo<Turns>(
    () => ({
      isPaused: () => pauseRef.current !== null,
      wait: async () => {
        while (pauseRef.current && !isClosedRef.current) {
          await pauseRef.current.promise;
        }
      },
    }),
    [],
  );

  const getOpen = useCallback((id: string) => openRef.current.get(id), []);

  const update = useCallback((next: Media) => {
    const exists = mediaRef.current.some(({ id }) => id === next.id);
    mediaRef.current = exists ? mediaRef.current.map((item) => (item.id === next.id ? next : item)) : [...mediaRef.current, next];
    setMedia(mediaRef.current);
  }, []);

  const change = useCallback(
    async (id: string, changes: Partial<Media>) => {
      const current = mediaRef.current.find((item) => item.id === id);
      if (current && !isClosedRef.current) {
        const next = { ...current, ...changes };
        update(next);
        await saveMedia(next);
      }
    },
    [update],
  );

  /** Sliding through a clip is smooth once its copy is ready. The timeline is drawn before. */
  const copy = useCallback(
    (id: string, tries = 1) => {
      copiesRef.current = copiesRef.current.then(async () => {
        await jobsRef.current;
        const open = openRef.current.get(id);
        const item = mediaRef.current.find((current) => current.id === id);
        if (!open?.video || !item || open.copy || isClosedRef.current) {
          return;
        }
        try {
          const small = await makeCopy(open.video, toSeconds(item.duration), turns);
          if (!small || isClosedRef.current) {
            return;
          }
          const opened = await openMedia(small);
          if (isClosedRef.current) {
            opened.input.dispose();
            return;
          }
          open.copy = opened;
          await change(id, { copy: small });
        } catch {
          // Sliding still works, only less smoothly
          if (tries < COPY_TRIES && !isClosedRef.current) {
            window.setTimeout(() => copyRef.current(id, tries + 1), TRY_AGAIN_MS);
          }
        }
      });
    },
    [change, turns],
  );
  copyRef.current = copy;

  /** One at a time, so phones don't run out of memory. */
  const draw = useCallback(
    (id: string) => {
      jobsRef.current = jobsRef.current.then(async () => {
        const open = openRef.current.get(id);
        const item = mediaRef.current.find((current) => current.id === id);
        if (!open || !item || isClosedRef.current) {
          return;
        }
        const seconds = toSeconds(item.duration);
        try {
          if (open.video && !item.strip) {
            await change(id, (await makeStrip(open.video, seconds, turns)) ?? {});
          }
          if (open.audio && !item.peaks) {
            await change(id, { peaks: await makePeaks(open.audio, seconds, turns) });
          }
        } catch {
          // The clip still works, just without its picture on the timeline
        }
      });
      copy(id);
    },
    [change, copy, turns],
  );

  useEffect(() => {
    isClosedRef.current = false;
    const opened = openRef.current;
    const load = async () => {
      try {
        const saved = await listMedia(projectId);
        await Promise.all(
          saved.map(async ({ id, copy: small }) => {
            const file = await loadFile(id);
            const open = file && (await openMedia(file).catch(() => null));
            if (open) {
              open.copy = small && (await openMedia(small).catch(() => undefined));
              opened.set(id, open);
            }
          }),
        );
        if (!isClosedRef.current) {
          mediaRef.current = saved;
          setMedia(saved);
          saved.forEach(({ id }) => draw(id));
        }
      } finally {
        setIsLoading(false);
      }
    };
    void load();
    return () => {
      isClosedRef.current = true;
      window.clearTimeout(movedTimerRef.current);
      reasonsRef.current.clear();
      updatePause();
      opened.forEach(({ input, copy: small }) => {
        input.dispose();
        small?.input.dispose();
      });
      opened.clear();
    };
  }, [draw, projectId, updatePause]);

  useEffect(() => {
    if (!isSaving) {
      return;
    }
    const handleBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isSaving]);

  const save = useCallback(async (item: Media, file: File) => {
    savesRef.current += 1;
    setIsSaving(true);
    try {
      await turns.wait();
      await saveFile(item.id, file);
      await saveMedia(mediaRef.current.find(({ id }) => id === item.id) ?? item);
    } catch (error) {
      setIsStorageLow(isStorageFull(error));
    } finally {
      savesRef.current -= 1;
      setIsSaving(savesRef.current > 0);
    }
  }, [turns]);

  const add = useCallback(
    async ({ files, allowsRisky, onAdded }: AddOptions): Promise<FailedFile[]> => {
      const failed: FailedFile[] = [];
      // Cameras number their files, so this is the order they were filmed in
      const sorted = [...files].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
      setProgress({ done: 0, total: sorted.length });
      setIsPaused('adding', addsBeforeDrawing);
      void protectStorage();
      for (const [index, file] of sorted.entries()) {
        const known = mediaRef.current.find(({ id, name, size }) => name === file.name && size === file.size && openRef.current.has(id));
        try {
          if (known) {
            onAdded(known);
          } else {
            const open = await openMedia(file);
            const info = await inspectMedia(open, allowsRisky).catch((error: unknown) => {
              open.input.dispose();
              throw error;
            });
            const item: Media = { id: createId(), projectId, name: file.name, size: file.size, ...info };
            openRef.current.set(item.id, open);
            update(item);
            onAdded(item);
            void save(item, file);
            draw(item.id);
          }
        } catch (error) {
          failed.push({ file, name: file.name, problem: error instanceof MediaError ? error.problem : 'format' });
        }
        setProgress({ done: index + 1, total: sorted.length });
      }
      setIsPaused('adding', false);
      setProgress(null);
      return failed;
    },
    [draw, projectId, save, setIsPaused, update],
  );

  const byId = useMemo(() => keyBy(media, 'id'), [media]);
  return { media, byId, isLoading, progress, isStorageLow, getOpen, add, setIsPaused };
};
