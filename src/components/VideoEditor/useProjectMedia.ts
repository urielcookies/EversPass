import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { compact, get, keyBy, omit, pickBy } from 'lodash-es';
import { findCameraName } from '@/lib/videoEditor/cameraName';
import { findLog } from '@/lib/videoEditor/log';
import { createId } from '@/lib/videoEditor/timeline';
import { findBeats, NO_BEATS } from '@/lib/videoEditor/beats';
import { readUnreadable } from '@/lib/videoEditor/frameComposer';
import { learnKind } from '@/lib/videoEditor/lightPreview';
import { isComputer } from '@/lib/videoEditor/limits';
import { askForAccess, holdLink, readSaved, type AddedFile, type MissingReason } from '@/lib/videoEditor/linkedFiles';
import { addCopy, canRead, holdFile, inspectMedia, isPhoto, isSound, makeCopy, makePeaks, makePhotoStrip, makeStrip, MediaError, openMedia, openPhoto, playOnlyCopy, prepareLog, readLog, type HeldFile, type OpenMedia, type Turns } from '@/lib/videoEditor/media';
import { noteError } from '@/lib/report/lastSteps';
import { createPainter } from '@/lib/videoEditor/painter';
import { holdParts, needsReload } from '@/lib/videoEditor/ownParts';
import { clearRemoved, deleteFile, isRemoved, isStorageFull, listMedia, loadFile, protectStorage, saveFile, saveLink, saveMedia, type StoredMedia } from '@/lib/videoEditor/storage';
import { findFilmedAt } from '@/lib/videoEditor/sortMedia';
import { isSongFile, toSeconds, toTicks, type Media, type MediaProblem } from '@/lib/videoEditor/types';
import { useSoftCopies } from './useSoftCopies';

export interface FailedFile extends AddedFile {
  name: string;
  problem: MediaProblem;
  /** It was meant to go on top of the video. */
  isLayer?: boolean;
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

/** Each one that's held open takes some memory. */
const HELD_AT_ONCE = 100;
/** Copying more than this first would take too long to see the clip. */
const COPIED_FIRST_BYTES = 2 ** 30;

/** The longest side of the picture a clip shows until it's ready. Someone can have a hundred of them. */
const STILL_SIDE = isComputer ? 960 : 640;

export interface AddProgress {
  done: number;
  total: number;
  /** Videos and photos that still get a place at the end of the video. */
  coming: number;
}

interface AddOptions {
  files: AddedFile[];
  /** Goes on top of the video, and not at the end. */
  isLayer?: boolean;
  /** Someone read that the page could close, and wants to try. */
  allowsRisky?: boolean;
  /** It was recorded here. */
  isVoice?: boolean;
  /** Nothing goes into the video yet. */
  isForList?: boolean;
  onAdded: (media: Media) => void;
}

const getFolder = ({ folder, folderLink }: AddedFile): Pick<Media, 'folder' | 'folderLink'> => ({ ...(folder && { folder }), ...(folderLink && { folderLink }) });

const openFile = (file: Blob): Promise<OpenMedia> => (isPhoto(file) ? openPhoto(file) : openMedia(file));

const findProblem = async (file: Blob, error: unknown): Promise<MediaProblem> => {
  const cause = error instanceof MediaError ? error.cause : error;
  if ((cause instanceof DOMException && cause.name === 'NotReadableError') || !(await canRead(file))) {
    return 'unread';
  }
  return error instanceof MediaError ? error.problem : 'format';
};

/** Another device could read a clip that this one can't, or the other way around. */
const learnAgain = async (item: Media, file: Blob, allowsRisky = false): Promise<Media> => {
  if (!item.isFromElsewhere) {
    return item;
  }
  const open = await openFile(file);
  try {
    const { isUnreadable } = await inspectMedia(open, allowsRisky);
    // Its folder is on the other device
    return { ...omit(item, ['isFromElsewhere', 'isUnreadable', 'folderLink']), ...(isUnreadable && { isUnreadable }) };
  } finally {
    open.input.dispose();
  }
};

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

/** One picture from the middle of a clip this device can't read. */
const readStill = async (original: NonNullable<OpenMedia['original']>, seconds: number): Promise<ImageBitmap | null> => {
  const [width, height] = await Promise.all([original.track.getDisplayWidth(), original.track.getDisplayHeight()]);
  const scale = Math.min(1, STILL_SIDE / Math.max(width, height));
  const canvas = document.createElement('canvas');
  Object.assign(canvas, { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) });
  const painter = createPainter(canvas, true);
  try {
    const from = seconds / 2;
    let still: ImageBitmap | null = null;
    for await (const picture of readUnreadable(original, canvas, 1, { from, moments: new Float64Array([from]) })) {
      painter.paint(picture, 'fill');
      const made = createImageBitmap(canvas);
      picture.close();
      still?.close();
      still = await made;
    }
    return still;
  } finally {
    painter.dispose();
  }
};

