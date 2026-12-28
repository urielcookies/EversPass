import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent, type MouseEvent, type RefObject } from 'react';
import {
  ArrowLeft,
  Captions,
  Copy,
  Drum,
  FolderOpen,
  Layers,
  Magnet,
  Mic,
  Pause,
  Play,
  Plus,
  RectangleHorizontal,
  Redo2,
  Scissors,
  Snowflake,
  Sticker,
  Sparkles,
  SquareSplitHorizontal,
  Trash2,
  Type,
  Undo2,
  Upload,
  X,
  Zap,
  ZoomIn,
  ZoomOut,
  type LucideIcon,
} from 'lucide-react';
import { compact, partition, sumBy } from 'lodash-es';
import { useStore } from '@nanostores/react';
import EditorDialog from '@/components/Editor/EditorDialog';
import { DropIn } from '@/components/Editor/MotionParts';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { fillCuts, getBeatMarks, matchCuts, snapTaps, type BeatMark, type Pace } from '@/lib/videoEditor/beatCuts';
import { checkColors } from '@/lib/videoEditor/colorCheck';
import { $editorMode } from '@/lib/videoEditor/editorMode';
import { canLink, pickLinkedFiles, readDroppedFiles, type AddedFile, type FileKind } from '@/lib/videoEditor/linkedFiles';
import { isSound, MEDIA_ACCEPT } from '@/lib/videoEditor/media';
import { getLayerSize, isOnLayer } from '@/lib/videoEditor/layerBox';
import { createPainter } from '@/lib/videoEditor/painter';
import { savesPower } from '@/lib/videoEditor/powerSaving';
import { arrive, GLIDE } from '@/lib/motion';
import { prefersLessMotion } from '@/lib/preferences';
import { changeAt, holdAt } from '@/lib/videoEditor/moves';
import { Player } from '@/lib/videoEditor/player';
import { getLayersAt, getZoom } from '@/lib/videoEditor/scene';
import { closeMeter } from '@/lib/videoEditor/autoColor';
import { addReportDetails } from '@/lib/report/describeDevice';
import { noteStep } from '@/lib/report/lastSteps';
import { describeClips } from '@/lib/videoEditor/describeClips';
import { $preview } from '@/lib/videoEditor/lightPreview';
import { withoutColors } from '@/lib/videoEditor/looks';
import { $luts } from '@/lib/videoEditor/luts';
import { findStripCell } from '@/lib/videoEditor/strips';
import { deleteProject, getFreeSpace, updateProject } from '@/lib/videoEditor/storage';
import {
  addLayer,
  addMedia,
  addVoice,
  canSplit,
  createReel,
  changeClip,
  duplicateClip,
  freezeFrame,
  getLength,
  getSources,
  getTrack,
  getVideoClipAt,
  getVideoClips,
  hasOnlyWholeClips,
  removeClips,
  removeVideos,
  setShape,
  setVideos,
  silence,
  splitClip,
  updateClip,
  VIDEO_TRACK_ID,
  type VideoPart,
} from '@/lib/videoEditor/timeline';
import { isSongFile, SHAPE_RATIOS, TICKS_PER_SECOND, toSeconds, type Clip, type Media, type Timeline, type VideoProject } from '@/lib/videoEditor/types';
import { cn } from '@/lib/utils';
import BeatDialog from './BeatDialog';
import ExportDialog from './ExportDialog';
import ClipsLoading from './ClipsLoading';
import FailedFiles from './FailedFiles';
import { formatTime } from './formatTime';
import FrameBox from './FrameBox';
import Inspector from './Inspector';
import { LandscapePanel, LandscapeTabs } from './LandscapeTools';
import LayerBox from './LayerBox';
import { AtRedLine, PathDrawer } from './MoveTools';
import MediaDialog from './MediaDialog';
import MediaPanel, { MediaList } from './MediaPanel';
import MissingClips from './MissingClips';
import ModeSwitch from './ModeSwitch';
import QuickPick from './QuickPick';
import RecordVoice from './RecordVoice';
import ShapePicker from './ShapePicker';
import SpaceDialog from './SpaceDialog';
import TapCuts from './TapCuts';
import TimelineView, { type TimelineHandle } from './Timeline';
import ToolTabs from './ToolTabs';
import { useEditTools } from './useEditTools';
import { useMediaQuery } from './useMediaQuery';
import { useProjectMedia, type FailedFile } from './useProjectMedia';
import { useTimelineHistory } from './useTimelineHistory';
import { growFrom, tellWhenPainted } from './videoMotion';

interface EditorScreenProps {
  project: VideoProject;
  /** Where its picture was in the list. */
  from: DOMRect | null;
  /** Right away, while saving can take a moment. */
  onChange: (id: string, changes: Partial<VideoProject>) => void;
  /** Something could close the page, so it shouldn't open this video again by itself. */
  onRisk: () => void;
  onClose: () => void;
  /** Leaves like the arrow does, for the phone's back button. */
  leaveRef: RefObject<(() => void) | null>;
}

const SAVE_DELAY_MS = 400;
const COVER_DELAY_MS = 4_000;
const MESSAGE_MS = 4_000;
/** Longer messages stay longer, for each letter. */
const LETTER_MS = 65;
/** Lets a clip that was just opened or stopped finish its work first. */
const REST_MS = 900;
const LONGEST_COVER_MS = 2_500;
/** The preview stays light. Exporting uses every pixel. */
const LONGEST_PREVIEW_SIDE = 1280;
const THUMBNAIL_WIDTH = 480;

/** How long a frozen picture stays at first. */
const FREEZE_DURATION = 2 * TICKS_PER_SECOND;
const NO_MARKS: BeatMark[] = [];
/** A phone that is held sideways, and not a computer with a low window. */
const SIDEWAYS = '(orientation: landscape) and (max-height: 500px) and (min-width: 540px) and (pointer: coarse)';

/** What someone chooses files for. */
type FilePurpose = 'add' | 'song' | 'layer' | 'missing';

const isTyping = (target: EventTarget | null): boolean =>
  target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && target.type !== 'range');

const makeThumbnail = (canvas: HTMLCanvasElement): Promise<Blob | null> => {
  const small = document.createElement('canvas');
  small.width = THUMBNAIL_WIDTH;
  small.height = Math.round((THUMBNAIL_WIDTH * canvas.height) / canvas.width);
  small.getContext('2d')?.drawImage(canvas, 0, 0, small.width, small.height);
  return new Promise((resolve) => small.toBlob(resolve, 'image/jpeg', 0.75));
};

/** Takes over the bottom of the screen, and plays something of its own instead of the video. */
interface OpenTool {
  name: 'pick' | 'tap' | 'voice';
  timeline: Timeline;
  /** What it can fill the video with. */
  sources: VideoPart[];
}

