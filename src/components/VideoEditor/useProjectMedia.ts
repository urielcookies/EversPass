import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { compact, keyBy } from 'lodash-es';
import { findCameraName } from '@/lib/videoEditor/cameraName';
import { findLog } from '@/lib/videoEditor/log';
import { createId } from '@/lib/videoEditor/timeline';
import { findBeats, NO_BEATS } from '@/lib/videoEditor/beats';
import { learnKind } from '@/lib/videoEditor/lightPreview';
import { askForAccess, holdLink, readLink, type AddedFile, type MissingReason } from '@/lib/videoEditor/linkedFiles';
import { addCopy, inspectMedia, isPhoto, makeCopy, makePeaks, makePhotoStrip, makeStrip, MediaError, openMedia, openPhoto, playOnlyCopy, prepareLog, readLog, type OpenMedia, type Turns } from '@/lib/videoEditor/media';
import { isStorageFull, listMedia, loadFile, protectStorage, saveFile, saveLink, saveMedia } from '@/lib/videoEditor/storage';
import { toSeconds, toTicks, type Media, type MediaProblem } from '@/lib/videoEditor/types';
import { useSoftCopies } from './useSoftCopies';

export interface FailedFile extends AddedFile {
  name: string;
  problem: MediaProblem;
}

/** A clip that waits for its file. */
export interface MissingFile {
  id: string;
  name: string;
  reason: MissingReason;
}

/** Playing and exporting, or a finger that slides through the video. */
type PauseReason = 'busy' | 'moving';

/** iPads and iPhones can run out of memory for a moment, so what failed gets another try. */
const COPY_TRIES = 3;
const TRY_AGAIN_MS = 1_500;

/** People often slide a few times in a row, so background work waits this long after each. */
const AFTER_MOVING_MS = 1_000;

/** Phones can give the same file another size, and then it has to be as long, in ticks, give or take this much. */
const SAME_LENGTH = toTicks(0.1);

interface AddOptions {
  files: AddedFile[];
  /** Someone read that the page could close, and wants to try. */
  allowsRisky?: boolean;
  onAdded: (media: Media) => void;
}

const readSaved = async ({ id, size }: Media): Promise<Blob | MissingReason> => {
  const stored = await loadFile(id);
  return stored?.file ?? (stored?.link ? readLink(stored.link, size) : 'gone');
};

const openFile = (file: Blob): Promise<OpenMedia> => (isPhoto(file) ? openPhoto(file) : openMedia(file));

const openCleanSound = async (sound: Blob): Promise<OpenMedia['cleanAudio']> => (await openMedia(sound).catch(() => null))?.audio ?? undefined;

const openSaved = async ({ copy: small, log, motion, cleanSound, isUnreadable }: Media, file: Blob): Promise<OpenMedia | null> => {
  const open = await openFile(file).catch(() => null);
  if (open) {
    if (isUnreadable) {
      playOnlyCopy(open, file);
    }
    await prepareLog(open, log);
    await learnKind(open);
    open.motion = motion;
    open.cleanAudio = cleanSound && (await openCleanSound(cleanSound));
    const opened = small && (await openMedia(small).catch(() => undefined));
    if (opened) {
      addCopy(open, opened);
    }
  }
  return open;
};

const isSameVideo = async (item: Media, file: File): Promise<boolean> => {
  const open = await openFile(file).catch(() => null);
  const info = open && (await inspectMedia(open).catch(() => null));
  open?.input.dispose();
  return (
    info !== null &&
    info.width === item.width &&
    info.height === item.height &&
    Math.abs(info.duration - item.duration) <= SAME_LENGTH
  );
};