/** Its strip is only that one picture, which was made before the clip was ready. */
const hasOnlyStill = ({ isUnreadable, stripCount, duration }: Media): boolean => isUnreadable === true && stripCount === 1 && toSeconds(duration) > 1;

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
  const [progress, setProgress] = useState<AddProgress | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isStorageLow, setIsStorageLow] = useState(false);
  /** Clips whose picture on the timeline is still being made. */
  const [drawingIds, setDrawingIds] = useState<ReadonlySet<string>>(new Set());
  const [missing, setMissing] = useState<MissingFile[]>([]);
  /** Clips from another device that this one can't read, although their files are here. */
  const [unopened, setUnopened] = useState<FailedFile[]>([]);
  const openRef = useRef(new Map<string, OpenMedia>());
  const mediaRef = useRef<Media[]>([]);
  /** What clips show until they are ready. */
  const stillsRef = useRef(new Map<string, ImageBitmap>());
  const triedStillsRef = useRef(new Set<string>());
  const stillJobRef = useRef<Promise<void> | null>(null);
  const [stillCount, setStillCount] = useState(0);
  const jobsRef = useRef(Promise.resolve());
  const copiesRef = useRef(Promise.resolve());
  const copyRef = useRef<(id: string, tries?: number) => void>(() => undefined);
  const savesRef = useRef(0);
  const isClosedRef = useRef(false);
  /** Files that are used without a copy stay open until the editor closes. */
  const heldRef = useRef<HeldFile[]>([]);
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
  /** For the preview. An export reads the real clip, also when it isn't ready to play. */
  const getShown = useCallback((id: string): OpenMedia | undefined => {
    const open = openRef.current.get(id);
    const picture = open?.video ? undefined : stillsRef.current.get(id);
    return open && picture ? { ...open, picture } : open;
  }, []);

  const update = useCallback((next: Media) => {
    const exists = mediaRef.current.some(({ id }) => id === next.id);
    mediaRef.current = exists ? mediaRef.current.map((item) => (item.id === next.id ? next : item)) : [...mediaRef.current, next];
    setMedia(mediaRef.current);
  }, []);

  const change = useCallback(
    async (id: string, changes: Partial<StoredMedia>) => {
      const find = () => mediaRef.current.find((item) => item.id === id);
      const before = find();
      const held = needsReload && before ? await holdParts(before) : before;
      const current = find();
      if (current && !isClosedRef.current) {
        // Something else could have changed while it was read
        const next = { ...current, ...pickBy(held, (_, key) => get(current, key) === get(before, key)), ...changes };
        update(next);
        await saveMedia(next);
      }
    },
    [update],
  );

  /** Takes a file out of the list, or puts it back. */
  const setIsRemoved = useCallback((id: string, isGone: boolean) => change(id, { isRemoved: isGone || undefined }).catch(() => undefined), [change]);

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
          if (open.video && (!item.strip || hasOnlyStill(item))) {
            await change(id, (await makeStrip(open.video, seconds, turns, open.deep !== undefined || open.log !== undefined)) ?? {});
          }
          if (open.picture && !item.strip) {
            await change(id, (await makePhotoStrip(open.picture)) ?? {});
          }
          if (open.audio && !item.peaks) {
            await change(id, { peaks: await makePeaks(open.audio, seconds, turns) });
          }
          if (open.audio && isSongFile(item) && !item.beats) {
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
  /** A picture of each clip that isn't ready. It takes about a second, and a whole copy can take minutes. */
  const readStills = useCallback((): Promise<void> => {
    const findNext = () =>
      mediaRef.current.find(({ id }) => {
        const open = openRef.current.get(id);
        return open?.original && !open.video && !triedStillsRef.current.has(id);
      });
    const read = async () => {
      for (let item = findNext(); item && !isClosedRef.current; item = findNext()) {
        const { id, duration, strip } = item;
        triedStillsRef.current.add(id);
        try {
          await turns.wait();
          const still = await readStill(openRef.current.get(id)!.original!, toSeconds(duration));
          if (!still || isClosedRef.current) {
            still?.close();
            continue;
          }
          stillsRef.current.set(id, still);
          setStillCount((count) => count + 1);
          if (!strip) {
            await change(id, (await makePhotoStrip(still)) ?? {});
          }
        } catch {
          // The clip stays black until its copy is ready
        }
      }
    };
    stillJobRef.current ??= read().finally(() => {
      stillJobRef.current = null;
    });
    return stillJobRef.current;
  }, [change, turns]);
  const turnsAfterStills = useMemo<Turns>(
    () => ({
      isPaused: turns.isPaused,
      wait: async () => {
        await turns.wait();
        await readStills();
      },
    }),
    [readStills, turns],
  );
  const finishSoftCopy = useCallback(
    async (id: string, small: Blob, opened: OpenMedia) => {
      const open = openRef.current.get(id);
      if (!open || isClosedRef.current) {
        opened.input.dispose();
        return;
      }
      addCopy(open, opened);
      stillsRef.current.get(id)?.close();
      stillsRef.current.delete(id);
      // Without room to keep it, it works until the page closes
      await change(id, { copy: small }).catch(() => undefined);
      draw(id);
    },
    [change, draw],
  );
  const { progress: copyProgress, start: startCopies, stop: stopCopies } = useSoftCopies({ getMedia, getOpen, turns: turnsAfterStills, onReady: finishSoftCopy });

  useEffect(() => {
    isClosedRef.current = false;
    const opened = openRef.current;
    const stills = stillsRef.current;
    const triedStills = triedStillsRef.current;
    const load = async () => {
      const waiting: MissingFile[] = [];
      const unreadable: FailedFile[] = [];
      /** One at a time, because each needs a decoder. */
      let learning = Promise.resolve();
      const learnInTurn = (item: Media, file: Blob): Promise<Media | null> => {
        const learned = learning.then(() => learnAgain(item, file)).catch(async (error: unknown) => {
          unreadable.push({ file: file instanceof File ? file : new File([file], item.name), name: item.name, problem: await findProblem(file, error) });
          return null;
        });
        learning = learned.then(() => undefined);
        return learned;
      };
      try {
        const listed = await listMedia(projectId);
        // The page could have closed before what was removed was gone
        const saved = listed.some(isRemoved)
          ? await clearRemoved(projectId).then(
              () => listMedia(projectId),
              () => listed,
            )
          : listed;
        const saveAgain = async (index: number) => {
          saved[index] = await holdParts(saved[index]);
          void saveMedia(saved[index]).catch(() => undefined);
        };
        await Promise.all(
          saved.map(async (item, index) => {
            const file = await readSaved(item);
            if (file instanceof Blob && item.isFromElsewhere) {
              const learned = await learnInTurn(item, file);
              if (!learned) {
                return;
              }
              saved[index] = learned;
              await saveAgain(index);
            }
            // Added before the editor knew about log, and then its small pictures have other colors
            if (file instanceof Blob && item.kind === 'video' && item.log === undefined) {
              const log = await findLog(file).catch(() => null);
              saved[index] = log ? { ...saved[index], log, strip: undefined, stripCount: undefined, copy: undefined } : { ...saved[index], log };
              await saveAgain(index);
            }
            const open = file instanceof Blob ? await openSaved(saved[index], file) : null;
            if (file instanceof Blob && open && item.kind === 'video' && item.camera === undefined) {
              // The browser made these too bright, so what was drawn from them has to be made again
              const isTooBright = open.deep === 'full' && !saved[index].log;
              const camera = await findCameraName(file).catch(() => null);
              saved[index] = { ...saved[index], camera, ...(isTooBright && { strip: undefined, stripCount: undefined, copy: undefined }) };
              open.copy = isTooBright ? undefined : open.copy;
              await saveAgain(index);
            }
            // Added before the list could be sorted
            if (file instanceof Blob && open && item.filmedAt === undefined) {
              saved[index] = { ...saved[index], filmedAt: await findFilmedAt(open, file) };
              await saveAgain(index);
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
          setUnopened(unreadable);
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
      stills.forEach((still) => still.close());
      stills.clear();
      triedStills.clear();
      heldRef.current.forEach(({ letGo }) => letGo());
      heldRef.current = [];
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

  const save = useCallback(async (item: Media, { file, link, folderLink }: AddedFile) => {
    savesRef.current += 1;
    setIsSaving(true);
    try {
      await turns.wait();
      if (link) {
        [link, ...compact([folderLink])].forEach(holdLink);
      }
      // Some browsers can't keep every link
      const isLinked = link !== undefined && (await saveLink(item.id, link).then(() => true, () => false));
      if (!isLinked) {
        await saveFile(item.id, file);
      }
      const current = mediaRef.current.find(({ id }) => id === item.id) ?? item;
      // A browser that can't keep the link to a file can't keep the one to its folder either
      await saveMedia(isLinked ? current : omit(current, 'folderLink'));
    } catch (error) {
      setIsStorageLow(isStorageFull(error));
    } finally {
      savesRef.current -= 1;
      setIsSaving(savesRef.current > 0);
    }
  }, [turns]);

  /** The clip's own copy, or null when this browser can't keep one. */
  const keep = useCallback(async (id: string, file: File): Promise<Blob | null> => {
    savesRef.current += 1;
    setIsSaving(true);
    try {
      await saveFile(id, file);
      return (await loadFile(id))?.file ?? null;
    } catch (error) {
      if (isStorageFull(error) || (await canRead(file))) {
        return null;
      }
      throw new MediaError('unread', error);
    } finally {
      savesRef.current -= 1;
      setIsSaving(savesRef.current > 0);
    }
  }, []);

  /** The file for a clip is here again. */
  const bringBack = useCallback(
    async (known: Media, file: Blob, allowsRisky?: boolean): Promise<boolean> => {
      let item = known;
      try {
        item = await holdParts(await learnAgain(known, file, allowsRisky));
      } catch (error) {
        // It's the right file, so asking for it again wouldn't help
        const problem = await findProblem(file, error);
        setMissing((current) => current.filter(({ id }) => id !== known.id));
        setUnopened((current) => [...current, { file: file instanceof File ? file : new File([file], known.name), name: known.name, problem }]);
        return true;
      }
      const open = await openSaved(item, file);
      if (!open) {
        return false;
      }
      openRef.current.get(item.id)?.input.dispose();
      openRef.current.set(item.id, open);
      setMissing((current) => current.filter(({ id }) => id !== item.id));
      // The timeline asks again which files are there
      update({ ...item, filmedAt: item.filmedAt ?? (await findFilmedAt(open, file)) });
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
    // One question for a folder opens every file in it
    const folders = waiting.map(({ folderLink }) => folderLink).filter((link) => link instanceof FileSystemDirectoryHandle);
    await askForAccess(compact([...folders, ...stored.map((item) => item?.link)]));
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
    async (files: AddedFile[], allowsRisky?: boolean): Promise<number> => {
      let found = 0;
      const all = await Promise.all(files.map(async (added) => ({ held: await holdFile(added.file), added })));
      for (const { held, added } of all) {
        const { file } = held;
        const waiting = mediaRef.current.filter(({ id }) => !openRef.current.has(id));
        const sameName = waiting.find(({ name }) => name === file.name);
        const exact = waiting.find(({ name, size }) => name === file.name && size === file.size) ?? waiting.find(({ size }) => size === file.size);
        const known = exact ?? (sameName && (await isSameVideo(sameName, file)) ? { ...sameName, size: file.size } : undefined);
        const item = known && { ...known, ...getFolder(added), ...(known.folder && { folder: known.folder }) };
        if (item && (await bringBack(item, file, allowsRisky))) {
          found += 1;
          heldRef.current.push(held);
          void save(item, { ...added, file });
        } else {
          held.letGo();
        }
      }
      return found;
    },
    [bringBack, save],
  );

  const add = useCallback(
    async ({ files, isLayer, allowsRisky, isVoice, isForList, onAdded }: AddOptions): Promise<FailedFile[]> => {
      const failed: FailedFile[] = [];
      // Cameras number their files, so this is the order they were filmed in
      const compare = (a = '', b = '') => a.localeCompare(b, undefined, { numeric: true });
      const sorted = [...files].sort((a, b) => compare(a.folder, b.folder) || compare(a.file.name, b.file.name));
      const showProgress = (done: number) =>
        setProgress({ done, total: sorted.length, coming: isLayer || isForList ? 0 : sorted.slice(done).filter(({ file }) => !isSound(file)).length });
      const readAbout = async (id: string, open: OpenMedia, file: Blob, name: string): Promise<Media> => {
        const info = await inspectMedia(open, allowsRisky);
        if (info.isUnreadable) {
          playOnlyCopy(open, file);
        }
        const log = await readLog(open, file);
        await prepareLog(open, log);
        await learnKind(open);
        const camera = info.kind === 'video' ? await findCameraName(file).catch(() => null) : null;
        const filmedAt = await findFilmedAt(open, file);
        return { id, projectId, name, size: file.size, ...info, log, camera, filmedAt, ...(isVoice && { isVoice }) };
      };
      /** Says whether the clip has a copy now, so the file isn't needed anymore. */
      const addOne = async (added: AddedFile): Promise<boolean> => {
        const { file } = added;
        const known = mediaRef.current.find(({ name, size }) => name === file.name && size === file.size);
        if (known && (openRef.current.has(known.id) || (await findAgain([added], allowsRisky)) > 0)) {
          if (isRemoved(known)) {
            await setIsRemoved(known.id, false);
          }
          if (added.folder && !known.folder) {
            await change(known.id, getFolder(added)).catch(() => undefined);
          }
          if (openRef.current.has(known.id)) {
            onAdded(known);
          }
          return true;
        }
        const id = createId();
        // With its own copy, a clip doesn't depend on what the device does with the original
        const copied = added.link || file.size > COPIED_FIRST_BYTES ? null : await keep(id, file);
        const source = copied ?? file;
        let open: OpenMedia | undefined;
        try {
          open = await openFile(source);
          const item = { ...(await readAbout(id, open, source, file.name)), ...getFolder(added) };
          openRef.current.set(id, open);
          update(item);
          onAdded(item);
          void (copied ? saveMedia(item).catch(() => undefined) : save(item, added));
        } catch (error) {
          open?.input.dispose();
          if (copied) {
            await deleteFile(id).catch(() => undefined);
          }
          throw error;
        }
        draw(id);
        void startCopies();
        return copied !== null;
      };
      const holding = new Map<AddedFile, Promise<HeldFile>>();
      const holdNext = (from: number) =>
        sorted
          .slice(from, from + HELD_AT_ONCE)
          .filter((added) => !added.link && !holding.has(added))
          .forEach((added) => holding.set(added, holdFile(added.file)));
      showProgress(0);
      void protectStorage();
      for (const [index, added] of sorted.entries()) {
        holdNext(index);
        const held = await holding.get(added);
        const file = held?.file ?? added.file;
        try {
          const hasCopy = await addOne({ ...added, file });
          if (held && !hasCopy) {
            heldRef.current.push(held);
          } else {
            held?.letGo();
          }
        } catch (error) {
          noteError(error instanceof MediaError ? (error.cause ?? error) : error);
          failed.push({ ...added, file, name: file.name, problem: await findProblem(file, error), isLayer });
          held?.letGo();
        }
        showProgress(index + 1);
      }
      setProgress(null);
      return failed;
    },
    [change, draw, findAgain, keep, projectId, save, setIsRemoved, startCopies, update],
  );

  const byId = useMemo(() => keyBy(media, 'id'), [media]);
  return { media, byId, isLoading, drawingIds, progress, copyProgress, startCopies, stopCopies, isStorageLow, missing, unopened, getOpen, getShown, stillCount, improve, setIsRemoved, add, allowAccess, findAgain, setIsPaused };
};
