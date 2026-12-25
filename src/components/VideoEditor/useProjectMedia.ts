import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { keyBy } from 'lodash-es';
import { createId } from '@/lib/videoEditor/timeline';
import { inspectMedia, makePeaks, makeStrip, MediaError, openMedia, type OpenMedia } from '@/lib/videoEditor/media';
import { isStorageFull, listMedia, loadFile, protectStorage, saveFile, saveMedia } from '@/lib/videoEditor/storage';
import { toSeconds, type Media, type MediaProblem } from '@/lib/videoEditor/types';

export interface FailedFile {
  name: string;
  problem: MediaProblem;
}

interface AddOptions {
  files: File[];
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
  const savesRef = useRef(0);
  const isClosedRef = useRef(false);
  const pauseRef = useRef<{ promise: Promise<void>; end: () => void } | null>(null);

  /** Playing needs the whole device, so drawing the timeline waits for it. */
  const setIsPaused = useCallback((isPaused: boolean) => {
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
  const waitForTurn = useCallback(async () => {
    while (pauseRef.current && !isClosedRef.current) {
      await pauseRef.current.promise;
    }
  }, []);

  const getOpen = useCallback((id: string) => openRef.current.get(id), []);

  const update = useCallback((next: Media) => {
    const exists = mediaRef.current.some(({ id }) => id === next.id);
    mediaRef.current = exists ? mediaRef.current.map((item) => (item.id === next.id ? next : item)) : [...mediaRef.current, next];
    setMedia(mediaRef.current);
  }, []);

  /** One at a time, so phones don't run out of memory. */
  const draw = useCallback(
    (id: string) => {
      const change = async (changes: Partial<Media>) => {
        const current = mediaRef.current.find((item) => item.id === id);
        if (current && !isClosedRef.current) {
          const next = { ...current, ...changes };
          update(next);
          await saveMedia(next);
        }
      };
      jobsRef.current = jobsRef.current.then(async () => {
        const open = openRef.current.get(id);
        const item = mediaRef.current.find((current) => current.id === id);
        if (!open || !item || isClosedRef.current) {
          return;
        }
        const seconds = toSeconds(item.duration);
        try {
          if (open.video && !item.strip) {
            await change((await makeStrip(open.video, seconds, waitForTurn)) ?? {});
          }
          if (open.audio && !item.peaks) {
            await change({ peaks: await makePeaks(open.audio, seconds, waitForTurn) });
          }
        } catch {
          // The clip still works, just without its picture on the timeline
        }
      });
    },
    [update, waitForTurn],
  );

  useEffect(() => {
    isClosedRef.current = false;
    const opened = openRef.current;
    const load = async () => {
      try {
        const saved = await listMedia(projectId);
        await Promise.all(
          saved.map(async ({ id }) => {
            const file = await loadFile(id);
            const open = file && (await openMedia(file).catch(() => null));
            if (open) {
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
      setIsPaused(false);
      opened.forEach(({ input }) => input.dispose());
      opened.clear();
    };
  }, [draw, projectId, setIsPaused]);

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
      await waitForTurn();
      await saveFile(item.id, file);
      await saveMedia(mediaRef.current.find(({ id }) => id === item.id) ?? item);
    } catch (error) {
      setIsStorageLow(isStorageFull(error));
    } finally {
      savesRef.current -= 1;
      setIsSaving(savesRef.current > 0);
    }
  }, [waitForTurn]);

  const add = useCallback(
    async ({ files, onAdded }: AddOptions): Promise<FailedFile[]> => {
      const failed: FailedFile[] = [];
      // Cameras number their files, so this is the order they were filmed in
      const sorted = [...files].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
      setProgress({ done: 0, total: sorted.length });
      void protectStorage();
      for (const [index, file] of sorted.entries()) {
        const known = mediaRef.current.find(({ id, name, size }) => name === file.name && size === file.size && openRef.current.has(id));
        try {
          if (known) {
            onAdded(known);
          } else {
            const open = await openMedia(file);
            const info = await inspectMedia(open).catch((error: unknown) => {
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
          failed.push({ name: file.name, problem: error instanceof MediaError ? error.problem : 'format' });
        }
        setProgress({ done: index + 1, total: sorted.length });
      }
      setProgress(null);
      return failed;
    },
    [draw, projectId, save, update],
  );

  const byId = useMemo(() => keyBy(media, 'id'), [media]);
  return { media, byId, isLoading, progress, isStorageLow, getOpen, add, setIsPaused };
};