/** The files in a project: read right away, and saved and drawn in the background. */
export const useProjectMedia = (projectId: string) => {
  const [media, setMedia] = useState<Media[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isStorageLow, setIsStorageLow] = useState(false);
  /** Clips whose picture on the timeline is still being made. */
  const [drawingIds, setDrawingIds] = useState<ReadonlySet<string>>(new Set());
  const [missing, setMissing] = useState<MissingFile[]>([]);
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

  /** Keeps something that was worked out from a file, so it's only done once. */
  const improve = useCallback(
    async (id: string, made: Pick<Media, 'motion' | 'cleanSound'>) => {
      const open = openRef.current.get(id);
      if (open && made.motion) {
        open.motion = made.motion;
      }
      if (open && made.cleanSound) {
        open.cleanAudio = await openCleanSound(made.cleanSound);
      }
      // Without room to keep it, it works until the page closes
      await change(id, made).catch(() => undefined);
    },
    [change],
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
          addCopy(open, opened);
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
      setDrawingIds((current) => new Set([...current, id]));
      jobsRef.current = jobsRef.current.then(async () => {
        const open = openRef.current.get(id);
        const item = mediaRef.current.find((current) => current.id === id);
        if (!open || !item || isClosedRef.current) {
          return;
        }
        const seconds = toSeconds(item.duration);
        try {
          if (open.video && !item.strip) {
            await change(id, (await makeStrip(open.video, seconds, turns, open.deep !== undefined || open.log !== undefined)) ?? {});
          }
          if (open.picture && !item.strip) {
            await change(id, (await makePhotoStrip(open.picture)) ?? {});
          }
          if (open.audio && !item.peaks) {
            await change(id, { peaks: await makePeaks(open.audio, seconds, turns) });
          }
          if (open.audio && item.kind === 'music' && !item.beats) {
            await change(id, { beats: await findBeats(open.audio, seconds, turns.wait).catch(() => NO_BEATS) });
          }
        } catch {
          // The clip still works, just without its picture on the timeline
        }
      }).finally(() => {
        setDrawingIds((current) => new Set([...current].filter((other) => other !== id)));
      });
      copy(id);
    },
    [change, copy, turns],
  );

  const getMedia = useCallback(() => mediaRef.current, []);
  const finishSoftCopy = useCallback(
    async (id: string, small: Blob, opened: OpenMedia) => {
      const open = openRef.current.get(id);
      if (!open || isClosedRef.current) {
        opened.input.dispose();
        return;
      }
      addCopy(open, opened);
      // Without room to keep it, it works until the page closes
      await change(id, { copy: small }).catch(() => undefined);
      draw(id);
    },
    [change, draw],
  );
  const { progress: copyProgress, start: startCopies, stop: stopCopies } = useSoftCopies({ getMedia, getOpen, turns, onReady: finishSoftCopy });

  useEffect(() => {
    isClosedRef.current = false;
    const opened = openRef.current;
    const load = async () => {
      const waiting: MissingFile[] = [];
      try {
        const saved = await listMedia(projectId);
        await Promise.all(
          saved.map(async (item, index) => {
            const file = await readSaved(item);
            // Added before the editor knew about log, and then its small pictures have other colors
            if (file instanceof Blob && item.kind === 'video' && item.log === undefined) {
              const log = await findLog(file).catch(() => null);
              saved[index] = log ? { ...item, log, strip: undefined, stripCount: undefined, copy: undefined } : { ...item, log };
              void saveMedia(saved[index]).catch(() => undefined);
            }
            const open = file instanceof Blob ? await openSaved(saved[index], file) : null;
            if (file instanceof Blob && open && item.kind === 'video' && item.camera === undefined) {
              // The browser made these too bright, so what was drawn from them has to be made again
              const isTooBright = open.deep === 'full' && !saved[index].log;
              const camera = await findCameraName(file).catch(() => null);
              saved[index] = { ...saved[index], camera, ...(isTooBright && { strip: undefined, stripCount: undefined, copy: undefined }) };
              open.copy = isTooBright ? undefined : open.copy;
              void saveMedia(saved[index]).catch(() => undefined);
            }
            if (open) {
              opened.set(item.id, open);
            } else {
              waiting.push({ id: item.id, name: item.name, reason: file === 'access' ? 'access' : 'gone' });
            }
          }),
        );
        if (!isClosedRef.current) {
          setMissing(waiting);
          mediaRef.current = saved;
          setMedia(saved);
          saved.forEach(({ id }) => draw(id));
          void startCopies();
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
  }, [draw, projectId, startCopies, updatePause]);

  useEffect(() => {
    if (!isSaving) {
      return;
    }
    const handleBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isSaving]);

  const save = useCallback(async (item: Media, { file, link }: AddedFile) => {
    savesRef.current += 1;
    setIsSaving(true);
    try {
      await turns.wait();
      if (link) {
        holdLink(link);
      }
      // Some browsers can't keep every link
      const isLinked = link !== undefined && (await saveLink(item.id, link).then(() => true, () => false));
      if (!isLinked) {
        await saveFile(item.id, file);
      }
      await saveMedia(mediaRef.current.find(({ id }) => id === item.id) ?? item);
    } catch (error) {
      setIsStorageLow(isStorageFull(error));
    } finally {
      savesRef.current -= 1;
      setIsSaving(savesRef.current > 0);
    }
  }, [turns]);

  /** The file for a clip is here again. */
  const bringBack = useCallback(
    async (item: Media, file: Blob): Promise<boolean> => {
      const open = await openSaved(item, file);
      if (!open) {
        return false;
      }
      openRef.current.get(item.id)?.input.dispose();
      openRef.current.set(item.id, open);
      setMissing((current) => current.filter(({ id }) => id !== item.id));
      // The timeline asks again which files are there
      update({ ...item });
      draw(item.id);
      void startCopies();
      return true;
    },
    [draw, startCopies, update],
  );

  /** Asks the browser to read the originals again. Call it right after a click. */
  const allowAccess = useCallback(async () => {
    const waiting = mediaRef.current.filter(({ id }) => !openRef.current.has(id));
    const stored = await Promise.all(waiting.map(({ id }) => loadFile(id)));
    await askForAccess(compact(stored.map((item) => item?.link)));
    for (const item of waiting) {
      const file = await readSaved(item);
      if (file instanceof Blob) {
        await bringBack(item, file);
      } else {
        setMissing((current) => current.map((other) => (other.id === item.id ? { ...other, reason: file } : other)));
      }
    }
  }, [bringBack]);

  /** Finds which clips these files belong to, and says how many did. */
  const findAgain = useCallback(
    async (files: AddedFile[]): Promise<number> => {
      let found = 0;
      for (const added of files) {
        const { file } = added;
        const waiting = mediaRef.current.filter(({ id }) => !openRef.current.has(id));
        const sameName = waiting.find(({ name }) => name === file.name);
        const exact = waiting.find(({ name, size }) => name === file.name && size === file.size) ?? waiting.find(({ size }) => size === file.size);
        const item = exact ?? (sameName && (await isSameVideo(sameName, file)) ? { ...sameName, size: file.size } : undefined);
        if (item && (await bringBack(item, file))) {
          found += 1;
          void save(item, added);
        }
      }
      return found;
    },
    [bringBack, save],
  );

  const add = useCallback(
    async ({ files, allowsRisky, onAdded }: AddOptions): Promise<FailedFile[]> => {
      const failed: FailedFile[] = [];
      // Cameras number their files, so this is the order they were filmed in
      const sorted = [...files].sort((a, b) => a.file.name.localeCompare(b.file.name, undefined, { numeric: true }));
      setProgress({ done: 0, total: sorted.length });
      void protectStorage();
      for (const [index, added] of sorted.entries()) {
        const { file } = added;
        const known = mediaRef.current.find(({ name, size }) => name === file.name && size === file.size);
        try {
          if (known && (openRef.current.has(known.id) || (await findAgain([added])) > 0)) {
            onAdded(known);
          } else {
            const open = await openFile(file);
            const info = await inspectMedia(open, allowsRisky).catch((error: unknown) => {
              open.input.dispose();
              throw error;
            });
            if (info.isUnreadable) {
              playOnlyCopy(open, file);
            }
            const log = await readLog(open, file);
            await prepareLog(open, log);
            await learnKind(open);
            const camera = info.kind === 'video' ? await findCameraName(file).catch(() => null) : null;
            const item: Media = { id: createId(), projectId, name: file.name, size: file.size, ...info, log, camera };
            openRef.current.set(item.id, open);
            update(item);
            onAdded(item);
            void save(item, added);
            draw(item.id);
            void startCopies();
          }
        } catch (error) {
          failed.push({ ...added, name: file.name, problem: error instanceof MediaError ? error.problem : 'format' });
        }
        setProgress({ done: index + 1, total: sorted.length });
      }
      setProgress(null);
      return failed;
    },
    [draw, findAgain, projectId, save, startCopies, update],
  );

  const byId = useMemo(() => keyBy(media, 'id'), [media]);
  return { media, byId, isLoading, drawingIds, progress, copyProgress, startCopies, stopCopies, isStorageLow, missing, getOpen, improve, add, allowAccess, findAgain, setIsPaused };
};
