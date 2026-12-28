import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent, type MouseEvent, type RefObject } from 'react';
import {
  ArrowLeft,
  Copy,
  FolderOpen,
  FolderPlus,
  Magnet,
  PanelLeftClose,
  PanelLeftOpen,
  Pause,
  Play,
  Plus,
  Redo2,
  Snowflake,
  SquareSplitHorizontal,
  Trash2,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
  type LucideIcon,
} from 'lucide-react';
import { compact, partition, sumBy } from 'lodash-es';
import { useStore } from '@nanostores/react';
import { DropIn } from '@/components/Editor/MotionParts';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { fillCuts, getBeatMarks, matchCuts, snapTaps, type BeatMark, type Pace } from '@/lib/videoEditor/beatCuts';
import { checkColors } from '@/lib/videoEditor/colorCheck';
import { $editorMode, changeEditorMode, type EditorMode } from '@/lib/videoEditor/editorMode';
import { canAddFolders, opensWithoutAsking, pickFolder, pickLinkedFiles, readChosenFolder, readDroppedFiles, type AddedFile, type FileKind } from '@/lib/videoEditor/linkedFiles';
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
import type { ProjectToSave } from '@/lib/videoEditor/projectFile';
import { deleteProject, getFreeSpace, updateProject } from '@/lib/videoEditor/storage';
import {
  addLayer,
  addMedia,
  addVoice,
  canSplit,
  createReel,
  changeClip,
  duplicateClip,
  pasteClip,
  type CopiedClip,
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
import { releaseScreen, turnScreen, type Way } from '@/lib/videoEditor/turnScreen';
import { cn } from '@/lib/utils';
import BeatDialog from './BeatDialog';
import ExportDialog from './ExportDialog';
import ClipsLoading from './ClipsLoading';
import FailedFiles from './FailedFiles';
import { formatTime } from './formatTime';
import FrameBox from './FrameBox';
import { SidePanel, SideTabs } from './LandscapeTools';
import LayerBox from './LayerBox';
import { AtRedLine, PathDrawer } from './MoveTools';
import MediaDialog from './MediaDialog';
import MediaList from './MediaPanel';
import MissingClips from './MissingClips';
import ModeSwitch from './ModeSwitch';
import QuickPick from './QuickPick';
import RecordVoice from './RecordVoice';
import SpaceDialog from './SpaceDialog';
import TapCuts from './TapCuts';
import TimelineView, { type TimelineHandle } from './Timeline';
import ToolTabs, { type ToolTab } from './ToolTabs';
import TurnNote from './TurnNote';
import { useEditTools } from './useEditTools';
import { useMediaQuery } from './useMediaQuery';
import ProjectFileDialog from './ProjectFileDialog';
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
const SIDEWAYS = ['(max-height: 500px)', '(max-width: 899px)']
  .map((small) => `(orientation: landscape) and ${small} and (min-width: 540px) and (pointer: coarse)`)
  .join(', ');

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
  const canTurn = useMediaQuery('(pointer: coarse)');
  const { timeline, canUndo, canRedo, change, endStep, undo, redo } = useTimelineHistory(project.timeline);
  const { media, byId, isLoading, drawingIds, progress, copyProgress, startCopies, stopCopies, isStorageLow, missing, unopened, getOpen, improve, add, allowAccess, findAgain, setIsPaused } = useProjectMedia(project.id);
  const isUpright = isCompact && !isSideways;
  const savedMode = useStore($editorMode);
  // Upright there's no room for every control. Sideways there is, also for people who only turned their phone
  const isSimple = isUpright || (savedMode === 'simple' && !isSideways);
  const [name, setName] = useState(project.name);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [player, setPlayer] = useState<Player | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isSnapping, setIsSnapping] = useState(true);
  const [isExportOpen, setIsExportOpen] = useState(false);
  /** The video as it was when someone wanted it as a file. */
  const [toSave, setToSave] = useState<ProjectToSave | null>(null);
  /** Something reads whole clips, so background work waits. */
  const [isImproving, setIsImproving] = useState(false);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [failed, setFailed] = useState<FailedFile[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [isFindingOpen, setIsFindingOpen] = useState(false);
  const [hasWrongFiles, setHasWrongFiles] = useState(false);
  const [isBeatOpen, setIsBeatOpen] = useState(false);
  /** Only on a phone that is held upright. Everywhere else the list has a tab next to the video. */
  const [isMediaOpen, setIsMediaOpen] = useState(false);
  /** The folder of the list that is open, or an empty text for the top of it. */
  const [folder, setFolder] = useState('');
  const [wantsMoreRoom, setWantsMoreRoom] = useState(false);
  /** How to hold the phone for what someone chose, when the screen doesn't turn by itself. */
  const [askedWay, setAskedWay] = useState<Way | null>(null);
  /** Only a tap can turn the screen again, so someone who was in Pro gets a button for it. */
  const [offersPro, setOffersPro] = useState(false);
  /** What is on its way from the list to the timeline. */
  const [dragged, setDragged] = useState<Media | null>(null);
  const [isComparing, setIsComparing] = useState(false);
  const [tool, setTool] = useState<OpenTool | null>(null);
  /** Clips that need more room than there is. */
  const [tooLarge, setTooLarge] = useState<{ files: AddedFile[]; isLayer: boolean; isSong: boolean; isForList: boolean; needed: number; free: number } | null>(null);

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
  const folderInputRef = useRef<HTMLInputElement>(null);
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
  // Files that were found again can be the ones that show
  useEffect(() => {
    if (!isPlayingRef.current) {
      player?.redraw();
    }
  }, [missing, player]);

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

  useEffect(() => releaseScreen, []);
  useEffect(() => {
    setAskedWay(null);
    setOffersPro(false);
  }, [isUpright]);

  const chooseMode = async (mode: EditorMode) => {
    changeEditorMode(mode);
    setOffersPro(false);
    if (!isCompact) {
      releaseScreen();
      return;
    }
    const way = mode === 'pro' ? 'landscape' : 'portrait';
    if (canTurn) {
      setAskedWay((await turnScreen(way)) ? null : way);
    } else {
      setAskedWay(mode === 'pro' ? way : null);
    }
  };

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
    if (unopened.length > 0) {
      setFailed(unopened);
    }
  }, [unopened]);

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

  const addFiles = async (all: AddedFile[], { allowsRisky = false, isLayer = false, isSong = false, isSure = false, isForList = !isSimple || all.some((added) => added.folder) } = {}) => {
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
      setTooLarge({ files, isLayer, isSong, isForList, needed, free });
      return;
    }
    player?.pause();
    // In the pro mode they wait in the list, and someone decides where they go
    if (isForList && !isLayer && !isSong) {
      noteStep('added clips');
      editTools.setTab('media');
      setWantsMoreRoom(false);
      const hadFiles = media.length > 0;
      const problems = await add({ files, allowsRisky, isForList, onAdded: () => undefined });
      setFailed(problems);
      if (!isCompact && !hadFiles && problems.length < files.length) {
        setMessage('Your files are in the list. Click one to add it, or drag it to the timeline.');
      }
      return;
    }
    setIsMediaOpen(false);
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
  /** The screen can turn back while someone looks for files. */
  const isForListRef = useRef(false);
  /** New files go into the folder that is open in the list. */
  const intoRef = useRef('');
  const moveInto = (files: AddedFile[], into: string): AddedFile[] => (into ? files.map((added) => ({ ...added, folder: compact([into, added.folder]).join('/') })) : files);
  const receiveFiles = (files: AddedFile[]) => (purposeRef.current === 'missing' ? find(files) : addFiles(moveInto(files, intoRef.current), { isLayer: purposeRef.current === 'layer', isSong: purposeRef.current === 'song', isForList: isForListRef.current }));

  const usedIds = useMemo(() => new Set(timeline.clips.map(({ mediaId }) => mediaId)), [timeline.clips]);
  /** Files are here, but nobody put one in the video yet. */
  const hasOnlyList = isEmpty && media.some(({ kind }) => kind !== 'music');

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
  const chooseFiles = async (kinds: FileKind[], purpose: FilePurpose = 'add', into = '') => {
    purposeRef.current = purpose;
    intoRef.current = into;
    isForListRef.current = !isSimple;
    const files = opensWithoutAsking(kinds) ? await pickLinkedFiles(kinds, t('Videos, photos and audio')) : null;
    if (files) {
      offerProRef.current();
      await receiveFiles(files);
    } else if (fileInputRef.current) {
      fileInputRef.current.accept = kinds.length > 2 ? MEDIA_ACCEPT : kinds.map((kind) => `${kind}/*`).join();
      fileInputRef.current.click();
    }
  };

  /** They wait in the list, because nobody wants every file of a folder in their video. */
  const receiveFolder = (files: AddedFile[]) => {
    if (files.length === 0) {
      setMessage('There are no videos, photos or audio in that folder.');
      return;
    }
    if (isUpright) {
      player?.pause();
      setIsMediaOpen(true);
    }
    void addFiles(moveInto(files, intoRef.current), { isForList: true });
  };
  const chooseFolder = async (into = '') => {
    intoRef.current = into;
    isForListRef.current = !isSimple;
    const files = await pickFolder();
    if (files) {
      receiveFolder(files);
    } else if (files === undefined) {
      folderInputRef.current?.click();
    }
  };
  const handleFolder = (event: ChangeEvent<HTMLInputElement>) => {
    offerPro();
    const files = readChosenFolder([...(event.target.files ?? [])]);
    event.target.value = '';
    receiveFolder(files);
  };

  /** Android leaves the whole screen to choose files, and then the phone turns upright. */
  const offerPro = () => {
    if (isForListRef.current && isUpright) {
      setOffersPro(true);
    }
  };
  const offerProRef = useRef(offerPro);
  offerProRef.current = offerPro;
  useEffect(() => {
    const inputs = compact([fileInputRef.current, folderInputRef.current]);
    const onCancel = () => offerProRef.current();
    inputs.forEach((input) => input.addEventListener('cancel', onCancel));
    return () => inputs.forEach((input) => input.removeEventListener('cancel', onCancel));
  }, []);

  const handleFiles = (event: ChangeEvent<HTMLInputElement>) => {
    offerPro();
    const files = [...(event.target.files ?? [])].map((file) => ({ file }));
    event.target.value = '';
    void receiveFiles(files);
  };

  const handleDrop = (event: DragEvent) => {
    event.preventDefault();
    setIsDraggingFiles(false);
    const into = isWideMedia ? folder : '';
    void readDroppedFiles(event.dataTransfer).then((files) => (files.length > 0 ? addFiles(moveInto(files, into)) : setMessage('There are no videos, photos or audio in that folder.')));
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

  const openLength = () => {
    setWantsMoreRoom(false);
    editTools.openLength();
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
      openLength();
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
      openLength();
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

  const copiedRef = useRef<CopiedClip | null>(null);
  const copy = (): boolean => {
    const track = selected && getTrack(timeline, selected.trackId);
    // Selected words on the page are copied like everywhere else
    if (!selected || !track || window.getSelection()?.toString()) {
      return false;
    }
    copiedRef.current = { clip: selected, kind: track.kind };
    setMessage('Copied. Paste it at the red line.');
    return true;
  };
  const paste = (): boolean => {
    const copied = copiedRef.current;
    if (!copied) {
      return false;
    }
    if (copied.clip.trackId === VIDEO_TRACK_ID && isVideoLocked) {
      setMessage('That track is locked.');
      return true;
    }
    if (copied.clip.mediaId && !byId[copied.clip.mediaId]) {
      return true;
    }
    const result = pasteClip(timeline, copied, player?.getTime() ?? 0);
    const added = result.timeline.clips.find(({ id }) => id === result.newId);
    change(() => result.timeline);
    setSelectedId(result.newId);
    setMessage(null);
    if (added) {
      // The next one goes right after it
      player?.pause();
      player?.setTimeline(result.timeline);
      player?.seek(added.start + added.duration);
    }
    return true;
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
    } else if (isCommand && key === 'c') {
      return copy();
    } else if (isCommand && key === 'v') {
      return paste();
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
    hasList: !isUpright,
    hasValues: !isCompact && !isSimple,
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
    onAddSong: () => void chooseFiles(['audio'], 'song'),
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
    getCanvas,
  });

  /** On phones the height is the limit, so the video wouldn't get any larger. */
  const canHidePanel = !isSimple && !isCompact;
  /** Only the tabs stay next to the video. */
  const isPanelHidden = wantsMoreRoom && canHidePanel;
  /** With room for it, the list takes the place of the video. The timeline stays, to drag files to it. */
  const isWideMedia = !isCompact && !isSimple && !tool && !isPanelHidden && editTools.page === 'media' && media.length > 0;
  const { setTab } = editTools;
  useEffect(() => {
    if (isPlaying && isWideMedia) {
      setTab('edit');
    }
  }, [isPlaying, isWideMedia, setTab]);
  // A video that was started already opens with its picture
  const startsWithVideoRef = useRef(!isEmpty && !isCompact && !isSimple);
  useLayoutEffect(() => {
    if (startsWithVideoRef.current) {
      startsWithVideoRef.current = false;
      setTab('edit');
    }
  }, [setTab]);

  /** On a phone, songs would open another way to choose files. */
  const chooseFirstFiles = () => void chooseFiles(isCompact ? ['video', 'image'] : ['video', 'audio', 'image']);
  const pressTab = (tab: ToolTab) => {
    if (tab === 'export') {
      openExport();
    } else if (tab === editTools.page && canHidePanel && !isPanelHidden && !editTools.tray) {
      setWantsMoreRoom(true);
    } else if (tab !== 'media' || !isUpright) {
      setWantsMoreRoom(false);
      // The list covers the picture there
      if (tab === 'media' && !isCompact && !isSimple) {
        player?.pause();
      }
      editTools.setTab(tab);
    } else if (media.length > 0) {
      player?.pause();
      setIsMediaOpen(true);
    } else {
      chooseFirstFiles();
    }
  };
  /** A tap on a clip means that someone wants to change it. */
  const selectToEdit = (id: string | null) => {
    select(id);
    if (id && editTools.page === 'media') {
      editTools.setTab('edit');
    }
  };
  const tabs = { page: editTools.page, canExport: length > 0 && progress === null, onTab: pressTab };

  const mediaList = {
    media,
    usedIds,
    progress: progress && t('Adding {done} of {total}', { done: Math.min(progress.done + 1, progress.total), total: progress.total }),
    onAddFiles: () => void chooseFiles(['video', 'audio', 'image'], 'add', folder),
    onAddFolder: canAddFolders ? () => void chooseFolder(folder) : undefined,
    folder,
    onFolder: setFolder,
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
      selectToEdit(hit.id);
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
  const historyButtons = (
    <>
      {iconButton('Undo', Undo2, undo, { isDisabled: !canUndo })}
      {iconButton('Redo', Redo2, redo, { isDisabled: !canRedo })}
    </>
  );
  const snapButton = iconButton('Snap to edges', Magnet, () => setIsSnapping((current) => !current), { isPressed: isSnapping });
  const loadingNotice = copyProgress && <ClipsLoading progress={copyProgress} onStop={stopCopies} onContinue={() => void startCopies()} />;
  const sidePanel = (
    <SidePanel side={isSideways ? 'right' : 'left'} page={editTools.page} heading={editTools.heading} tools={editTools.tools} tray={editTools.tray} onClear={editTools.onClear} notice={loadingNotice}>
      {editTools.page === 'media' && <MediaList {...mediaList} onDrag={isCompact || isSimple ? undefined : setDragged} className={isSideways ? 'flex-none overflow-visible' : undefined} />}
    </SidePanel>
  );
  const placeSelected = (changes: Partial<Clip>, group: string) => selected && change((current) => changeClip(current, selected.id, (clip) => changeAt(clip, getTime(), changes)), `${group}-${selected.id}`);
  /** Only pictures of the main video. What is on top of it has a box of its own. */
  const isMovable = selected?.trackId === VIDEO_TRACK_ID && !getTrack(timeline, VIDEO_TRACK_ID)?.isLocked && (byId[selected.mediaId]?.width ?? 0) > 0;
  /** The red line goes to the selected clip when it's somewhere else. */
  const showSelected = () => {
    const time = player?.getTime() ?? 0;
    if (selected && (time < selected.start || time >= selected.start + selected.duration)) {
      player?.seek(selected.start + Math.min(selected.duration / 2, TICKS_PER_SECOND / 2));
    }
  };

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
      className={cn(
        'editor-layout video-layout fixed inset-0 z-40 bg-white pb-[env(safe-area-inset-bottom)] text-slate-900 dark:bg-slate-950 dark:text-slate-100',
        tool || isUpright ? 'flex' : 'grid grid-rows-[auto_minmax(0,1fr)_auto]',
        !tool && !isUpright && (isSideways ? 'grid-cols-[3.75rem_minmax(0,1fr)]' : 'grid-cols-[4.5rem_minmax(0,1fr)]'),
        !isSideways && 'flex-col',
      )}
    >
      <input ref={fileInputRef} type="file" multiple accept={MEDIA_ACCEPT} onChange={handleFiles} className="hidden" />
      <input ref={folderInputRef} type="file" multiple {...{ webkitdirectory: '' }} onChange={handleFolder} className="hidden" />

      {!tool && (
        <header className={cn('flex shrink-0 items-center gap-0.5 px-2', !isUpright && 'relative col-span-2 border-b border-slate-200 dark:border-slate-800', isSideways ? 'h-11' : 'h-14 lg:px-3')}>
          {iconButton('All videos', ArrowLeft, () => void close())}
          {!isCompact && (
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              onBlur={() => setName((current) => current.trim() || project.name)}
              onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
              aria-label={t('Name of this video')}
              className="min-w-0 max-w-xs flex-1 truncate rounded bg-transparent px-2 py-1.5 text-base font-semibold hover:bg-slate-100 focus:bg-slate-100 focus:outline-none focus:ring-1 focus:ring-sky-500 dark:hover:bg-slate-800 dark:focus:bg-slate-800 lg:text-sm"
            />
          )}
          {isCompact && historyButtons}
          {isSideways && (
            <>
              {clock}
              <div className="absolute left-1/2 -translate-x-1/2">{playButton}</div>
            </>
          )}
          <div className="ml-auto flex items-center">
            {!isCompact && historyButtons}
            {isSideways && (
              <>
                {snapButton}
                {zoomButtons}
              </>
            )}
            <div className="ml-1">
              <ModeSwitch mode={isSimple ? 'simple' : 'pro'} onChange={(mode) => void chooseMode(mode)} />
            </div>
          </div>
        </header>
      )}
      {!tool && isUpright && loadingNotice}

      <div
        data-video-main
        className={cn(
          'grid min-h-0 min-w-0 flex-1 grid-cols-[minmax(0,1fr)]',
          tool?.name === 'tap' && 'hidden',
          !tool && !isUpright && 'col-start-2 row-start-2',
          !tool && isSideways && 'grid-cols-[minmax(0,1fr)_21rem]',
          !tool && !isCompact && !isPanelHidden && (editTools.values ? 'grid-cols-[17rem_minmax(0,1fr)_18rem]' : 'grid-cols-[17rem_minmax(0,1fr)]'),
        )}
      >
        {!isCompact && !tool && !isWideMedia && !isPanelHidden && sidePanel}
        {isWideMedia && (
          <section data-video-media aria-label={t('Media')} className="z-[5] col-span-full col-start-1 row-start-1 flex min-h-0 flex-col bg-white dark:bg-slate-950">
            {loadingNotice}
            <MediaList {...mediaList} onDrag={setDragged} isWide />
          </section>
        )}
        <div className={cn('relative min-h-0 bg-slate-100 dark:bg-[#0d0f0d]', isSideways ? 'p-1.5' : 'p-2.5 sm:p-4', isWideMedia && 'col-start-2 row-start-1')}>
          <div ref={stageRef} data-editor-area inert={isWideMedia} className="isolate flex h-full min-h-0 items-center justify-center overflow-hidden">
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
          {hasOnlyList && !isCompact && !isWideMedia && !isPanelHidden && editTools.page === 'media' && (
            <p className="video-welcome absolute inset-2.5 flex items-center justify-center rounded-lg border-2 border-dashed border-slate-300 px-6 text-center text-sm leading-relaxed text-slate-600 dark:border-slate-700 dark:text-slate-400 sm:inset-4">
              {t('Click a file in the list to add it, or drag it to the timeline.')}
            </p>
          )}
          {isEmpty && !progress && !isLoading && !isWideMedia && !(hasOnlyList && !isCompact && !isPanelHidden && editTools.page === 'media') && (
            <button
              type="button"
              onClick={() => (hasOnlyList ? pressTab('media') : chooseFirstFiles())}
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
          {media.length === 0 && isUpright && isEmpty && !progress && !isLoading && canAddFolders && (
            <div className="absolute inset-x-0 bottom-6 flex justify-center">
              <Button variant="ghost" className="h-11 px-4" onClick={() => void chooseFolder()}>
                <FolderPlus />
                {t('Add a folder')}
              </Button>
            </div>
          )}
          {isPanelHidden && !tool && <div className="absolute inset-x-0 top-0 z-10 bg-white dark:bg-slate-950">{loadingNotice}</div>}
          <div className={cn('pointer-events-none absolute inset-x-0 z-10 flex justify-center px-4', isWideMedia ? 'bottom-4' : 'top-4')}>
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
        {editTools.values && !tool && !isPanelHidden && (
          <aside data-video-values aria-label={t('Every value')} inert={isWideMedia} className={cn('min-h-0 overflow-y-auto border-l border-slate-200 [scrollbar-width:thin] dark:border-slate-800', isWideMedia && 'col-start-3 row-start-1')}>
            {editTools.values}
          </aside>
        )}
        {isSideways && !tool && sidePanel}
      </div>
      {!isUpright && !tool && <SideTabs {...tabs} />}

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
        <div ref={barRef} data-video-tools className={cn('flex min-w-0 shrink-0 flex-col', !isUpright && 'col-start-2 row-start-3', isSideways && 'border-t border-slate-200 dark:border-slate-800')}>
          {!isSideways && (
            <div className="grid h-[3.25rem] shrink-0 grid-cols-[1fr_auto_1fr] items-center border-y border-slate-200 px-2 dark:border-slate-800 lg:px-3">
              <div className="flex items-center">
                {canHidePanel && iconButton(isPanelHidden ? 'Show the tools' : 'Hide the tools', isPanelHidden ? PanelLeftOpen : PanelLeftClose, () => setWantsMoreRoom(!isPanelHidden))}
                {clock}
              </div>
              {playButton}
              <div className="flex items-center justify-end">
                {!isSimple && (
                  <>
                    {iconButton('Split', SquareSplitHorizontal, split, { isDisabled: isEmpty, hint: 'S' })}
                    {iconButton('Freeze', Snowflake, freeze, { isDisabled: isEmpty })}
                    {iconButton('Duplicate', Copy, duplicate, { isDisabled: !selected })}
                    {iconButton('Delete', Trash2, remove, { isDisabled: !selected })}
                    {snapButton}
                  </>
                )}
                {zoomButtons}
              </div>
            </div>
          )}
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
            isCentered={isCompact || canTurn}
            hasNames={!canTurn}
            isSnapping={isSnapping || isSimple}
            beatMarks={isSimple ? NO_MARKS : beatMarks}
            stickyMarks={beatMarks}
            isLow={isSideways}
            isSimple={isSimple}
            onSelect={selectToEdit}
            onChange={change}
            onStepEnd={endStep}
            onCancel={undo}
          />

          {isUpright && <ToolTabs {...tabs} heading={editTools.heading} tools={editTools.tools} tray={editTools.tray} onClear={editTools.onClear} />}
        </div>
      )}

      {askedWay && <TurnNote way={askedWay} canTurn={canTurn} onClose={() => setAskedWay(null)} />}
      {offersPro && !askedWay && <TurnNote way="landscape" canTurn={canTurn} onTurn={() => void chooseMode('pro')} onClose={() => setOffersPro(false)} />}
      {isDraggingFiles && (
        <div className="pointer-events-none absolute inset-2 z-50 flex items-center justify-center rounded-lg border-2 border-sky-500 bg-sky-500/15">
          <p className="rounded-md bg-sky-600 px-3 py-2 text-sm font-medium text-white">{t('Let go to add your clips')}</p>
        </div>
      )}
      {isMediaOpen && isUpright && <MediaDialog {...mediaList} onClose={() => setIsMediaOpen(false)} />}
      {isExportOpen && (
        <ExportDialog
          name={name}
          timeline={timeline}
          byId={byId}
          getMedia={getOpen}
          isSimple={isSimple}
          onShape={(shape) => shape !== timeline.shape && change((current) => setShape(current, shape))}
          onSaveProject={() => {
            setIsExportOpen(false);
            setToSave({ project: { ...project, name, timeline }, media });
          }}
          onClose={() => setIsExportOpen(false)}
        />
      )}
      {toSave && <ProjectFileDialog saved={toSave} onClose={() => setToSave(null)} />}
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
            void addFiles(tooLarge.files, { isLayer: tooLarge.isLayer, isSong: tooLarge.isSong, isForList: tooLarge.isForList, isSure: true });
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