const EditorScreen = ({ project, from, onChange, onRisk, onClose, leaveRef }: EditorScreenProps) => {
  const { t } = usePageText();
  const isSideways = useMediaQuery(SIDEWAYS);
  const isNarrow = useMediaQuery('(max-width: 899px)');
  const isCompact = isNarrow || isSideways;
  const { timeline, canUndo, canRedo, change, endStep, undo, redo } = useTimelineHistory(project.timeline);
  const { media, byId, isLoading, drawingIds, progress, copyProgress, startCopies, stopCopies, isStorageLow, missing, getOpen, improve, add, allowAccess, findAgain, setIsPaused } = useProjectMedia(project.id);
  /** These are filmed to be colored, which takes every control. */
  const needsPro = media.some(({ isUnreadable }) => isUnreadable);
  // Sideways there's room for every control, but not for a choice
  const isSimple = useStore($editorMode) === 'simple' && !needsPro && !isSideways;
  const [name, setName] = useState(project.name);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [player, setPlayer] = useState<Player | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isSnapping, setIsSnapping] = useState(true);
  const [isPickingShape, setIsPickingShape] = useState(false);
  const [isExportOpen, setIsExportOpen] = useState(false);
  /** Something reads whole clips, so background work waits. */
  const [isImproving, setIsImproving] = useState(false);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [failed, setFailed] = useState<FailedFile[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [isFindingOpen, setIsFindingOpen] = useState(false);
  const [hasWrongFiles, setHasWrongFiles] = useState(false);
  const [isBeatOpen, setIsBeatOpen] = useState(false);
  const [isMediaOpen, setIsMediaOpen] = useState(false);
  /** What is on its way from the list to the timeline. */
  const [dragged, setDragged] = useState<Media | null>(null);
  const [isComparing, setIsComparing] = useState(false);
  const [tool, setTool] = useState<OpenTool | null>(null);
  /** Clips that need more room than there is. */
  const [tooLarge, setTooLarge] = useState<{ files: AddedFile[]; isLayer: boolean; isSong: boolean; needed: number; free: number } | null>(null);

  /** Its picture from the list stays over the preview until that has one of its own. */
  const [cover, setCover] = useState<string | null>(null);
  const [isCovered, setIsCovered] = useState(project.thumbnail !== undefined);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  /** Until then, a picture of the preview would be black. */
  const hasPaintedRef = useRef(false);
  const isLoadingRef = useRef(isLoading);
  isLoadingRef.current = isLoading;
  const stageRef = useRef<HTMLDivElement>(null);
  const clockRef = useRef<HTMLSpanElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const timelineViewRef = useRef<TimelineHandle>(null);
  const timeListenersRef = useRef(new Set<(time: number) => void>());
  const byIdRef = useRef(byId);
  byIdRef.current = byId;
  const timelineRef = useRef(timeline);
  timelineRef.current = timeline;

  const selected = timeline.clips.find(({ id }) => id === selectedId);
  const length = getLength(timeline);
  const isEmpty = timeline.clips.length === 0;
  const ratio = SHAPE_RATIOS[timeline.shape];
  /** Files that were added but aren't used don't have to be found. */
  const waiting = missing.filter(({ id }) => timeline.clips.some(({ mediaId }) => mediaId === id));
  const needsAccess = waiting.some(({ reason }) => reason === 'access');

  const getCanvas = useCallback(() => canvasRef.current, []);
  const subscribeTime = useCallback((onTime: (time: number) => void) => {
    timeListenersRef.current.add(onTime);
    return () => {
      timeListenersRef.current.delete(onTime);
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }
    try {
      const created = new Player(tellWhenPainted(createPainter(canvas), () => {
        if (!isLoadingRef.current) {
          hasPaintedRef.current = true;
          setIsCovered(false);
        }
      }), getOpen, timelineRef.current, {
        onTime: (time) => {
          if (clockRef.current) {
            clockRef.current.textContent = formatTime(time, true);
          }
          timeListenersRef.current.forEach((listener) => listener(time));
        },
        onPlayingChange: setIsPlaying,
        onMovingChange: (isMoving) => setIsPaused('moving', isMoving),
        findCell: (mediaId, seconds) => {
          const item = byIdRef.current[mediaId];
          return item ? findStripCell(item, seconds, toSeconds(item.duration)) : null;
        },
        onHeavy: (hasCopy) => {
          noteStep('switched to a lighter copy');
          setMessage(
            hasCopy
              ? 'This clip is heavy for this device, so a lighter copy plays here. Your finished video stays sharp.'
              : 'This clip is heavy for this device. It plays better in a moment, when its lighter copy is ready.',
          );
        },
      });
      setPlayer(created);
      return () => created.dispose();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'The video preview could not start.');
    }
  }, [getOpen, setIsPaused]);

  // Otherwise people would think the editor is slow
  const knowsPowerRef = useRef(false);
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;
  useEffect(() => {
    if (knowsPowerRef.current || isPlaying || isLoading || isEmpty || progress) {
      return;
    }
    const timer = window.setTimeout(async () => {
      if ((await savesPower(() => !isPlayingRef.current)) && !knowsPowerRef.current) {
        knowsPowerRef.current = true;
        setMessage('Your device is saving power, so the preview is less smooth. Plug it in or turn off power saving. Your finished video is not affected.');
      }
    }, REST_MS);
    return () => window.clearTimeout(timer);
  }, [isEmpty, isLoading, isPlaying, progress]);

  useEffect(() => {
    if (isPlaying) {
      noteStep('played');
    }
  }, [isPlaying]);
  useEffect(() => setIsPaused('busy', isPlaying || isExportOpen || isImproving), [isExportOpen, isImproving, isPlaying, setIsPaused]);
  const beatMarks = useMemo(() => getBeatMarks(timeline, byId), [byId, timeline]);
  const shown = useMemo(() => tool?.timeline ?? (isComparing ? withoutColors(timeline) : timeline), [isComparing, timeline, tool]);
  useEffect(() => player?.setTimeline(shown), [player, shown]);
  // Tables are read from storage, which can be after the first picture
  useEffect(() => $luts.listen(() => player?.redraw()), [player]);
  useEffect(() => closeMeter, []);
  useEffect(() => addReportDetails(() => describeClips(compact(byIdRef.current ? Object.keys(byIdRef.current).map(getOpen) : []))), [getOpen]);
  // What waits at the red line was made the other way
  useEffect(() => $preview.listen(() => player?.refresh()), [player]);
  const lastToolRef = useRef(tool);
  useEffect(() => {
    const last = lastToolRef.current;
    lastToolRef.current = tool;
    // Talking happens at the red line, so it stays there
    if (last !== tool && (tool ?? last)?.name !== 'voice') {
      player?.seek(0);
    }
  }, [player, tool]);
  useEffect(() => {
    if (!isLoading) {
      player?.redraw();
    }
  }, [isLoading, player]);
  /** Clips that got their copy, which could be the one that shows. */
  const readyCount = media.filter(({ isUnreadable, copy }) => isUnreadable && copy).length;
  useEffect(() => {
    if (readyCount > 0 && !isPlayingRef.current) {
      player?.redraw();
    }
  }, [player, readyCount]);

  // Every layout has a clock of its own, which starts at zero
  useLayoutEffect(() => {
    if (clockRef.current && player) {
      clockRef.current.textContent = formatTime(player.getTime(), true);
    }
  }, [isCompact, isSideways, isSimple, player]);

  useEffect(() => {
    if (!isLoading && needsAccess) {
      setIsFindingOpen(true);
    }
  }, [isLoading, needsAccess]);

  useLayoutEffect(() => {
    const stage = stageRef.current;
    const canvas = canvasRef.current;
    if (!stage || !canvas) {
      return;
    }
    const fit = () => {
      const width = Math.max(1, Math.min(stage.clientWidth, stage.clientHeight * ratio));
      const height = width / ratio;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      const density = Math.min(window.devicePixelRatio || 1, LONGEST_PREVIEW_SIDE / Math.max(width, height));
      const next = { width: Math.round(width * density), height: Math.round(height * density) };
      if (canvas.width !== next.width || canvas.height !== next.height) {
        Object.assign(canvas, next);
        player?.redraw();
      }
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [player, ratio]);

  useLayoutEffect(() => {
    if (!project.thumbnail) {
      return;
    }
    const address = URL.createObjectURL(project.thumbnail);
    setCover(address);
    return () => URL.revokeObjectURL(address);
  }, [project.thumbnail]);

  // A video whose clips can't be drawn doesn't keep its cover forever
  useEffect(() => {
    if (isLoading || !isCovered) {
      return;
    }
    const timer = window.setTimeout(() => setIsCovered(false), LONGEST_COVER_MS);
    return () => window.clearTimeout(timer);
  }, [isCovered, isLoading]);

  const fromRef = useRef(from);
  useLayoutEffect(() => {
    if (frameRef.current) {
      return growFrom(frameRef.current, fromRef.current);
    }
  }, []);

  // The preview grows and shrinks into its new shape
  const lastSizeRef = useRef<{ ratio: number; width: string; height: string } | null>(null);
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const last = lastSizeRef.current;
    if (!canvas) {
      return;
    }
    const { width, height } = canvas.style;
    lastSizeRef.current = { ratio, width, height };
    if (last && last.ratio !== ratio && !prefersLessMotion()) {
      canvas.animate(
        [
          { width: last.width, height: last.height, objectFit: 'cover' },
          { width, height, objectFit: 'cover' },
        ],
        { duration: 420, easing: GLIDE },
      );
    }
  }, [ratio]);

  // The simple mode has no list to come back to
  useEffect(() => {
    if (isSimple) {
      setIsMediaOpen(false);
    }
  }, [isSimple]);

  const lastModeRef = useRef(isSimple);
  useLayoutEffect(() => {
    if (lastModeRef.current !== isSimple) {
      lastModeRef.current = isSimple;
      arrive(barRef.current?.firstElementChild, { opacity: 0, transform: 'translateY(12px)' });
    }
  }, [isSimple]);

  // Saves by itself shortly after every change
  const pendingRef = useRef<Partial<VideoProject> | null>(null);
  const saveTimerRef = useRef<number | undefined>(undefined);
  const savedRef = useRef({ timeline: project.timeline, name: project.name });

  const flushSave = useCallback(async () => {
    window.clearTimeout(saveTimerRef.current);
    const pending = pendingRef.current;
    pendingRef.current = null;
    if (!pending) {
      return;
    }
    try {
      await updateProject(project.id, pending);
    } catch {
      setMessage("Your latest changes couldn't be saved in this browser.");
    }
  }, [project.id]);

  useEffect(() => {
    if (savedRef.current.timeline === timeline && savedRef.current.name === name) {
      return;
    }
    savedRef.current = { timeline, name };
    pendingRef.current = { timeline, name };
    onChange(project.id, { timeline, name });
    window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => void flushSave(), SAVE_DELAY_MS);
  }, [flushSave, name, onChange, project.id, timeline]);

  useEffect(() => {
    const save = () => void flushSave();
    window.addEventListener('pagehide', save);
    document.addEventListener('visibilitychange', save);
    return () => {
      window.removeEventListener('pagehide', save);
      document.removeEventListener('visibilitychange', save);
      save();
    };
  }, [flushSave]);

  // Someone can close the browser without leaving the video first
  const needsCover = !project.thumbnail && !isEmpty && !isPlaying && !tool;
  useEffect(() => {
    if (!needsCover || !player) {
      return;
    }
    const timer = window.setTimeout(async () => {
      const canvas = canvasRef.current;
      const thumbnail = canvas && (await makeThumbnail(canvas).catch(() => null));
      if (thumbnail) {
        await updateProject(project.id, { thumbnail }).catch(() => undefined);
      }
    }, COVER_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [needsCover, player, project.id]);

  // Some browsers mix up colors, which is known a moment after the first picture
  useEffect(() => {
    void checkColors().then((isMixedUp) => {
      if (isMixedUp) {
        player?.redraw();
      }
    });
  }, [player]);

  const close = async () => {
    player?.pause();
    if (isEmpty && !isLoading && media.length === 0) {
      // Nothing was ever added, so there's nothing to keep
      pendingRef.current = null;
      await deleteProject(project.id).catch(() => undefined);
      onClose();
      return;
    }
    // Leaving doesn't wait for any of this, because it can take seconds with large clips
    void flushSave();
    const canvas = canvasRef.current;
    const making = canvas && !isEmpty && hasPaintedRef.current ? makeThumbnail(canvas).catch(() => null) : null;
    onClose();
    const thumbnail = await making;
    if (thumbnail) {
      onChange(project.id, { thumbnail });
      await updateProject(project.id, { thumbnail }).catch(() => undefined);
    }
  };
  useEffect(() => {
    leaveRef.current = () => void close();
    return () => {
      leaveRef.current = null;
    };
  });

  useEffect(() => {
    if (isStorageLow) {
      setMessage("This device is out of space, so new clips won't be here after you leave.");
    }
  }, [isStorageLow]);

  useEffect(() => {
    if (!message) {
      return;
    }
    const timer = window.setTimeout(() => setMessage(null), Math.max(MESSAGE_MS, message.length * LETTER_MS));
    return () => window.clearTimeout(timer);
  }, [message]);

  /** Puts something from the project on the timeline, and says where the next one goes. */
  const place = (item: Media, time: number, group: string | null): number => {
    const result = addMedia(timelineRef.current, [item], time);
    timelineRef.current = result.timeline;
    change(() => result.timeline, group);
    const clip = result.timeline.clips.find(({ id }) => id === result.ids[0]);
    return item.kind !== 'music' && clip ? clip.start + clip.duration : time;
  };

  /** New clips go to the end, because landing in the middle of a video surprises everyone. Songs start at the red line, except the first one. */
  const getPlace = (kind: Media['kind']): number => {
    const time = player?.getTime() ?? 0;
    if (kind === 'music') {
      return timelineRef.current.tracks.length > 0 && timelineRef.current.clips.some(({ mediaId }) => isSongFile(byId[mediaId])) ? time : 0;
    }
    return getLength(timelineRef.current);
  };

  const addFiles = async (all: AddedFile[], { allowsRisky = false, isLayer = false, isSong = false, isSure = false } = {}) => {
    const [tables, files] = partition(all, ({ file }) => /\.cube$/i.test(file.name));
    if (tables.length > 0) {
      const added = await editTools.color.addLutFiles(tables.map(({ file }) => file));
      if (added.length > 0) {
        setMessage('Your LUTs are in Color now.');
      }
    }
    if (files.length === 0 || progress) {
      return;
    }
    // Linked files stay where they are, and take no room
    const needed = sumBy(files, ({ file, link }) => (link ? 0 : file.size));
    const free = needed > 0 && !isSure ? await getFreeSpace() : null;
    if (free !== null && needed > free) {
      setTooLarge({ files, isLayer, isSong, needed, free });
      return;
    }
    player?.pause();
    // In the pro mode they wait in the list, and someone decides where they go
    if (!isSimple && !isLayer && !isSong) {
      noteStep('added clips');
      setIsMediaOpen(isCompact);
      const hadFiles = media.length > 0;
      const problems = await add({ files, allowsRisky, onAdded: () => undefined });
      setFailed(problems);
      if (!isCompact && !hadFiles && problems.length < files.length) {
        setMessage('Your files are in the list. Click one to add it, or drag it to the timeline.');
      }
      return;
    }
    const group = `add-${Date.now()}`;
    let videoTime = getPlace('video');
    const firstNew = videoTime;
    const musicTime = getPlace('music');
    const wasEmpty = timelineRef.current.clips.length === 0;
    noteStep('added clips');
    const timeBefore = player?.getTime() ?? 0;
    const goesToEnd = !wasEmpty && !isLayer && files.some(({ file }) => !isSound(file));
    if (goesToEnd) {
      // The clips that are coming show up there
      player?.seek(firstNew);
    }
    const problems = await add({
      files,
      isLayer,
      allowsRisky,
      onAdded: (item) => {
        if (isLayer && item.kind !== 'music') {
          const result = addLayer(timelineRef.current, item, player?.getTime() ?? 0);
          timelineRef.current = result.timeline;
          change(() => result.timeline, group);
          setSelectedId(result.newId);
        } else if (item.kind !== 'music') {
          videoTime = place(item, videoTime, group);
        } else {
          place(item, musicTime, group);
        }
      },
    });
    endStep();
    setFailed(problems);
    if (wasEmpty) {
      timelineViewRef.current?.fit();
    } else if (goesToEnd) {
      player?.seek(videoTime > firstNew ? firstNew : timeBefore);
    }
  };

  const find = async (files: AddedFile[]) => {
    if (files.length > 0) {
      setHasWrongFiles((await findAgain(files)) < files.length);
    }
  };
  const purposeRef = useRef<FilePurpose>('add');
  const receiveFiles = (files: AddedFile[]) => (purposeRef.current === 'missing' ? find(files) : addFiles(files, { isLayer: purposeRef.current === 'layer', isSong: purposeRef.current === 'song' }));

  const usedIds = useMemo(() => new Set(timeline.clips.map(({ mediaId }) => mediaId)), [timeline.clips]);
  /** Files are here, but nobody put one in the video yet. */
  const hasOnlyList = isEmpty && !isSimple && media.length > 0;

  /** Puts files from the list into the video: songs at the red line, and everything else at the end. */
  const putInVideo = (items: Media[]) => {
    const [first] = items;
    if (!first) {
      return;
    }
    if (first.kind !== 'music' && getTrack(timelineRef.current, VIDEO_TRACK_ID)?.isLocked) {
      setMessage('That track is locked.');
      return;
    }
    const time = getPlace(first.kind);
    const wasEmpty = timelineRef.current.clips.length === 0;
    const result = addMedia(timelineRef.current, items, time);
    timelineRef.current = result.timeline;
    change(() => result.timeline);
    if (first.kind !== 'music') {
      player?.seek(time);
    }
    if (wasEmpty) {
      requestAnimationFrame(() => timelineViewRef.current?.fit());
    }
  };

  const dropMedia = (next: Timeline, start: number, newId: string) => {
    const wasEmpty = timelineRef.current.clips.length === 0;
    setDragged(null);
    change(() => next);
    setSelectedId(newId);
    player?.seek(start);
    if (wasEmpty) {
      requestAnimationFrame(() => timelineViewRef.current?.fit());
    }
  };

  /** For new clips, or for the ones that are missing. */
  const chooseFiles = async (kinds: FileKind[], purpose: FilePurpose = 'add') => {
    purposeRef.current = purpose;
    const files = canLink ? await pickLinkedFiles(kinds, t('Videos, photos and audio')) : null;
    if (files) {
      await receiveFiles(files);
    } else if (fileInputRef.current) {
      fileInputRef.current.accept = kinds.length > 2 ? MEDIA_ACCEPT : kinds.map((kind) => `${kind}/*`).join();
      fileInputRef.current.click();
    }
  };

  const handleFiles = (event: ChangeEvent<HTMLInputElement>) => {
    const files = [...(event.target.files ?? [])].map((file) => ({ file }));
    event.target.value = '';
    void receiveFiles(files);
  };

  const handleDrop = (event: DragEvent) => {
    event.preventDefault();
    setIsDraggingFiles(false);
    void readDroppedFiles(event.dataTransfer).then((files) => addFiles(files));
  };

  const split = () => {
    const time = player?.getTime() ?? 0;
    const isUnder = (clip: typeof selected) => clip && time > clip.start && time < clip.start + clip.duration;
    const target = isUnder(selected) ? selected : getVideoClipAt(timeline, time);
    if (!target) {
      setMessage('Move the red line over a clip to split it.');
      return;
    }
    if (getTrack(timeline, target.trackId)?.isLocked) {
      setMessage('That track is locked.');
      return;
    }
    const result = canSplit(target, time) ? splitClip(timeline, target.id, time) : null;
    if (!result) {
      setMessage("That's too close to the edge of the clip.");
      return;
    }
    change(() => result.timeline);
    noteStep('split a clip');
    setSelectedId(result.newId);
    navigator.vibrate?.(8);
  };

  const freeze = () => {
    const time = player?.getTime() ?? 0;
    const target = selected && !selected.text && !selected.isSound && time >= selected.start && time < selected.start + selected.duration ? selected : getVideoClipAt(timeline, time);
    if (!target || byId[target.mediaId]?.kind !== 'video') {
      setMessage(target ? 'A photo stands still already. Drag an edge to change how long it stays.' : 'Move the red line over a clip first.');
      return;
    }
    if (target.isFrozen) {
      setSelectedId(target.id);
      editTools.openLength();
      return;
    }
    if (getTrack(timeline, target.trackId)?.isLocked) {
      setMessage('That track is locked.');
      return;
    }
    const result = freezeFrame(timeline, target.id, time, FREEZE_DURATION);
    if (result) {
      change(() => result.timeline);
      noteStep('froze a picture');
      setSelectedId(result.newId);
      editTools.openLength();
    }
  };

  const remove = () => {
    if (selected) {
      change((current) => removeClips(current, [selected.id]));
      setSelectedId(null);
    }
  };

  const duplicate = () => {
    const result = selected && duplicateClip(timeline, selected.id);
    if (result) {
      change(() => result.timeline);
      setSelectedId(result.newId);
    }
  };

  const isVideoLocked = getTrack(timeline, VIDEO_TRACK_ID)?.isLocked === true;
  const song = timeline.clips.map(({ mediaId }) => byId[mediaId]).find(isSongFile) ?? null;

  const openTool = (next: OpenTool['name']) => {
    const usable = media.filter(({ id }) => !missing.some((item) => item.id === id));
    player?.pause();
    if (isVideoLocked) {
      setMessage('That track is locked.');
    } else if (next === 'pick' && !media.some(({ kind }) => kind === 'video')) {
      setMessage('Add some clips first.');
    } else {
      setSelectedId(null);
      setTool({ name: next, timeline: next === 'pick' ? createReel(timeline.shape, usable) : removeVideos(timeline), sources: getSources(timeline, usable) });
    }
  };

  const openRecorder = () => {
    player?.pause();
    setSelectedId(null);
    setTool({ name: 'voice', timeline: silence(timeline), sources: [] });
  };

  const closeTool = useCallback(() => setTool(null), []);

  const keepVoice = async (sound: Blob, start: number, skip: number) => {
    setTool(null);
    const number = media.filter(({ isVoice }) => isVoice).length + 1;
    const file = new File([sound], `${t('Recording {number}', { number })}.wav`, { type: sound.type });
    const problems = await add({
      files: [{ file }],
      isVoice: true,
      onAdded: (item) => {
        const result = addVoice(timelineRef.current, item, start, skip);
        timelineRef.current = result.timeline;
        change(() => result.timeline);
        setSelectedId(result.newId);
      },
    });
    noteStep('recorded a voice');
    player?.seek(start);
    setMessage(problems.length > 0 ? "Your recording couldn't be used. Try again." : 'Your recording is on the timeline. Press play to hear it.');
  };

  const showResult = () => {
    setTool(null);
    setIsBeatOpen(false);
    setSelectedId(null);
    requestAnimationFrame(() => timelineViewRef.current?.fit());
  };

  const finishPick = (parts: VideoPart[]) => {
    const isFirstCut = hasOnlyWholeClips(timeline, media);
    change((current) => setVideos(current, isFirstCut ? parts : [...getVideoClips(current), ...parts]));
    setMessage(isFirstCut ? 'The parts you kept are on the timeline. Undo brings the whole clips back.' : 'The parts you kept are at the end of your video.');
    showResult();
  };

  const finishTaps = (cuts: number[], sources: VideoPart[]) => {
    const end = cuts.at(-1) ?? 0;
    const placed = [...snapTaps(cuts.slice(0, -1), beatMarks), end];
    const filled = fillCuts(timeline, sources, placed);
    change(() => filled);
    setMessage(getLength(filled) < end * 0.95 ? "Your clips weren't long enough for every cut. Add more clips to fill the rest." : 'Your clips follow your taps now.');
    showResult();
  };

  const match = (pace: Pace) => {
    if (isVideoLocked) {
      setMessage('That track is locked.');
      return;
    }
    change((current) => matchCuts(current, beatMarks, byId, pace));
    setMessage('Your cuts are on the beat now.');
    player?.seek(0);
    showResult();
  };

  const openExport = () => {
    player?.pause();
    if (waiting.length > 0) {
      setIsFindingOpen(true);
      return;
    }
    if (timeline.clips.some(({ mediaId, text }) => !text && !mediaIds.has(mediaId))) {
      setMessage('Remove the clips with missing files first.');
      return;
    }
    if (timeline.clips.some(({ mediaId }) => byId[mediaId]?.isUnreadable && !byId[mediaId]?.copy)) {
      setMessage('Some clips are still getting ready. Export when they are done.');
      return;
    }
    noteStep('opened Export');
    setIsExportOpen(true);
  };

  const pressKey = (event: KeyboardEvent): boolean => {
    // It has keys of its own
    if (tool) {
      return false;
    }
    const isCommand = event.metaKey || event.ctrlKey;
    const key = event.key.toLowerCase();
    if (isCommand && key === 'z') {
      (event.shiftKey ? redo : undo)();
    } else if (event.ctrlKey && key === 'y') {
      // How it's done on Windows
      redo();
    } else if (isCommand && key === 'd') {
      duplicate();
    } else if (isCommand || event.altKey) {
      return false;
    } else if (key === ' ') {
      player?.toggle();
    } else if (key === 's') {
      split();
    } else if (key === 'delete' || key === 'backspace') {
      remove();
    } else if (key === 'escape') {
      setSelectedId(null);
    } else if (key === 'arrowleft' || key === 'arrowright') {
      const step = event.shiftKey ? TICKS_PER_SECOND : TICKS_PER_SECOND / 24;
      player?.seek(player.getTime() + (key === 'arrowleft' ? -step : step));
    } else {
      return false;
    }
    return true;
  };
  const pressKeyRef = useRef(pressKey);
  pressKeyRef.current = pressKey;

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (event.defaultPrevented || isTyping(event.target) || target?.closest('[role=dialog], [role=menu]')) {
        return;
      }
      if (pressKeyRef.current(event)) {
        event.preventDefault();
        // Space would also press the button that was clicked last
        if (event.key === ' ' && document.activeElement instanceof HTMLButtonElement) {
          document.activeElement.blur();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const mediaIds = useMemo(() => new Set(media.map(({ id }) => id)), [media]);
  /** Where the browser only has to ask first, the timeline looks the same as always. */
  const isFileMissing = useCallback(
    (id: string) => !mediaIds.has(id) || missing.some((item) => item.id === id && item.reason === 'gone'),
    [mediaIds, missing],
  );

  const iconButton = (label: string, Icon: LucideIcon, onClick: () => void, options: { isDisabled?: boolean; isPressed?: boolean; hint?: string } = {}) => (
    <Button
      variant="ghost"
      size="icon"
      className={cn('h-10 w-10 shrink-0 max-[429px]:w-9', options.isPressed && 'text-sky-700 dark:text-sky-300')}
      onClick={onClick}
      disabled={options.isDisabled}
      aria-pressed={options.isPressed}
      aria-label={t(label)}
      title={options.hint ? `${t(label)} (${options.hint})` : t(label)}
    >
      <Icon className="!size-5" />
    </Button>
  );

  const zoomButtons = (
    <>
      {iconButton('Zoom out', ZoomOut, () => timelineViewRef.current?.zoom(1 / 1.4))}
      {iconButton('Zoom in', ZoomIn, () => timelineViewRef.current?.zoom(1.4))}
    </>
  );

  const clock = (
    <p className="pl-1.5 text-[13px] tabular-nums text-slate-500 dark:text-slate-400">
      <span ref={clockRef} className="font-semibold text-slate-950 dark:text-white">
        0:00.0
      </span>{' '}
      / {formatTime(length)}
    </p>
  );

  /** Something on top of the video can only be moved where it shows, so the red line goes there. */
  const select = (id: string | null) => {
    setSelectedId(id);
    const clip = timeline.clips.find((item) => item.id === id);
    const time = player?.getTime() ?? 0;
    if (clip?.place && (time < clip.start || time >= clip.start + clip.duration)) {
      player?.seek(clip.start + Math.min(clip.duration / 2, TICKS_PER_SECOND));
    }
  };

  const getTime = useCallback(() => player?.getTime() ?? 0, [player]);
  const editTools = useEditTools({
    timeline,
    name,
    isPro: !isSimple,
    byId,
    selected,
    player,
    getOpen,
    improve,
    onWorkingChange: setIsImproving,
    change,
    endStep,
    undo,
    onSelect: select,
    onMessage: setMessage,
    onResult: showResult,
    onAddClips: () => void chooseFiles(['video', 'image']),
    onMedia: () => {
      player?.pause();
      setIsMediaOpen(true);
    },
    onAddAudio: () => void chooseFiles(['audio']),
    onRecord: openRecorder,
    onAddLayer: () => void chooseFiles(['video', 'image'], 'layer'),
    onSplit: split,
    onFreeze: freeze,
    onDelete: remove,
    onDuplicate: duplicate,
    onQuickPick: () => openTool('pick'),
    onBeat: () => setIsBeatOpen(true),
    hasVideos: media.some(({ kind }) => kind === 'video'),
    isPlaying,
    getTime,
    subscribeTime,
    isBusy: isLoading || progress !== null || waiting.length > 0,
    isComparing,
    onCompare: setIsComparing,
  });

  const mediaList = {
    media,
    usedIds,
    progress: progress && t('Adding {done} of {total}', { done: Math.min(progress.done + 1, progress.total), total: progress.total }),
    onAddFiles: () => void chooseFiles(['video', 'audio', 'image']),
    onUse: (item: Media) => putInVideo([item]),
    onUseAll: putInVideo,
  };

  /** A tap on something on top of the video selects it, and anywhere else it plays. */
  const pressPreview = (event: MouseEvent<HTMLElement>) => {
    const { left, top, width, height } = event.currentTarget.getBoundingClientRect();
    const [x, y] = [(event.clientX - left) / width, (event.clientY - top) / height];
    const hit =
      !isPlaying && !tool
        ? getLayersAt(timeline, player?.getTime() ?? 0).findLast((clip) => {
            const held = holdAt(clip, player?.getTime() ?? 0);
            const size = getLayerSize(held, byId[clip.mediaId], ratio);
            return held.place && size && isOnLayer(x, y, held.place, size, ratio);
          })
        : undefined;
    if (hit) {
      setSelectedId(hit.id);
    } else {
      player?.toggle();
    }
  };

  const playButton = (
    <Button
      variant="ghost"
      size="icon"
      rounded="full"
      className="h-11 w-11"
      disabled={length === 0}
      onClick={() => player?.toggle()}
      aria-label={t(isPlaying ? 'Pause' : 'Play')}
      title={`${t(isPlaying ? 'Pause' : 'Play')} (${t('Space')})`}
    >
      <span className="relative flex h-6 w-6">
        <Play className={cn('absolute !size-6 fill-current motion-safe:transition motion-safe:duration-200', isPlaying && 'rotate-90 scale-50 opacity-0')} />
        <Pause className={cn('absolute !size-6 fill-current motion-safe:transition motion-safe:duration-200', !isPlaying && '-rotate-90 scale-50 opacity-0')} />
      </span>
    </Button>
  );
  const placeSelected = (changes: Partial<Clip>, group: string) => selected && change((current) => changeClip(current, selected.id, (clip) => changeAt(clip, getTime(), changes)), `${group}-${selected.id}`);
  const inspector = (
    <AtRedLine clip={selected} isPlaying={isPlaying} getTime={getTime} subscribeTime={subscribeTime}>
      {(held, time) => (
        <Inspector
          timeline={timeline}
          clip={held}
          time={time}
          getTime={getTime}
          onSeek={(to) => player?.seek(to)}
          onMove={editTools.chooseMove}
          onLoop={editTools.setLoop}
          media={selected && byId[selected.mediaId]}
          isMain={selected?.trackId === VIDEO_TRACK_ID}
          onChange={change}
          onDone={endStep}
          onEditTitle={editTools.editTitle}
          color={editTools.color}
          captions={editTools.captions}
          improve={editTools.improve}
          onSeparate={editTools.separate}
          onPickPart={editTools.openPart}
          speeds={editTools.speeds}
          onMoment={editTools.chooseMoment}
          onMomentDone={editTools.finishMoment}
          getCanvas={getCanvas}
        />
      )}
    </AtRedLine>
  );
  /** Only pictures of the main video. What is on top of it has a box of its own. */
  const isMovable = selected?.trackId === VIDEO_TRACK_ID && !getTrack(timeline, VIDEO_TRACK_ID)?.isLocked && (byId[selected.mediaId]?.width ?? 0) > 0;
  /** The red line goes to the selected clip when it's somewhere else. */
  const showSelected = () => {
    const time = player?.getTime() ?? 0;
    if (selected && (time < selected.start || time >= selected.start + selected.duration)) {
      player?.seek(selected.start + Math.min(selected.duration / 2, TICKS_PER_SECOND / 2));
    }
  };
  const isAdjusting = isCompact && !isSideways && !isSimple && editTools.tab === 'adjust';

  return (
    <div
      onDragOver={(event) => {
        event.preventDefault();
        setIsDraggingFiles(event.dataTransfer.types.includes('Files'));
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setIsDraggingFiles(false);
        }
      }}
      onDrop={handleDrop}
      data-sideways={isSideways || undefined}
      className={cn('editor-layout video-layout fixed inset-0 z-40', !isSideways ? 'flex flex-col' : tool ? 'flex' : 'grid grid-cols-[3.5rem_minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)_auto]', 'bg-white pb-[env(safe-area-inset-bottom)] text-slate-900 dark:bg-slate-950 dark:text-slate-100')}
    >
      <input ref={fileInputRef} type="file" multiple accept={MEDIA_ACCEPT} onChange={handleFiles} className="hidden" />

      {!tool && (
        <header className={cn('flex shrink-0 items-center gap-0.5 px-2', isSideways ? 'relative col-span-2 h-11 border-b border-slate-200 dark:border-slate-800' : 'h-14 lg:px-3')}>
          {iconButton('All videos', ArrowLeft, () => void close())}
          {isSideways ? (
            <>
              {iconButton('Undo', Undo2, undo, { isDisabled: !canUndo })}
              {iconButton('Redo', Redo2, redo, { isDisabled: !canRedo })}
              {clock}
              <div className="absolute left-1/2 -translate-x-1/2">{playButton}</div>
            </>
          ) : isCompact ? (
            !needsPro && <ModeSwitch />
          ) : (
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              onBlur={() => setName((current) => current.trim() || project.name)}
              onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
              aria-label={t('Name of this video')}
              className="min-w-0 max-w-xs flex-1 truncate rounded bg-transparent px-2 py-1.5 text-base font-semibold hover:bg-slate-100 focus:bg-slate-100 focus:outline-none focus:ring-1 focus:ring-sky-500 dark:hover:bg-slate-800 dark:focus:bg-slate-800 lg:text-sm"
            />
          )}
          <div className="ml-auto flex items-center">
            {!isCompact && !needsPro && (
              <div className="mr-2">
                <ModeSwitch />
              </div>
            )}
            {isSideways ? (
              <>
                {iconButton('Snap to edges', Magnet, () => setIsSnapping((current) => !current), { isPressed: isSnapping })}
                {zoomButtons}
              </>
            ) : (
              <>
                {iconButton('Undo', Undo2, undo, { isDisabled: !canUndo })}
                {iconButton('Redo', Redo2, redo, { isDisabled: !canRedo })}
              </>
            )}
            <Button variant="ghost" className="h-10 gap-2 px-2.5" onClick={() => setIsPickingShape(true)} aria-label={t('Video shape')} title={t('Video shape')}>
              <RectangleHorizontal
                className={cn('!size-5 transition-transform', timeline.shape === 'portrait' && 'rotate-90', timeline.shape === 'square' && 'scale-x-75')}
              />
              <span className={cn('hidden', !isSideways && 'sm:inline')}>{t(timeline.shape === 'landscape' ? 'Landscape' : timeline.shape === 'portrait' ? 'Portrait' : 'Square')}</span>
            </Button>
            <Button variant="primary-cta" className={cn('ml-1 px-3.5 max-[429px]:px-3', isSideways ? 'h-9' : 'h-10')} disabled={length === 0 || progress !== null} onClick={openExport}>
              <Upload className="max-[429px]:hidden" />
              {t('Export')}
            </Button>
          </div>
        </header>
      )}
      {!tool && !isSideways && copyProgress && <ClipsLoading progress={copyProgress} onStop={stopCopies} onContinue={() => void startCopies()} />}

      <div data-video-main className={cn('grid min-h-0 min-w-0 flex-1 grid-cols-[minmax(0,1fr)]', tool?.name === 'tap' && 'hidden', !isCompact && !tool && 'border-t border-slate-200 dark:border-slate-800', !isCompact && !tool && (isSimple ? 'grid-cols-[17rem_minmax(0,1fr)]' : 'grid-cols-[15rem_minmax(0,1fr)_18rem]'), isSideways && !tool && 'col-start-2 row-start-2 grid-cols-[minmax(0,1fr)_21rem]')}>
        {!isCompact && !tool && (
          <MediaPanel {...mediaList} isPool={!isSimple} onDrag={isSimple ? undefined : setDragged} />
        )}
        <div className={cn('relative min-h-0 bg-slate-100 dark:bg-[#0d0f0d]', isSideways ? 'p-1.5' : 'p-2.5 sm:p-4')}>
          <div ref={stageRef} data-editor-area className="flex h-full min-h-0 items-center justify-center overflow-hidden">
            <div ref={frameRef} data-editor-frame className="relative">
              <canvas ref={canvasRef} aria-label={t('Video preview')} onClick={pressPreview} className={cn('block bg-black motion-safe:transition-opacity motion-safe:duration-300', isEmpty && 'opacity-0')} />
              {cover && !isEmpty && (
                <img
                  src={cover}
                  alt=""
                  aria-hidden
                  className={cn('pointer-events-none absolute inset-0 h-full w-full object-cover motion-safe:transition-opacity motion-safe:duration-200', !isCovered && 'opacity-0')}
                />
              )}
              {selected && !isPlaying && !tool && isMovable && (
                <AtRedLine clip={selected} isPlaying={isPlaying} getTime={getTime} subscribeTime={subscribeTime}>
                  {(held) => (
                    <FrameBox
                      key={selected.id}
                      clip={held}
                      media={byId[selected.mediaId]!}
                      ratio={ratio}
                      getZoomNow={() => getZoom(selected, player?.getTime() ?? 0)}
                      onStart={showSelected}
                      onChange={(view) => placeSelected({ view }, 'view')}
                      onDone={endStep}
                      onTap={pressPreview}
                      onStuck={() => setMessage('All of this picture shows already. Make it larger first, then you can move it.')}
                    />
                  )}
                </AtRedLine>
              )}
              {selected?.place && !isPlaying && !tool && !editTools.onPath && (
                <AtRedLine clip={selected} isPlaying={isPlaying} getTime={getTime} subscribeTime={subscribeTime}>
                  {(held) => (
                    <LayerBox
                      clip={held}
                      media={byId[selected.mediaId]}
                      ratio={ratio}
                      onChange={(place) => placeSelected({ place }, 'place')}
                      onDone={endStep}
                      onEdit={selected.text ? editTools.editTitle : null}
                    />
                  )}
                </AtRedLine>
              )}
              {editTools.onPath && !tool && <PathDrawer onDone={editTools.onPath} onCancel={editTools.cancelPath} />}
            </div>
          </div>
          {hasOnlyList && !isCompact && (
            <p className="video-welcome absolute inset-2.5 flex items-center justify-center rounded-lg border-2 border-dashed border-slate-300 px-6 text-center text-sm leading-relaxed text-slate-600 dark:border-slate-700 dark:text-slate-400 sm:inset-4">
              {t('Click a file in the list to add it, or drag it to the timeline.')}
            </p>
          )}
          {isEmpty && !progress && !isLoading && !(hasOnlyList && !isCompact) && (
            <button
              type="button"
              onClick={() => (hasOnlyList ? setIsMediaOpen(true) : void chooseFiles(isCompact ? ['video', 'image'] : ['video', 'audio', 'image']))}
              className="video-welcome absolute inset-2.5 flex flex-col items-center justify-center rounded-lg border-2 border-dashed border-slate-300 px-6 text-center transition-colors hover:border-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:border-slate-700 dark:hover:border-slate-500 sm:inset-4"
            >
              <span className="flex h-14 w-14 items-center justify-center rounded-full bg-sky-600 text-white [[data-sideways]_&]:h-10 [[data-sideways]_&]:w-10">
                <Plus className="h-7 w-7" aria-hidden />
              </span>
              <span className="mt-5 text-2xl font-bold [font-stretch:115%] [[data-sideways]_&]:mt-2 [[data-sideways]_&]:text-lg">{t(hasOnlyList ? 'Choose from your files' : 'Add your clips')}</span>
              <span className="mt-2 max-w-sm text-sm leading-relaxed text-slate-600 dark:text-slate-400">
                <span className="[@media(hover:none)]:hidden">{t('Drop them here, or click to choose.')} </span>
                {t('They stay on this device.')}
              </span>
            </button>
          )}
          <div className="pointer-events-none absolute inset-x-0 top-4 z-10 flex justify-center px-4">
            {progress && (
              <DropIn key="progress">
                <p role="status" className="rounded-md bg-slate-950/85 px-3 py-2 text-sm font-medium tabular-nums text-white">
                  {t('Adding {done} of {total}', { done: Math.min(progress.done + 1, progress.total), total: progress.total })}
                </p>
              </DropIn>
            )}
            {!progress && !message && !isLoading && waiting.length > 0 && (
              <DropIn key="missing">
                <Button variant="primary-cta" className="pointer-events-auto h-10 px-3.5" onClick={() => setIsFindingOpen(true)}>
                  <FolderOpen />
                  {needsAccess ? t('Open my clips') : t('Find missing clips')}
                </Button>
              </DropIn>
            )}
            {!progress && message && (
              <DropIn key={message}>
                <p role="status" className="pointer-events-auto flex max-w-md items-center gap-2 rounded-md bg-slate-950/85 py-1 pl-3 text-sm font-medium text-white">
                  {t(message)}
                  <button type="button" onClick={() => setMessage(null)} aria-label={t('Close')} className="p-2.5 opacity-80 hover:opacity-100">
                    <X className="h-4 w-4" />
                  </button>
                </p>
              </DropIn>
            )}
          </div>
        </div>
        {!isCompact && !tool && !isSimple && (
          <aside data-video-values aria-label={t('Every value')} className="min-h-0 overflow-y-auto border-l border-slate-200 [scrollbar-width:thin] dark:border-slate-800">
            {inspector}
          </aside>
        )}
        {isSideways && !tool && (
          <LandscapePanel
            page={isMediaOpen ? 'media' : editTools.tab}
            tools={editTools.tools}
            tray={editTools.tray}
            notice={copyProgress && <ClipsLoading progress={copyProgress} onStop={stopCopies} onContinue={() => void startCopies()} />}
          >
            {isMediaOpen ? <MediaList {...mediaList} isPool className="flex-none overflow-visible" /> : editTools.tab === 'adjust' ? inspector : null}
          </LandscapePanel>
        )}
      </div>
      {isSideways && !tool && (
        <LandscapeTabs
          tab={isMediaOpen ? null : editTools.tab}
          onTab={(next) => {
            setIsMediaOpen(false);
            editTools.setTab(next);
          }}
          onStyles={editTools.openStyles}
        />
      )}

      {tool?.name === 'pick' && (
        <QuickPick reel={tool.timeline} byId={byId} player={player} isPlaying={isPlaying} subscribeTime={subscribeTime} onCancel={closeTool} onFinish={finishPick} />
      )}
      {tool?.name === 'tap' && (
        <TapCuts
          sources={tool.sources}
          byId={byId}
          length={getLength(tool.timeline)}
          player={player}
          isPlaying={isPlaying}
          subscribeTime={subscribeTime}
          onCancel={closeTool}
          onFinish={(cuts) => finishTaps(cuts, tool.sources)}
        />
      )}
      {tool?.name === 'voice' && (
        <RecordVoice player={player} length={length} isPlaying={isPlaying} subscribeTime={subscribeTime} onCancel={closeTool} onFinish={(...recorded) => void keepVoice(...recorded)} />
      )}
      {!tool && (
        <div ref={barRef} data-video-tools className={cn('flex shrink-0 flex-col', isSideways && 'col-start-2 row-start-3 border-t border-slate-200 dark:border-slate-800')}>
          {isSideways ? null : isSimple && !isCompact ? (
            <ToolTabs
              {...editTools}
              isCompact={false}
              onTab={editTools.setTab}
              onStyles={editTools.openStyles}
              before={playButton}
              after={
                <>
                  {clock}
                  <div className="flex">{zoomButtons}</div>
                </>
              }
            />
          ) : (
            <div className="grid h-[3.25rem] shrink-0 grid-cols-[1fr_auto_1fr] items-center border-y border-slate-200 px-2 dark:border-slate-800 lg:px-3">
              {!isCompact ? (
                <div className="flex min-w-0 items-center overflow-x-auto [scrollbar-width:none]">
                  {clock}
                  <div className="ml-2 flex">
                    {iconButton('Styles', Sparkles, editTools.openStyles)}
                    {iconButton('Quick Pick', Zap, () => openTool('pick'), { isDisabled: !media.some(({ kind }) => kind === 'video') })}
                    {iconButton('Beat', Drum, () => setIsBeatOpen(true), { isDisabled: isEmpty })}
                    {iconButton('Add a title', Type, editTools.openTitle, { isDisabled: isEmpty })}
                    {iconButton('Stickers', Sticker, editTools.openStickers, { isDisabled: isEmpty })}
                    {editTools.captions.isShown && iconButton('Captions', Captions, editTools.captions.hasLines ? editTools.captions.edit : editTools.captions.open, { isDisabled: isEmpty })}
                    {iconButton('On top', Layers, () => void chooseFiles(['video', 'image'], 'layer'), { isDisabled: isEmpty })}
                    {iconButton('Record your voice', Mic, openRecorder)}
                    {iconButton('Make it shorter', Scissors, editTools.openShorten, { isDisabled: !editTools.hasSong })}
                  </div>
                </div>
              ) : (
                clock
              )}
              {playButton}
              <div className="flex items-center justify-end">
                {!isCompact && (
                  <>
                    {iconButton('Split', SquareSplitHorizontal, split, { isDisabled: isEmpty, hint: 'S' })}
                    {iconButton('Freeze', Snowflake, freeze, { isDisabled: isEmpty })}
                    {iconButton('Duplicate', Copy, duplicate, { isDisabled: !selected })}
                    {iconButton('Delete', Trash2, remove, { isDisabled: !selected })}
                  </>
                )}
                {!isSimple && (
                  <>
                    {iconButton('Snap to edges', Magnet, () => setIsSnapping((current) => !current), { isPressed: isSnapping })}
                    {zoomButtons}
                  </>
                )}
              </div>
            </div>
          )}

          {isAdjusting && (
            <section aria-label={t('Every value')} className="video-values h-[44dvh] [@media(min-height:700px)]:h-[31dvh] shrink-0 overflow-y-auto [scrollbar-width:thin]">
              {inspector}
            </section>
          )}
          <div className={cn(isAdjusting && 'order-first [@media(max-height:699px)]:hidden')}>
            <TimelineView
              ref={timelineViewRef}
              timeline={timeline}
              byId={byId}
              isLoading={isLoading}
              drawingIds={drawingIds}
              isFileMissing={isFileMissing}
              comingClips={isSimple ? (progress?.coming ?? 0) : 0}
              dragged={dragged}
              onDropMedia={dropMedia}
              player={player}
              subscribeTime={subscribeTime}
              selectedId={selectedId}
              isCompact={isCompact}
              isSnapping={isSnapping || isSimple}
              beatMarks={isSimple ? NO_MARKS : beatMarks}
              stickyMarks={beatMarks}
              isShort={isAdjusting}
              isLow={isSideways}
              isSimple={isSimple}
              onSelect={select}
              onChange={change}
              onStepEnd={endStep}
              onCancel={undo}
            />
          </div>

          {isCompact && !isSideways && <ToolTabs {...editTools} isCompact hasAdjust={!isSimple} onTab={editTools.setTab} onStyles={editTools.openStyles} />}
        </div>
      )}

      {isDraggingFiles && (
        <div className="pointer-events-none absolute inset-2 z-50 flex items-center justify-center rounded-lg border-2 border-sky-500 bg-sky-500/15">
          <p className="rounded-md bg-sky-600 px-3 py-2 text-sm font-medium text-white">{t('Let go to add your clips')}</p>
        </div>
      )}
      {isPickingShape && (
        <EditorDialog title={t('Video shape')} description={t('You can change this any time. Your clips stay as they are.')} onClose={() => setIsPickingShape(false)}>
          <ShapePicker
            shape={timeline.shape}
            onChange={(shape) => {
              if (shape !== timeline.shape) {
                change((current) => setShape(current, shape));
              }
              setIsPickingShape(false);
            }}
          />
        </EditorDialog>
      )}
      {isMediaOpen && isCompact && !isSideways && !isSimple && <MediaDialog {...mediaList} onClose={() => setIsMediaOpen(false)} />}
      {isExportOpen && (
        <ExportDialog name={name} timeline={timeline} byId={byId} getMedia={getOpen} isSimple={isSimple} onClose={() => setIsExportOpen(false)} />
      )}
      {failed.length > 0 && (
        <FailedFiles
          files={failed}
          hasOthers={!isEmpty}
          onClose={() => setFailed([])}
          onTryAnyway={(files) => {
            setFailed([]);
            onRisk();
            void addFiles(files, { allowsRisky: true });
          }}
          onTryAgain={(files) => {
            setFailed([]);
            void addFiles(files, { isLayer: files[0]?.isLayer });
          }}
        />
      )}
      {tooLarge && (
        <SpaceDialog
          needed={tooLarge.needed}
          free={tooLarge.free}
          onClose={() => setTooLarge(null)}
          onAdd={() => {
            setTooLarge(null);
            void addFiles(tooLarge.files, { isLayer: tooLarge.isLayer, isSong: tooLarge.isSong, isSure: true });
          }}
        />
      )}
      {editTools.dialogs}
      {isBeatOpen && (
        <BeatDialog
          song={song}
          hasClips={getVideoClips(timeline).length > 0}
          onAddSong={() => {
            setIsBeatOpen(false);
            void chooseFiles(['audio'], 'song');
          }}
          onMatch={match}
          onTap={() => {
            setIsBeatOpen(false);
            openTool('tap');
          }}
          onClose={() => setIsBeatOpen(false)}
        />
      )}
      {isFindingOpen && waiting.length > 0 && (
        <MissingClips
          files={waiting}
          hasWrongFiles={hasWrongFiles}
          onAllow={allowAccess}
          onChoose={() => void chooseFiles(['video', 'audio', 'image'], 'missing')}
          onClose={() => {
            setIsFindingOpen(false);
            setHasWrongFiles(false);
          }}
        />
      )}
    </div>
  );
};

export default EditorScreen;
