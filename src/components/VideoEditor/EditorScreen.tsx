import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent, type PointerEvent, type RefObject } from 'react';
import {
  ArrowLeft,
  ArrowRightToLine,
  BoxSelect,
  ClipboardPaste,
  Copy,
  CopyPlus,
  FolderOpen,
  FolderPlus,
  Gauge,
  Magnet,
  Maximize2,
  PanelLeftClose,
  PanelLeftOpen,
  Pause,
  Minus,
  Pencil,
  Play,
  Plus,
  Maximize,
  Minimize,
  Redo2,
  Search,
  Settings,
  SquareSplitHorizontal,
  Timer,
  Trash2,
  Undo2,
  Volume2,
  Wand2,
  X,
  ZoomIn,
  ZoomOut,
  type LucideIcon,
} from 'lucide-react';
import { clamp, compact, keyBy, partition, pick, sumBy, union, without } from 'lodash-es';
import { useStore } from '@nanostores/react';
import { DropIn } from '@/components/Editor/MotionParts';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { DRAFT_ID, getUsedCutouts, holdCutout, holdCutouts, isBehindThroughout, putBehind } from '@/lib/videoEditor/behind';
import { fillCuts, getBeatMarks, matchCuts, snapTaps, type BeatMark, type Pace } from '@/lib/videoEditor/beatCuts';
import { findFrameRate } from '@/lib/videoEditor/frameRates';
import { getCaptionLines } from '@/lib/videoEditor/captions';
import { checkColors } from '@/lib/videoEditor/colorCheck';
import { $editorMode, changeEditorMode, type EditorMode } from '@/lib/videoEditor/editorMode';
import { getEditedAlbum } from '@/lib/albumEdit';
import { canAddFolders, opensWithoutAsking, pickFolder, pickLinkedFiles, readChosenFolder, readDroppedFiles, type AddedFile, type FileKind } from '@/lib/videoEditor/linkedFiles';
import { isSound, MEDIA_ACCEPT, SOUND_ACCEPT } from '@/lib/videoEditor/media';
import { getLayerSize, isOnLayer } from '@/lib/videoEditor/layerBox';
import { createPainter } from '@/lib/videoEditor/painter';
import { savesPower } from '@/lib/videoEditor/powerSaving';
import { arrive, GLIDE, leaveCopy } from '@/lib/motion';
import { prefersLessMotion } from '@/lib/preferences';
import { changeAt, holdAt } from '@/lib/videoEditor/moves';
import { Player } from '@/lib/videoEditor/player';
import { getLayersAt, getZoom } from '@/lib/videoEditor/scene';
import { closeMeter } from '@/lib/videoEditor/autoColor';
import { addReportDetails } from '@/lib/report/describeDevice';
import { noteStep } from '@/lib/report/lastSteps';
import { ProjectError } from '@/lib/videoEditor/convertProject';
import { describeChange } from '@/lib/videoEditor/describeChange';
import { describeClips } from '@/lib/videoEditor/describeClips';
import { $preview } from '@/lib/videoEditor/lightPreview';
import { startSteps } from '@/lib/videoEditor/colorSteps';
import { startKeep } from '@/lib/videoEditor/keepInPlace';
import { readView, saveView } from '@/lib/videoEditor/lastView';
import { getCamera, withoutColors } from '@/lib/videoEditor/looks';
import { $luts, reloadLuts } from '@/lib/videoEditor/luts';
import { findStripCell } from '@/lib/videoEditor/strips';
import type { ProjectToSave } from '@/lib/videoEditor/projectFile';
import { $mediaSort } from '@/lib/videoEditor/sortMedia';
import { clearRemoved, deleteCutouts, deleteProject, getFreeSpace, isRemoved, isStorageFull, listCutouts, saveCutout, updateProject } from '@/lib/videoEditor/storage';
import {
  addLayer,
  addMedia,
  addVoice,
  canSplit,
  createReel,
  changeClip,
  duplicateClips,
  pasteClips,
  type CopiedClip,
  freezeFrame,
  getEnd,
  getLength,
  getRoomToGrow,
  getSources,
  getSpeed,
  getTrack,
  getTrackClips,
  getVideoClipAt,
  getVideoClips,
  hasOnlyWholeClips,
  isEffectBlock,
  NO_END,
  removeClips,
  removeFile,
  removeVideos,
  setClipLength,
  setShape,
  sortClips,
  setVideos,
  silence,
  splitClip,
  trimEnd,
  updateClip,
  VIDEO_TRACK_ID,
  createId,
  type FilePart,
  type NewClip,
  type VideoPart,
} from '@/lib/videoEditor/timeline';
import { isSongFile, SHAPE_RATIOS, TICKS_PER_SECOND, toSeconds, toTicks, type Clip, type Cutout, type Media, type Timeline, type VideoProject, type Shape } from '@/lib/videoEditor/types';
import { isFullForTurning, releaseScreen, turnScreen, type Way } from '@/lib/videoEditor/turnScreen';
import { FIRST_TIME, mustStopOffline } from '@/lib/offline';
import { getFollowReadiness } from '@/lib/videoEditor/readiness';
import { useFullScreen } from '@/hooks/useFullScreen';
import { useWatching } from './useWatching';
import { useReadiness } from '@/hooks/useReadiness';
import { cn } from '@/lib/utils';
import BeatDialog from './BeatDialog';
import { Tip } from './controls';
import ClipLength from './ClipLength';
import ClipMenu, { type MenuAction } from './ClipMenu';
import ExportDialog from './ExportDialog';
import ClipsLoading from './ClipsLoading';
import FailedFiles from './FailedFiles';
import FileInfo from './FileInfo';
import FilePreview, { EmptyPreview, pressPlayerKey, type FilePreviewHandle } from './FilePreview';
import { formatFrames, formatTime } from './formatTime';
import FrameBox from './FrameBox';
import { getMark, useGuide, type GuideAnswers } from './Guide';
import { SidePanel, SideTabs } from './LandscapeTools';
import LayerBox from './LayerBox';
import { AtRedLine, PathDrawer, WhileShown } from './MoveTools';
import LineSwitch from './LineSwitch';
import MediaDialog from './MediaDialog';
import MediaList, { listShown } from './MediaPanel';
import MissingClips from './MissingClips';
import ModeSwitch from './ModeSwitch';
import QuickPick from './QuickPick';
import BehindTool from './BehindTool';
import RecordVoice from './RecordVoice';
import SpaceDialog from './SpaceDialog';
import TapCuts from './TapCuts';
import TimelineView, { type TimelineHandle } from './Timeline';
import TitleLength from './TitleLength';
import ToolTabs, { type ToolTab } from './ToolTabs';
import { useToolSearch } from './useToolSearch';
import TurnNote from './TurnNote';
import { ColorPicker } from './ColorChange';
import { $chosenStep, USUAL_EDGE } from './ColorSteps';
import WatchBar from './WatchBar';
import type { ValuePart } from './Inspector';
import { useEditTools, type ObjectPurpose } from './useEditTools';
import { useMediaQuery } from './useMediaQuery';
import ProjectFileDialog from './ProjectFileDialog';
import { useProjectMedia, type FailedFile } from './useProjectMedia';
import { useTimelineHistory } from './useTimelineHistory';
import { growFrom, tellWhenPainted } from './videoMotion';

interface EditorScreenProps {
  project: VideoProject;
  /** What a new video begins with. */
  firstFiles?: AddedFile[];
  /** The questions that make a first version of the video come first. */
  isGuided: boolean;
  /** The answers stay, for as long as the video does too. */
  onGuideLeave: (leftAt: string) => void;
  onGuideEnd: () => void;
  /** What was answered the last time. */
  guideAnswers?: Partial<GuideAnswers>;
  onGuideAnswers: (answers: GuideAnswers) => void;
  /** Where its picture was in the list. */
  from: DOMRect | null;
  /** Right away, while saving can take a moment. */
  onChange: (id: string, changes: Partial<VideoProject>) => void;
  /** Something could close the page, so it shouldn't open this video again by itself. */
  onRisk: () => void;
  onClose: () => void;
  /** Goes back like the arrow does, for the phone's back button. Says whether the video is still open. */
  leaveRef: RefObject<(() => boolean) | null>;
}

const SAVE_DELAY_MS = 400;
const COVER_DELAY_MS = 4_000;
/** A browser that closes by itself doesn't say so first. */
const VIEW_DELAY_MS = 1_000;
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

const FIXED_LINE_KEY = 'everspass-video-editor-fixed-line';

const readFixedLine = (): boolean => {
  try {
    return localStorage.getItem(FIXED_LINE_KEY) === 'yes';
  } catch {
    return false;
  }
};
const saveFixedLine = (isFixed: boolean): void => {
  try {
    localStorage.setItem(FIXED_LINE_KEY, isFixed ? 'yes' : 'no');
  } catch {
    // Still used until the page closes
  }
};

/** How much one press of an arrow key moves the line above the timeline, in pixels. */
const LINE_STEP = 24;
const LOWEST_TIMELINE = 72;
const HEIGHT_KEY = 'everspass-video-editor-timeline-height';
/** On phones, this much of the video always stays. In pixels. */
const LOWEST_VIDEO = { upright: 128, sideways: 96 };
/** How far past its lowest height the timeline is pulled until only the video is left. In pixels. */
const PULL_AWAY = 36;

const readTimelineHeight = (key: string): number | null => {
  try {
    return Number(localStorage.getItem(key)) || null;
  } catch {
    return null;
  }
};
const saveTimelineHeight = (key: string, height: number | null): void => {
  try {
    if (height === null) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, String(height));
    }
  } catch {
    // Still used until the page closes
  }
};

/** A file that was just taken out of the list, and how the video was right after it. */
interface RemovedFile {
  id: string;
  timeline: Timeline;
  /** Its clips went too, which is a step in the history. */
  hadClips: boolean;
}

/** What someone chooses files for. */
type FilePurpose = 'add' | 'song' | 'new song' | 'layer' | 'missing';

/** What the menu belongs to: files of the list, or the selected clip and the timeline. */
interface OpenMenu {
  x: number;
  y: number;
  files?: Media[];
  isOnHead?: boolean;
}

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
  name: 'pick' | 'tap' | 'voice' | 'behind' | 'object';
  timeline: Timeline;
  /** What it can fill the video with. */
  sources: VideoPart[];
  /** The title that goes behind something, and the moment that shows first. */
  title?: { clip: Clip; start: number };
  /** Why someone chooses an object in that clip, and the color step it's for when there is one already. */
  object?: { purpose: ObjectPurpose; stepId?: string };
}

/** These happen at the red line, so it stays there. */
const STAYS_AT_LINE: (OpenTool['name'] | undefined)[] = ['voice', 'behind', 'object'];

const EditorScreen = ({ project, firstFiles, isGuided, onGuideLeave, onGuideEnd, guideAnswers, onGuideAnswers, from, onChange, onRisk, onClose, leaveRef }: EditorScreenProps) => {
  const { t, lang } = usePageText();
  const isSideways = useMediaQuery(SIDEWAYS);
  const isNarrow = useMediaQuery('(max-width: 899px)');
  const isCompact = isNarrow || isSideways;
  const canTurn = useMediaQuery('(pointer: coarse)');
  const fullScreen = useFullScreen();
  const { timeline, before, after, canUndo, canRedo, change, endStep, undo, redo } = useTimelineHistory(project.timeline);
  const { media: allMedia, byId, isLoading, drawingIds, progress, copyProgress, startCopies, stopCopies, isStorageLow, missing, unopened, getOpen, getShown, stillCount, improve, setIsRemoved, add, allowAccess, findAgain, setIsPaused } = useProjectMedia(project.id);
  const isUpright = isCompact && !isSideways;
  const savedMode = useStore($editorMode);
  // Upright there's no room for every control. Sideways there is, also for people who only turned their phone
  const isSimple = isUpright || (savedMode === 'simple' && !isSideways);
  const [name, setName] = useState(project.name);
  /** Where someone was the last time. The questions always begin at their own place. */
  const [lastView] = useState(() => (isGuided || firstFiles ? null : readView(project.id)));
  /** The one that was clicked last is the last one. */
  const [selectedIds, setSelectedIds] = useState<string[]>(() => (lastView?.selectedIds ?? []).filter((id) => project.timeline.clips.some((clip) => clip.id === id)));
  /** A sentence of the captions, while no clip is selected. */
  const [captionId, setCaptionId] = useState<string | null>(null);
  const setSelectedId = useCallback((id: string | null) => {
    setSelectedIds(id ? [id] : []);
    setCaptionId(null);
  }, []);
  const [player, setPlayer] = useState<Player | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isSnapping, setIsSnapping] = useState(true);
  /** With a mouse, people choose whether the red line moves or the timeline under it. */
  const [isLineFixed, setIsLineFixed] = useState(readFixedLine);
  const [isExportOpen, setIsExportOpen] = useState(false);
  /** The video as it was when someone wanted it as a file. */
  const [toSave, setToSave] = useState<ProjectToSave | null>(null);
  /** Something reads whole clips, so background work waits. */
  const [isImproving, setIsImproving] = useState(false);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [failed, setFailed] = useState<FailedFile[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  /** The shape most of the first clips have, when the video has another one. */
  const [offeredShape, setOfferedShape] = useState<Shape | null>(null);
  const [isFindingOpen, setIsFindingOpen] = useState(false);
  const [hasWrongFiles, setHasWrongFiles] = useState(false);
  const [isBeatOpen, setIsBeatOpen] = useState(false);
  /** Only on a phone that is held upright. Everywhere else the list has a tab next to the video. */
  const [isMediaOpen, setIsMediaOpen] = useState(false);
  const [aboutId, setAboutId] = useState<string | null>(null);
  /** The folder of the list that is open, or an empty text for the top of it. */
  const [folder, setFolder] = useState('');
  const [wantsMoreRoom, setWantsMoreRoom] = useState(false);
  /** On a phone that is held sideways, the tools and the video get the room of the tabs. */
  const [wantsNoTabs, setWantsNoTabs] = useState(false);
  /** Where the video was before the tabs next to it went away or came back. */
  const frameBeforeRef = useRef<DOMRect | null>(null);
  const sideTabsRef = useRef<HTMLElement>(null);
  const makeRoom = (wantsRoom: boolean) => {
    setWantsMoreRoom(wantsRoom);
  };
  const hideTabs = (isHiding: boolean) => {
    if (isHiding && sideTabsRef.current) {
      leaveCopy(sideTabsRef.current, { to: { transform: 'translateX(-100%)' }, duration: 240 });
    }
    frameBeforeRef.current = frameRef.current?.getBoundingClientRect() ?? null;
    setWantsNoTabs(isHiding);
  };
  /** How to hold the phone for what someone chose, when the screen doesn't turn by itself. */
  const [askedWay, setAskedWay] = useState<Way | null>(null);
  /** Only a tap can turn the screen again, so someone who was in Pro gets a button for it. */
  const [offersPro, setOffersPro] = useState(false);
  /** What is on its way from the list to the timeline. */
  const [dragged, setDragged] = useState<(Media & NewClip)[] | null>(null);
  /** The button for a title is on its way to the timeline. */
  const [isTitleDragged, setIsTitleDragged] = useState(false);
  /** The files of the list that are picked. */
  const [pickedIds, setPickedIds] = useState<string[]>([]);
  /** Only one file can be watched, or removed with a key. */
  const pickedId = pickedIds.length === 1 ? pickedIds[0] : null;
  const setPickedId = useCallback((id: string | null) => setPickedIds(id ? [id] : []), []);
  /** The keys are for those files, and not for the timeline. */
  const [isOnFile, setIsOnFile] = useState(false);
  /** The piece that someone chose of each file, for as long as the video is open. */
  const [parts, setParts] = useState<Record<string, FilePart | undefined>>({});
  const [removed, setRemoved] = useState<RemovedFile | null>(null);
  /** Pictures a second of the video, for the clock. */
  const [videoRate, setVideoRate] = useState(30);
  /** How high someone made the timeline, so the video gets the rest. */
  // A phone has room for another height than a computer, and another one again when it's turned
  const heightKey = isSideways ? `${HEIGHT_KEY}-sideways` : isUpright ? `${HEIGHT_KEY}-phone` : HEIGHT_KEY;
  const [heights, setHeights] = useState<Record<string, number | null>>({});
  const timelineHeight = heightKey in heights ? heights[heightKey] : readTimelineHeight(heightKey);
  const setTimelineHeight = (height: number | null) => {
    setHeights((current) => ({ ...current, [heightKey]: height }));
    saveTimelineHeight(heightKey, height);
  };
  /** Only the video shows, as large as it can be. */
  const { isWatching, watch: watchVideo, watchFull, stopWatching } = useWatching(fullScreen);
  const [isPulledAway, setIsPulledAway] = useState(false);
  const [menu, setMenu] = useState<OpenMenu | null>(null);
  /** The title whose length someone is changing. */
  const [lengthId, setLengthId] = useState<string | null>(null);
  /** A tool that opens as soon as the tools show. */
  const [askedTool, setAskedTool] = useState<string | null>(null);
  const [isComparing, setIsComparing] = useState(false);
  const following = useReadiness(getFollowReadiness);
  const mustWaitForFollowing = () => following === 'later' && mustStopOffline(t(FIRST_TIME));
  const [tool, setTool] = useState<OpenTool | null>(null);
  /** The questions stay until someone leaves them, also when the video is made. */
  const [isInGuide, setIsInGuide] = useState(isGuided);
  /** How the video was when someone left the questions. They would replace what was changed since. */
  const [leftAt, setLeftAt] = useState(guideAnswers?.leftAt);
  const canGoBack = useMemo(() => leftAt !== undefined && getMark(timeline) === leftAt, [leftAt, timeline]);
  const endGuideRef = useRef(onGuideEnd);
  useEffect(() => {
    // Undo doesn't go back further than this
    if (leftAt !== undefined && !canGoBack) {
      setLeftAt(undefined);
      endGuideRef.current();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  /** The files of a new video that aren't in it yet. */
  const [toAdd, setToAdd] = useState(firstFiles?.length ? firstFiles : null);
  /** Clips that need more room than there is. */
  const [tooLarge, setTooLarge] = useState<{ files: AddedFile[]; isLayer: boolean; isSong: boolean; replacesSong: boolean; isFirst: boolean; isForList: boolean; needed: number; free: number } | null>(null);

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
  const previewRef = useRef<FilePreviewHandle>(null);
  const timeListenersRef = useRef(new Set<(time: number) => void>());
  const byIdRef = useRef(byId);
  byIdRef.current = byId;
  const timelineRef = useRef(timeline);
  timelineRef.current = timeline;

  const captionLine = selectedIds.length === 0 && captionId ? getCaptionLines(timeline).find(({ id }) => id === captionId) : undefined;
  const selectedClips = useMemo(() => timeline.clips.filter(({ id }) => selectedIds.includes(id)), [selectedIds, timeline.clips]);
  /** Only when it's the only one, because most tools change one clip. */
  const selected = selectedClips.length === 1 ? selectedClips[0] : undefined;
  const usedIds = useMemo(() => new Set(timeline.clips.map(({ mediaId }) => mediaId)), [timeline.clips]);
  // Undo can bring back a clip of a file that was removed, and then the file is there again too
  const media = useMemo(() => allMedia.filter((item) => !isRemoved(item) || usedIds.has(item.id)), [allMedia, usedIds]);
  const length = getLength(timeline);
  const isEmpty = timeline.clips.length === 0;
  const ratio = SHAPE_RATIOS[timeline.shape];
  /** Files that were added but aren't used don't have to be found. */
  const waiting = missing.filter(({ id }) => timeline.clips.some(({ mediaId }) => mediaId === id));
  const needsAccess = waiting.some(({ reason }) => reason === 'access');

  /** In the pro mode the clock counts every picture. */
  const formatClock = (time: number): string => (isSimple ? formatTime(time, true) : formatFrames(time, videoRate));
  const formatClockRef = useRef(formatClock);
  formatClockRef.current = formatClock;
  useEffect(() => {
    let isCurrent = true;
    void findFrameRate(timeline, getOpen).then((rate) => isCurrent && setVideoRate(rate));
    return () => {
      isCurrent = false;
    };
  }, [getOpen, isLoading, timeline]);

  const hasReturnedRef = useRef(false);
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
      }), getShown, timelineRef.current, {
        onTime: (time) => {
          if (clockRef.current) {
            clockRef.current.textContent = formatClockRef.current(time);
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
      // Only the first time, because it can start again while the video is open
      if (lastView && !hasReturnedRef.current) {
        created.seek(Math.min(lastView.time, getLength(timelineRef.current)));
      }
      hasReturnedRef.current = true;
      setPlayer(created);
      return () => created.dispose();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'The video preview could not start.');
    }
  }, [getShown, lastView, setIsPaused]);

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
  const isGuideOpen = isInGuide && !(isEmpty && !toAdd && !progress && !isLoading);
  const guide = useGuide({
    isOpen: isGuideOpen,
    saved: guideAnswers,
    onAnswers: onGuideAnswers,
    timeline,
    byId,
    getOpen,
    player,
    isPlaying,
    isAdding: isLoading || toAdd !== null || progress !== null,
    change,
    onAddSong: () => void chooseFiles(['audio'], 'song'),
    onAddClips: () => void chooseFiles(['video', 'image']),
    onMade: (title) => {
      endStep();
      if (title && name === madeNameRef.current) {
        setName(title);
      }
    },
    onLeave: () => leaveGuide(),
    onClose: () => void close(),
    onExport: () => openExport(),
  });
  const beatMarks = useMemo(() => getBeatMarks(timeline, byId), [byId, timeline]);
  const shown = useMemo(() => guide.timeline ?? tool?.timeline ?? (isComparing ? withoutColors(timeline) : timeline), [guide.timeline, isComparing, timeline, tool]);
  useEffect(() => player?.setTimeline(shown), [player, shown]);
  // Tables are read from storage, which can be after the first picture
  useEffect(() => $luts.listen(() => player?.redraw()), [player]);
  useEffect(() => closeMeter, []);
  useEffect(() => addReportDetails(() => describeClips(compact(byIdRef.current ? Object.keys(byIdRef.current).map(getOpen) : []))), [getOpen]);
  // What waits at the red line was made the other way
  useEffect(() => $preview.listen(() => player?.refresh()), [player]);
  // Swiping sideways with two fingers would go back a page, and out of the video, in the middle of an edit
  useEffect(() => {
    const { style } = document.documentElement;
    const before = style.overscrollBehaviorX;
    style.overscrollBehaviorX = 'none';
    return () => {
      style.overscrollBehaviorX = before;
    };
  }, []);

  useEffect(() => {
    let isCurrent = true;
    const used = getUsedCutouts(project.timeline);
    void listCutouts(project.id)
      .then((all) => {
        const [kept, old] = partition(all, ({ id }) => used.has(id));
        if (isCurrent) {
          holdCutouts(kept);
          player?.redraw();
        }
        // Undo can't bring these back anymore, since the video was opened again
        return old.length > 0 ? deleteCutouts(project.id, old.map(({ id }) => id)) : undefined;
      })
      .catch(() => undefined);
    return () => {
      isCurrent = false;
    };
    // Only when the video opens, or what was made since then would be gone
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id, player]);

  const lastToolRef = useRef(tool);
  useEffect(() => {
    const last = lastToolRef.current;
    lastToolRef.current = tool;
    // Talking happens at the red line, so it stays there
    if (last !== tool && !STAYS_AT_LINE.includes((tool ?? last)?.name)) {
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
    if (readyCount + stillCount > 0 && !isPlayingRef.current) {
      player?.redraw();
    }
  }, [player, readyCount, stillCount]);
  // Files that were found again can be the ones that show
  useEffect(() => {
    if (!isPlayingRef.current) {
      player?.redraw();
    }
  }, [missing, player]);

  // Every layout has a clock of its own, which starts at zero
  useLayoutEffect(() => {
    if (clockRef.current && player) {
      clockRef.current.textContent = formatClockRef.current(player.getTime());
    }
  }, [isCompact, isSideways, isSimple, player, videoRate]);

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
    } catch (error) {
      setMessage(
        error instanceof ProjectError && error.problem === 'newer'
          ? "This project was changed in another tab with a newer version of EversPass. Reload the page, because changes made here aren't saved."
          : "Your latest changes couldn't be saved in this browser.",
      );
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
  const needsCover = !project.thumbnail && !isEmpty && !isPlaying && !tool && !isGuideOpen;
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
    keepViewRef.current();
    if (isEmpty && !isLoading && allMedia.length === 0) {
      // Nothing was ever added, so there's nothing to keep
      pendingRef.current = null;
      await deleteProject(project.id).catch(() => undefined);
      await reloadLuts();
      onClose();
      return;
    }
    // Leaving doesn't wait for any of this, because it can take seconds with large clips
    void flushSave()
      .then(() => clearRemoved(project.id))
      .catch(() => undefined);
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
    leaveRef.current = () => {
      const isStaying = guide.goBack();
      if (!isStaying) {
        void close();
      }
      return isStaying;
    };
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

  /** What a video is called until someone names it. */
  const madeNameRef = useRef(project.name);
  /** When it was filmed says more than another "My video". */
  const nameAfter = (items: Media[]) => {
    const filmed = compact(items.map(({ filmedAt }) => filmedAt));
    if (filmed.length > 0 && name === madeNameRef.current) {
      madeNameRef.current = new Intl.DateTimeFormat(lang, { month: 'long', day: 'numeric' }).format(Math.min(...filmed));
      setName(madeNameRef.current);
    }
  };

  const leaveGuide = () => {
    const mark = getMark(timeline);
    setIsInGuide(false);
    setLeftAt(mark);
    onGuideLeave(mark);
    endStep();
    player?.pause();
    player?.seek(0);
    editTools.setTab('edit');
    requestAnimationFrame(() => timelineViewRef.current?.fit());
  };
  const returnToGuide = () => {
    player?.pause();
    player?.seek(0);
    setSelectedId(null);
    // The questions only exist in Simple, and a phone turns for Pro
    if (savedMode === 'pro') {
      void chooseMode('simple');
    }
    setLeftAt(undefined);
    setIsInGuide(true);
  };

  const addFiles = async (all: AddedFile[], { allowsRisky = false, isLayer = false, isSong = false, isSure = false, isFirst = false, replacesSong = false, isForList = !isSimple || all.some((added) => added.folder) } = {}) => {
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
      setTooLarge({ files, isLayer, isSong, replacesSong, isFirst, isForList, needed, free });
      return;
    }
    player?.pause();
    // In the pro mode they wait in the list, and someone decides where they go
    if (isForList && !isLayer && !isSong) {
      noteStep('added clips');
      editTools.setTab('media');
      makeRoom(false);
      const hadFiles = media.length > 0;
      const added: Media[] = [];
      const problems = await add({ files, allowsRisky, isForList, onAdded: (item) => added.push(item) });
      setFailed(problems);
      if (isFirst) {
        nameAfter(added);
        const [tall, wide] = partition(added.filter(({ width }) => width > 0), ({ width, height }) => height > width);
        change((current) => setShape(current, wide.length > tall.length ? 'landscape' : 'portrait'));
        endStep();
      }
      if (!isCompact && !hadFiles && problems.length < files.length) {
        setMessage(canTurn ? 'Your files are in the list. Tap one to add it, or drag it to the timeline.' : 'Your files are in the list. Drag one to the timeline, or double click it.');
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
    const goesToEnd = !wasEmpty && !isLayer && !isInGuide && files.some(({ file }) => !isSound(file));
    if (goesToEnd) {
      // The clips that are coming show up there
      player?.seek(firstNew);
    }
    const added: Media[] = [];
    const newIds: string[] = [];
    const isNewSong = replacesSong || (isSong && isInGuide);
    let hasRepeated = false;
    const problems = await add({
      files: isNewSong ? files.slice(0, 1) : files,
      isLayer,
      allowsRisky,
      onAdded: (item) => {
        added.push(item);
        if (isNewSong && item.kind === 'music') {
          const old = timelineRef.current.clips.filter(({ mediaId }) => isSongFile(byIdRef.current[mediaId]));
          timelineRef.current = removeClips(timelineRef.current, old.map(({ id }) => id));
          place(item, 0, group);
          return;
        }
        // The questions are about each clip, so there it can only be in the video once
        if (isInGuide && item.kind !== 'music' && timelineRef.current.clips.some(({ mediaId }) => mediaId === item.id)) {
          hasRepeated = true;
          return;
        }
        if (isLayer && item.kind !== 'music') {
          const result = addLayer(timelineRef.current, item, player?.getTime() ?? 0);
          timelineRef.current = result.timeline;
          change(() => result.timeline, group);
          setSelectedId(result.newId);
        } else if (item.kind !== 'music') {
          videoTime = place(item, videoTime, group);
          const newest = getVideoClips(timelineRef.current).find(({ start, duration }) => start + duration === videoTime);
          if (newest) {
            newIds.push(newest.id);
            // The questions never change the order, so there a forgotten clip can go where it was filmed
            const inOrder = isInGuide ? sortClips(timelineRef.current, 'date', { ...byIdRef.current, ...keyBy(added, 'id') }) : sortClips(timelineRef.current, 'date', keyBy(added, 'id'), newIds);
            timelineRef.current = inOrder;
            change(() => inOrder, group);
          }
        } else {
          place(item, musicTime, group);
        }
      },
    });
    if (isFirst) {
      nameAfter(added);
    }
    endStep();
    setFailed(problems);
    if (hasRepeated) {
      setMessage(files.length === 1 ? 'That clip is already in your video.' : 'Some of those clips are already in your video.');
    }
    if (wasEmpty && !isInGuide) {
      const [tall, wide] = partition(added.filter(({ width }) => width > 0), ({ width, height }) => height > width);
      const theirs: Shape = wide.length > tall.length ? 'landscape' : 'portrait';
      setOfferedShape(tall.length !== wide.length && theirs !== timelineRef.current.shape ? theirs : null);
    }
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
  const receiveFiles = (files: AddedFile[]) => (purposeRef.current === 'missing' ? find(files) : addFiles(moveInto(files, intoRef.current), { isLayer: purposeRef.current === 'layer', isSong: purposeRef.current === 'song' || purposeRef.current === 'new song', ...(purposeRef.current === 'new song' && { replacesSong: true }), isForList: isForListRef.current }));

  // A new video adds its clips as soon as it's open
  const hasAddedFirstRef = useRef(false);
  const addFirstRef = useRef<() => void>(() => undefined);
  addFirstRef.current = () => {
    if (toAdd && !hasAddedFirstRef.current) {
      hasAddedFirstRef.current = true;
      void addFiles(toAdd, { isFirst: true, isForList: savedMode === 'pro' && !isUpright && !getEditedAlbum(project.id) }).finally(() => setToAdd(null));
    }
  };
  useEffect(() => {
    if (!isLoading && player) {
      addFirstRef.current();
    }
  }, [isLoading, player]);

  /** Files are here, but nobody put one in the video yet. */
  const hasOnlyList = isEmpty && media.some(({ kind }) => kind !== 'music');

  const withPart = (item: Media): Media & NewClip => {
    const part = parts[item.id];
    return part ? { ...item, part } : item;
  };

  /** Puts files from the list into the video: songs at the red line, and everything else at the end. */
  const putInVideo = (items: Media[], isAtHead = false) => {
    const [first] = items;
    if (!first) {
      return;
    }
    if (first.kind !== 'music' && getTrack(timelineRef.current, VIDEO_TRACK_ID)?.isLocked) {
      setMessage('That track is locked.');
      return;
    }
    const time = isAtHead ? (player?.getTime() ?? 0) : getPlace(first.kind);
    const wasEmpty = timelineRef.current.clips.length === 0;
    const result = addMedia(timelineRef.current, items.map(withPart), time);
    timelineRef.current = result.timeline;
    change(() => result.timeline);
    const last = result.timeline.clips.find(({ id }) => id === result.ids.at(-1));
    if (first.kind !== 'music' && last) {
      player?.setTimeline(result.timeline);
      // The next one goes right after it
      player?.seek(isAtHead ? last.start + last.duration : time);
    }
    if (wasEmpty) {
      requestAnimationFrame(() => timelineViewRef.current?.fit());
    }
  };

  const dropMedia = (next: Timeline, start: number, newIds: string[]) => {
    const wasEmpty = timelineRef.current.clips.length === 0;
    setDragged(null);
    change(() => next);
    setSelectedIds(newIds);
    if (newIds.length > 1) {
      setIsOnFile(false);
    }
    player?.seek(start);
    if (wasEmpty) {
      requestAnimationFrame(() => timelineViewRef.current?.fit());
    }
  };

  /** For new clips, or for the ones that are missing. */
  const chooseFiles = async (kinds: FileKind[], purpose: FilePurpose = 'add', into = '') => {
    purposeRef.current = purpose;
    intoRef.current = into;
    isForListRef.current = !isSimple && !isInGuide;
    const files = opensWithoutAsking(kinds) ? await pickLinkedFiles(kinds, t('Videos, photos and audio')) : null;
    if (files) {
      offerProRef.current();
      await receiveFiles(files);
    } else if (fileInputRef.current) {
      fileInputRef.current.accept = kinds.length > 2 ? MEDIA_ACCEPT : kinds.map((kind) => (kind === 'audio' ? SOUND_ACCEPT : `${kind}/*`)).join();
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
    // Letting go over the picture means the same as adding it
    const isOnPicture = event.target instanceof Node && stageRef.current?.parentElement?.contains(event.target);
    if (isTitleDragged) {
      setIsTitleDragged(false);
      if (isOnPicture) {
        editTools.addTitle();
      }
      return;
    }
    if (dragged) {
      setDragged(null);
      if (isOnPicture) {
        putInVideo(dragged);
      }
      return;
    }
    const into = isWideMedia ? folder : '';
    void readDroppedFiles(event.dataTransfer).then((files) => (files.length > 0 ? addFiles(moveInto(files, into)) : setMessage('There are no videos, photos or audio in that folder.')));
  };

  /** Selecting a clip closed the list, so it comes back after deleting it. */
  const cameFromMediaRef = useRef(false);

  const split = () => {
    if (captionLine) {
      editTools.captions.splitLine();
      return;
    }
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
    makeRoom(false);
    editTools.openLength();
  };
  const freeze = () => {
    const time = player?.getTime() ?? 0;
    const target = selected && !selected.text && !isEffectBlock(selected) && !selected.isSound && time >= selected.start && time < selected.start + selected.duration ? selected : getVideoClipAt(timeline, time);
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
    if (captionLine) {
      editTools.captions.removeLine();
      return;
    }
    const ids = selectedClips.filter(({ trackId }) => selectedClips.length === 1 || !getTrack(timeline, trackId)?.isLocked).map(({ id }) => id);
    if (ids.length > 0) {
      change((current) => removeClips(current, ids));
      setSelectedId(null);
      if (cameFromMediaRef.current) {
        editTools.setTab('media');
      }
      cameFromMediaRef.current = false;
    }
  };

  const duplicate = () => {
    if (selectedClips.length > 0) {
      const result = duplicateClips(timeline, selectedClips.map(({ id }) => id));
      change(() => result.timeline);
      setSelectedIds(result.newIds);
    }
  };

  /** Everything that isn't locked. */
  const selectAll = () => {
    setIsOnFile(false);
    setSelectedIds(timeline.clips.filter(({ trackId }) => !getTrack(timeline, trackId)?.isLocked).map(({ id }) => id));
  };
  const selectMore = (id: string, isRange: boolean) => {
    setIsOnFile(false);
    const clip = timeline.clips.find((item) => item.id === id);
    const last = timeline.clips.find((item) => item.id === selectedIds.at(-1));
    if (isRange && clip && last && clip.trackId === last.trackId) {
      const row = getTrackClips(timeline, clip.trackId).map((item) => item.id);
      const [from, to] = [row.indexOf(id), row.indexOf(last.id)].sort((a, b) => a - b);
      // The same one stays the start of the next range
      setSelectedIds([...without(union(selectedIds, row.slice(from, to + 1)), last.id), last.id]);
    } else {
      setSelectedIds(selectedIds.includes(id) && !isRange ? without(selectedIds, id) : union(selectedIds, [id]));
    }
  };

  const takeOut = (file: Media) => {
    const clips = timeline.clips.filter(({ mediaId }) => mediaId === file.id);
    if (clips.some(({ trackId }) => getTrack(timeline, trackId)?.isLocked)) {
      setMessage('That track is locked.');
      return;
    }
    const next = removeFile(timeline, file.id);
    change(() => next);
    void setIsRemoved(file.id, true);
    setPickedId(null);
    setIsOnFile(false);
    setRemoved({ id: file.id, timeline: next, hadClips: next !== timeline });
    if (file.isVoice) {
      setMessage('Your recording is out of this project.');
    } else {
      setMessage(clips.length > 0 ? 'The file and its clips are out of this project. The original stays on your device.' : 'The file is out of this project. The original stays on your device.');
    }
  };
  /** Only its clips go. The file stays in the list. */
  const takeFromVideo = (file: Media) => {
    const clips = timeline.clips.filter(({ mediaId }) => mediaId === file.id);
    if (clips.some(({ trackId }) => getTrack(timeline, trackId)?.isLocked)) {
      setMessage('That track is locked.');
      return;
    }
    change((current) => removeClips(current, clips.map(({ id }) => id)));
    setMessage('It is out of your video. The file is still in Media.');
  };
  const canPutBack = removed !== null && removed.timeline === timeline;
  /** A file that was removed last comes back first. */
  const undoStep = () => {
    if (!canPutBack) {
      if (before) {
        undo();
        setMessage(t('Undone: {what}', { what: t(describeChange(before, timeline)) }));
      }
      return;
    }
    void setIsRemoved(removed.id, false);
    if (removed.hadClips) {
      undo();
    }
    setRemoved(null);
    setMessage(null);
  };
  const redoStep = () => {
    if (after) {
      redo();
      setMessage(t('Redone: {what}', { what: t(describeChange(timeline, after)) }));
    }
  };

  const copiedRef = useRef<CopiedClip[]>([]);
  const copy = (): boolean => {
    // Selected words on the page are copied like everywhere else
    if (selectedClips.length === 0 || window.getSelection()?.toString()) {
      return false;
    }
    copiedRef.current = selectedClips.map((clip) => ({ clip, kind: getTrack(timeline, clip.trackId)?.kind ?? 'music' }));
    setMessage('Copied. Paste it at the red line.');
    return true;
  };
  const paste = (): boolean => {
    if (copiedRef.current.length === 0) {
      return false;
    }
    const copied = copiedRef.current.filter(({ clip }) => !clip.mediaId || byId[clip.mediaId]);
    if (copied.length === 0) {
      return true;
    }
    if (isVideoLocked && copied.some(({ clip }) => clip.trackId === VIDEO_TRACK_ID)) {
      setMessage('That track is locked.');
      return true;
    }
    const result = pasteClips(timeline, copied, player?.getTime() ?? 0);
    const added = result.timeline.clips.filter(({ id }) => result.newIds.includes(id));
    const [videos, others] = partition(added, ({ trackId }) => trackId === VIDEO_TRACK_ID);
    change(() => result.timeline);
    setSelectedIds(result.newIds);
    setMessage(null);
    // The next one goes right after it
    player?.pause();
    player?.setTimeline(result.timeline);
    player?.seek(Math.max(...(videos.length > 0 ? videos : others).map(({ start, duration }) => start + duration)));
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

  const openBehind = () => {
    const title = selected?.text ? selected : undefined;
    if (!title || mustWaitForFollowing()) {
      return;
    }
    player?.pause();
    if (getTrack(timeline, title.trackId)?.isLocked) {
      setMessage('That track is locked.');
      return;
    }
    const time = player?.getTime() ?? 0;
    // Titles come in softly, so a little later shows more of it
    const start = time >= title.start && time < getEnd(title) ? time : title.start + Math.min(title.duration / 2, toTicks(0.5));
    if (!getVideoClipAt(timeline, start)) {
      setMessage('Put the title over a clip first.');
      return;
    }
    setTool({ name: 'behind', timeline: updateClip(timeline, title.id, { behind: [DRAFT_ID] }), sources: [], title: { clip: title, start } });
    player?.seek(start);
  };
  const storeCutout = async (cutout: Cutout): Promise<boolean> => {
    try {
      await saveCutout(project.id, cutout);
    } catch (error) {
      setMessage(isStorageFull(error) ? 'There is no room left in this browser for that.' : "That couldn't be saved in this browser.");
      setTool(null);
      return false;
    }
    holdCutout(cutout);
    return true;
  };
  const keepBehind = async (title: Clip, cutout: Cutout) => {
    if (!(await storeCutout(cutout))) {
      return;
    }
    const next = changeClip(timelineRef.current, title.id, (clip) => ({ behind: putBehind(clip, cutout) }));
    timelineRef.current = next;
    change(() => next);
    setTool(null);
    const kept = next.clips.find(({ id }) => id === title.id);
    setMessage(kept && !isBehindThroughout(next, kept) ? 'It is behind it now. The rest of the title is over another clip, so do the same there.' : 'It is behind it now. Press play to see it.');
    player?.seek(title.start);
  };
  const putInFront = (title: Clip) => {
    change((current) => updateClip(current, title.id, { behind: undefined }));
    setTool(null);
  };

  const openObject = ({ id }: Clip, purpose: ObjectPurpose, stepId?: string) => {
    const clip = timeline.clips.find((item) => item.id === id);
    if (!clip || mustWaitForFollowing()) {
      return;
    }
    player?.pause();
    if (getTrack(timeline, clip.trackId)?.isLocked) {
      setMessage('That track is locked.');
      return;
    }
    const time = player?.getTime() ?? 0;
    const start = time >= clip.start && time < getEnd(clip) ? time : clip.start;
    setSelectedId(id);
    // All of the picture is there to tap on while someone chooses what stays in place
    setTool({ name: 'object', timeline: purpose === 'keep' ? updateClip(timeline, id, { keep: undefined }) : timeline, sources: [], title: { clip, start }, object: { purpose, stepId } });
    player?.seek(start);
  };
  /** The values that belong to what was chosen. They come back once the tool is closed. */
  const nextPartRef = useRef<ValuePart | null>(null);
  const finishObject = (next: Timeline, message: string, time: number, part: ValuePart) => {
    nextPartRef.current = part;
    timelineRef.current = next;
    change(() => next);
    setTool(null);
    setMessage(message);
    player?.seek(time);
  };
  const colorObject = async ({ id }: Clip, cutout: Cutout, stepId = createId()) => {
    if (!(await storeCutout(cutout))) {
      return;
    }
    const next = changeClip(timelineRef.current, id, (clip) => {
      const started = startSteps(clip, getCamera(timelineRef.current, clip, byId[clip.mediaId]?.log));
      const old = started.steps.find((step) => step.id === stepId);
      const only = { softness: USUAL_EDGE, ...old?.only, cutouts: putBehind({ behind: old?.only?.cutouts }, cutout) };
      const steps = old ? started.steps.map((step) => (step === old ? { ...step, only } : step)) : [...started.steps, { id: stepId, kind: 'adjust' as const, only }];
      return { ...pick(started, ['grade', 'keys']), steps };
    });
    $chosenStep.set(stepId);
    finishObject(next, 'Now change its light and color. The rest of the picture stays as it is.', player?.getTime() ?? 0, 'steps');
  };
  const keepObject = (clip: Clip, cutout: Cutout) => {
    const keep = startKeep(cutout, clip, SHAPE_RATIOS[timeline.shape]);
    if (keep) {
      finishObject(updateClip(timelineRef.current, clip.id, { keep }), 'It stays in the middle now. Press play to see it, or drag it to another place.', clip.start, 'keep');
    } else {
      setTool(null);
      setMessage("It can hardly be seen in this clip, so it can't be followed.");
    }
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
    if (timeline.clips.some((clip) => !clip.text && !isEffectBlock(clip) && !mediaIds.has(clip.mediaId))) {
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

  const pickFiles = (ids: string[]) => {
    setSelectedId(null);
    setPickedIds(ids);
    setIsOnFile(true);
  };
  const pickFile = (id: string) => pickFiles([id]);
  /** Everything in the open folder, without songs, which would all play at once. */
  const selectAllFiles = () => {
    const ids = listShown(media, folder, $mediaSort.get()).filter(({ kind }) => kind !== 'music').map(({ id }) => id);
    if (ids.length === 0) {
      setMessage('Open a folder with clips to select them all.');
      return;
    }
    pickFiles(ids);
  };

  const pressKey = (event: KeyboardEvent): boolean => {
    // It has keys of its own
    if (tool) {
      return false;
    }
    if (isGuideOpen) {
      return !isExportOpen && pressPlayerKey(player, event, TICKS_PER_SECOND / videoRate);
    }
    const isCommand = event.metaKey || event.ctrlKey;
    const key = event.key.toLowerCase();
    const file = isOnFile && !isCompact && editTools.page === 'media' ? media.find(({ id }) => id === pickedId) : undefined;
    if (file && isWideMedia && previewRef.current?.pressKey(event)) {
      return true;
    }
    // Sliders have these keys too
    if (event.target instanceof HTMLInputElement && (key === 'home' || key === 'end')) {
      return false;
    }
    if (isCommand && key === 'z') {
      (event.shiftKey ? redoStep : undoStep)();
    } else if (isCommand && key === 'a') {
      const isInList = !isCompact && !canTurn && editTools.page === 'media' && media.length > 0 && (isOnFile || isEmpty);
      (isInList ? selectAllFiles : selectAll)();
    } else if (event.ctrlKey && key === 'y') {
      // How it's done on Windows
      redoStep();
    } else if (isCommand && key === 'd') {
      duplicate();
    } else if (isCommand && key === 'c') {
      return copy();
    } else if (isCommand && key === 'v') {
      return paste();
    } else if (isCommand || event.altKey) {
      return false;
    } else if (key === 's') {
      split();
    } else if ((key === 'delete' || key === 'backspace') && file) {
      if (usedIds.has(file.id)) {
        // One key would take more away than anyone sees
        setMessage('This file is in your video. Right click it to remove it with its clips.');
      } else {
        takeOut(file);
      }
    } else if (key === 'delete' || key === 'backspace') {
      remove();
    } else if (key === 'escape') {
      setSelectedId(null);
      if (pickedIds.length > 1) {
        setPickedId(null);
      }
    } else {
      return pressPlayerKey(player, event, TICKS_PER_SECOND / videoRate);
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

  const mediaIds = useMemo(() => new Set(allMedia.map(({ id }) => id)), [allMedia]);
  /** Where the browser only has to ask first, the timeline looks the same as always. */
  const isFileMissing = useCallback(
    (id: string) => !mediaIds.has(id) || missing.some((item) => item.id === id && item.reason === 'gone'),
    [mediaIds, missing],
  );

  const iconButton = (label: string, Icon: LucideIcon, onClick: () => void, options: { isDisabled?: boolean; isPressed?: boolean; hint?: string; hasTip?: boolean } = {}) => (
    <Button
      variant="ghost"
      size="icon"
      className={cn('h-10 w-10 shrink-0 max-[429px]:w-9', isSideways && 'max-[799px]:w-9', options.isPressed && 'text-sky-700 dark:text-sky-300')}
      onClick={onClick}
      disabled={options.isDisabled}
      aria-pressed={options.isPressed}
      aria-label={t(label)}
      title={options.hasTip ? undefined : options.hint ? `${t(label)} (${options.hint})` : t(label)}
    >
      <Icon className="!size-5" />
    </Button>
  );

  /** For the bar above the timeline, with room for a name over every button. */
  const barButton = (label: string, Icon: LucideIcon, onClick: () => void, { side, ...options }: Parameters<typeof iconButton>[3] & { side?: 'left' | 'right' } = {}) => (
    <Tip text={options.hint ? `${t(label)} (${options.hint})` : t(label)} side={side}>
      {iconButton(label, Icon, onClick, { ...options, hasTip: true })}
    </Tip>
  );

  const changeLine = (isFixed: boolean) => {
    saveFixedLine(isFixed);
    setIsLineFixed(isFixed);
  };
  const zoomButtons = (
    <>
      {barButton('Zoom out', ZoomOut, () => timelineViewRef.current?.zoom(1 / 1.4), { side: 'right' })}
      {barButton('Zoom in', ZoomIn, () => timelineViewRef.current?.zoom(1.4), { side: 'right' })}
    </>
  );

  const clock = (
    <p title={isSimple ? undefined : t('Minutes, seconds and pictures')} className="whitespace-nowrap pl-1.5 text-[13px] tabular-nums text-slate-500 dark:text-slate-400">
      <span ref={clockRef} className="font-semibold text-slate-950 dark:text-white">
        {isSimple ? '0:00.0' : '0:00:00'}
      </span>{' '}
      / {isSimple || isSideways ? formatTime(length) : formatFrames(length, videoRate)}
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
    projectId: project.id,
    timeline,
    name,
    isPro: !isSimple,
    hasList: !isUpright,
    start: lastView,
    writesOnVideo: isSideways,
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
    onChangeSong: () => void chooseFiles(['audio'], 'new song'),
    onRecord: openRecorder,
    onBehind: following !== 'never' ? openBehind : undefined,
    onObject: following !== 'never' ? openObject : undefined,
    isFollowingAway: following === 'later',
    onAddLayer: () => void chooseFiles(['video', 'image'], 'layer'),
    onDragTitle: isCompact || canTurn ? undefined : setIsTitleDragged,
    onSplit: split,
    onFreeze: freeze,
    onDelete: remove,
    onDuplicate: duplicate,
    selectedCount: selectedClips.length,
    selectedIds,
    captionLine,
    onSelectCaption: setCaptionId,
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

  /** Another layout has a timeline of its own, which shows all of the video. */
  const hasShownRef = useRef(false);
  useEffect(() => {
    hasShownRef.current ||= timelineViewRef.current !== null;
  });
  const keepViewRef = useRef(() => undefined as void);
  keepViewRef.current = () => {
    const view = timelineViewRef.current?.getView();
    if (view && player && !isEmpty && !isGuideOpen && !tool) {
      saveView(project.id, { ...view, time: player.getTime(), selectedIds, page: editTools.page, tray: editTools.trayName });
    }
  };
  useLayoutEffect(() => {
    const save = () => keepViewRef.current();
    const timer = window.setInterval(save, VIEW_DELAY_MS);
    window.addEventListener('pagehide', save);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('pagehide', save);
    };
  }, []);

  /** Something else has the place of the tools and the timeline. */
  const hidesTools = tool !== null || isGuideOpen;
  useEffect(() => {
    if (!tool && nextPartRef.current) {
      editTools.showPart(nextPartRef.current);
      nextPartRef.current = null;
    }
    // Only once, when the tool closes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tool]);
  /** The questions are next to the video, and not under it. */
  const isGuideWide = isGuideOpen && !isUpright;
  /** Upright phones have no panel next to the video. */
  const canHidePanel = !isSimple;
  /** Only the tabs stay next to the video. */
  const isPanelHidden = wantsMoreRoom && canHidePanel && !isSideways;
  const areTabsHidden = wantsNoTabs && canHidePanel && isSideways;
  const isBare = hidesTools || isWatching;
  const wereTabsHiddenRef = useRef(areTabsHidden);
  useLayoutEffect(() => {
    const [frame, before] = [frameRef.current, frameBeforeRef.current];
    if (wereTabsHiddenRef.current === areTabsHidden || !isSideways || !frame || !before) {
      wereTabsHiddenRef.current = areTabsHidden;
      return;
    }
    wereTabsHiddenRef.current = areTabsHidden;
    if (!areTabsHidden) {
      arrive(sideTabsRef.current, { transform: 'translateX(-100%)' });
    }
    // The video only gets its new size once its place was measured
    const observer = new ResizeObserver(() => {
      observer.disconnect();
      const after = frame.getBoundingClientRect();
      if (after.width > 0) {
        arrive(frame, { transform: `translate(${before.left - after.left}px, ${before.top - after.top}px) scale(${before.width / after.width})`, transformOrigin: '0 0' });
      }
    });
    observer.observe(frame);
    return () => observer.disconnect();
  }, [areTabsHidden, isSideways]);
  /** With room for it, the list takes the place of the video. The timeline stays, to drag files to it. */
  const isWideMedia = !isCompact && !isSimple && !hidesTools && !isPanelHidden && editTools.page === 'media' && media.length > 0;
  const watched = isWideMedia ? media.find(({ id }) => id === pickedId) : undefined;
  const { setTab } = editTools;
  useEffect(() => {
    if (isPlaying && isWideMedia) {
      setTab('edit');
    }
  }, [isPlaying, isWideMedia, setTab]);
  // A video that was started already opens with its picture
  const startsWithVideoRef = useRef(!isEmpty && !isCompact && !isSimple && !lastView?.page);
  useLayoutEffect(() => {
    if (startsWithVideoRef.current) {
      startsWithVideoRef.current = false;
      setTab('edit');
    }
  }, [setTab]);

  /** On a phone, songs would open another way to choose files. */
  const chooseFirstFiles = () => void chooseFiles(isCompact ? ['video', 'image'] : ['video', 'audio', 'image']);
  /** On a phone a tab always shows its tools, because people tap a clip and then Edit. */
  const pressTab = (tab: ToolTab) => {
    cameFromMediaRef.current = false;
    if (tab === 'export') {
      openExport();
    } else if (tab === editTools.page && canHidePanel && !isCompact && !isPanelHidden && !editTools.tray) {
      makeRoom(true);
    } else if (tab !== 'media' || !isUpright) {
      makeRoom(false);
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
  /** With a mouse the list stays, and a double click opens the tools. */
  const keepsMedia = !isCompact && !(canTurn && isSimple);
  /** A tap on a clip means that someone wants to change it. */
  const selectToEdit = (id: string | null) => {
    setIsOnFile(false);
    // Next to the preview of a file, someone only moves the red line to where it goes
    if (!isWideMedia) {
      setPickedId(null);
    }
    select(id);
    if (!id) {
      cameFromMediaRef.current = false;
    } else if (editTools.page === 'media' && !keepsMedia) {
      cameFromMediaRef.current = true;
      editTools.setTab('edit');
    }
  };
  const selectCaption = (id: string) => {
    const line = getCaptionLines(timeline).find((item) => item.id === id);
    if (!line) {
      return;
    }
    setIsOnFile(false);
    setSelectedId(null);
    setCaptionId(id);
    const time = player?.getTime() ?? 0;
    if (time < line.start || time >= line.end) {
      player?.seek(line.start);
    }
    // Its words can be tapped one sentence after the other
    if (!editTools.captions.isHighlighting) {
      editTools.setTab('edit');
    }
  };
  const openTools = (id: string) => {
    select(id);
    if (editTools.page === 'media') {
      editTools.setTab('edit');
    }
  };
  useEffect(() => {
    if (askedTool && editTools.page === 'edit') {
      setAskedTool(null);
      editTools.allTools.find(({ label }) => label === askedTool)?.onClick();
    }
  }, [askedTool, editTools.page, editTools.tools]);
  const tabs = { page: editTools.page, canExport: length > 0 && progress === null, onTab: pressTab };
  const { openSearch, openChoice, searchDialog } = useToolSearch({
    timeline,
    byId,
    selected,
    isSimple,
    isCompact,
    page: editTools.page,
    // In the simple mode it's only above the timeline
    tools: [...editTools.allTools, { label: 'Split', icon: SquareSplitHorizontal, onClick: split, isDisabled: isEmpty }],
    canExport: tabs.canExport,
    getTime,
    onSeek: (time) => player?.seek(time),
    onSelect: select,
    onTab: (tab) => {
      if (tab === 'export') {
        openExport();
      } else {
        editTools.setTab(tab);
        makeRoom(false);
      }
    },
    onPro: () => void chooseMode('pro'),
    onMessage: setMessage,
  });

  const mediaList = {
    media,
    usedIds,
    progress: progress && t('Adding {done} of {total}', { done: Math.min(progress.done + 1, progress.total), total: progress.total }),
    onAddFiles: () => void chooseFiles(['video', 'audio', 'image'], 'add', folder),
    onAddFolder: canAddFolders ? () => void chooseFolder(folder) : undefined,
    folder,
    onFolder: (path: string) => {
      setFolder(path);
      if (!isCompact && !canTurn) {
        // What can't be seen anymore shouldn't stay picked
        setPickedIds((current) => (current.length > 1 ? [] : current));
        setIsOnFile(true);
      }
    },
    onUse: (item: Media) => putInVideo([item]),
    onUseAll: (items: Media[]) => putInVideo(items),
    onAbout: setAboutId,
    getPart: (id: string) => parts[id],
    onMenu: (file: Media, event: MouseEvent) => {
      event.preventDefault();
      const isOneOfMany = !canTurn && isOnFile && pickedIds.length > 1 && pickedIds.includes(file.id);
      if (!canTurn && !isOneOfMany) {
        pickFile(file.id);
      }
      setMenu({ x: event.clientX, y: event.clientY, files: isOneOfMany ? listShown(media, folder, $mediaSort.get()).filter(({ id }) => pickedIds.includes(id)) : [file] });
    },
  };
  /** Next to the timeline, files can be dragged there. */
  const besideTimeline = {
    onDrag: (files: Media[] | null) => setDragged(files && files.map(withPart)),
    onPick: canTurn ? undefined : pickFiles,
    // The keys are for a file or for a clip, so only one of them looks selected
    pickedIds: isOnFile ? pickedIds : undefined,
  };

  const openFromMenu = (label: string) => {
    editTools.setTab('edit');
    makeRoom(false);
    setAskedTool(label);
  };
  const pasteAction: MenuAction = { label: 'Paste', icon: ClipboardPaste, onSelect: paste, shortcut: { key: 'V', hasCommand: true }, isDisabled: copiedRef.current.length === 0 };
  const selectAllAction: MenuAction = { label: 'Select all clips', icon: BoxSelect, onSelect: selectAll, shortcut: { key: 'A', hasCommand: true }, isDisabled: isEmpty };
  const getSplitAction = (clip: Clip | undefined): MenuAction => ({
    label: 'Split',
    icon: SquareSplitHorizontal,
    onSelect: split,
    shortcut: { key: 'S' },
    isDisabled: !clip || getTrack(timeline, clip.trackId)?.isLocked === true || !canSplit(clip, player?.getTime() ?? 0),
  });
  const toResize = timeline.clips.find(({ id }) => id === lengthId);
  // Clips of the video itself push the ones after them away
  const roomToResize = toResize && toResize.trackId !== VIDEO_TRACK_ID ? toSeconds(getRoomToGrow(timeline, toResize)) : Infinity;
  /** Titles, photos and frozen pictures have no part to choose. */
  const toResizeMedia = toResize && !toResize.text && !toResize.isFrozen && byId[toResize.mediaId]?.kind === 'video' ? byId[toResize.mediaId] : undefined;
  const getClipActions = (clip: Clip): MenuAction[][] => {
    const file = byId[clip.mediaId];
    const isLocked = getTrack(timeline, clip.trackId)?.isLocked === true;
    const isHeard = clip.isSound === true || file?.kind === 'music';
    const isVideo = !clip.text && !isHeard && file?.kind === 'video';
    const hasSound = isHeard || (isVideo && file.hasSound === true && !clip.isFrozen);
    return [
      [
        ...(clip.text ? [] : [getSplitAction(clip)]),
        { label: 'Copy', icon: Copy, onSelect: () => void copy(), shortcut: { key: 'C', hasCommand: true } },
        pasteAction,
        { label: 'Duplicate', icon: CopyPlus, onSelect: duplicate, shortcut: { key: 'D', hasCommand: true }, isDisabled: isLocked },
      ],
      [
        ...(clip.text ? [{ label: 'Edit words', icon: Pencil, onSelect: editTools.editTitle, isDisabled: isLocked }] : []),
        ...(clip.text || isEffectBlock(clip) || isVideo || byId[clip.mediaId]?.kind === 'picture' ? [{ label: 'Length', icon: Timer, onSelect: () => setLengthId(clip.id), isDisabled: isLocked }] : []),
        ...(isVideo && !clip.isFrozen ? [{ label: 'Speed', icon: Gauge, onSelect: () => openFromMenu('Speed'), isDisabled: isLocked }] : []),
        ...(hasSound ? [{ label: 'Volume', icon: Volume2, onSelect: () => openFromMenu('Volume'), isDisabled: isLocked }] : []),
      ],
      [{ label: 'Delete', icon: Trash2, onSelect: remove, shortcut: { key: '⌫' }, isDisabled: isLocked, isRed: true }],
    ];
  };
  const getCaptionActions = (): MenuAction[][] => {
    const { editWords, lineTools } = editTools.captions;
    const [cut, , ...others] = lineTools;
    const toAction = ({ label, icon, onClick, isDisabled, isRed }: (typeof lineTools)[number]): MenuAction => ({ label, icon, onSelect: onClick, isDisabled, isRed });
    return [
      [{ ...toAction(cut), shortcut: { key: 'S' } }, { label: 'Edit words', icon: Pencil, onSelect: editWords }, ...others.filter(({ isRed }) => !isRed).map(toAction)],
      [{ label: 'Delete', icon: Trash2, onSelect: remove, shortcut: { key: '⌫' }, isRed: true }],
    ];
  };
  const getMenuGroups = ({ files, isOnHead }: OpenMenu): MenuAction[][] => {
    if (files) {
      const [file] = files;
      const isUsed = usedIds.has(file.id);
      const addActions = [
        ...(file.kind === 'music' ? [] : [{ label: 'Add at the end', icon: Plus, onSelect: () => putInVideo(files) }]),
        { label: 'Add at the red line', icon: ArrowRightToLine, onSelect: () => putInVideo(files, true) },
      ];
      if (files.length > 1) {
        return [addActions];
      }
      return [
        addActions,
        [
          ...(isUsed ? [{ label: 'Take out of the video', icon: Minus, onSelect: () => takeFromVideo(file) }] : []),
          { label: 'Remove from Media', icon: Trash2, onSelect: () => takeOut(file), shortcut: isUsed ? undefined : { key: '⌫' }, isRed: true },
        ],
      ];
    }
    if (selectedClips.length > 1) {
      return [
        [
          { label: 'Copy', icon: Copy, onSelect: () => void copy(), shortcut: { key: 'C', hasCommand: true } },
          pasteAction,
          { label: 'Duplicate', icon: CopyPlus, onSelect: duplicate, shortcut: { key: 'D', hasCommand: true } },
        ],
        [selectAllAction],
        [{ label: 'Delete', icon: Trash2, onSelect: remove, shortcut: { key: '⌫' }, isRed: true }],
      ];
    }
    if (captionLine) {
      return getCaptionActions();
    }
    return selected
      ? getClipActions(selected)
      : [
          isOnHead ? [getSplitAction(getVideoClipAt(timeline, player?.getTime() ?? 0))] : [],
          [pasteAction, selectAllAction],
          [
            { label: 'Add clips or audio', icon: FolderPlus, onSelect: () => void chooseFiles(['video', 'audio', 'image']), isDisabled: progress !== null },
            { label: 'See the whole video', icon: Maximize2, onSelect: () => timelineViewRef.current?.fit(), isDisabled: isEmpty },
          ],
        ];
  };

  const guideButton = canGoBack && !isInGuide && !isEmpty && (
    <Button variant="secondary-cta" className="h-9 px-3 text-sm" onClick={returnToGuide}>
      <Wand2 />
      {t('Back to guided mode')}
    </Button>
  );

  const moveSpot = (across: number, down: number) =>
    selected &&
    change(
      (current) => changeClip(current, selected.id, ({ keep }) => (keep ? { keep: { ...keep, x: clamp(keep.x + across, 0, 1), y: clamp(keep.y + down, 0, 1) } } : {})),
      `spot-${selected.id}`,
    );

  const findOnTop = (event: MouseEvent<HTMLElement>): Clip | undefined => {
    const { left, top, width, height } = event.currentTarget.getBoundingClientRect();
    const [x, y] = [(event.clientX - left) / width, (event.clientY - top) / height];
    return getLayersAt(timeline, player?.getTime() ?? 0).findLast((clip) => {
      const held = holdAt(clip, player?.getTime() ?? 0);
      const size = getLayerSize(held, byId[clip.mediaId], ratio);
      return held.place && size && isOnLayer(x, y, held.place, size, ratio);
    });
  };
  const openPreviewMenu = (event: MouseEvent<HTMLElement>) => {
    event.preventDefault();
    if (tool || isEmpty || isGuideOpen) {
      return;
    }
    player?.pause();
    selectToEdit((findOnTop(event) ?? getVideoClipAt(timeline, player?.getTime() ?? 0))?.id ?? null);
    setMenu({ x: event.clientX, y: event.clientY });
  };

  /** A tap on something on top of the video selects it, and anywhere else it plays. */
  const pressPreview = (event: MouseEvent<HTMLElement>) => {
    const hit = !isPlaying && !tool && !isGuideOpen ? findOnTop(event) : undefined;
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
      {iconButton('Undo', Undo2, undoStep, { isDisabled: !canUndo && !canPutBack })}
      {iconButton('Redo', Redo2, redoStep, { isDisabled: !canRedo })}
      {iconButton('Find a tool', Search, openSearch)}
      {iconButton('Settings', Settings, openChoice)}
    </>
  );
  const splitButton = barButton('Split', SquareSplitHorizontal, split, { isDisabled: isEmpty, hint: isCompact ? undefined : 'S' });
  const snapButton = barButton('Snap to edges', Magnet, () => setIsSnapping((current) => !current), { isPressed: isSnapping });
  const loadingNotice = copyProgress && <ClipsLoading progress={copyProgress} onStop={stopCopies} onContinue={() => void startCopies()} />;
  const sidePanel = (
    <SidePanel side={isSideways ? 'right' : 'left'} page={editTools.page} heading={editTools.heading} tools={editTools.tools} tray={editTools.tray} onClear={editTools.onClear} isList={isSimple} notice={loadingNotice}>
      {editTools.page === 'media' ? <MediaList {...mediaList} {...(!isCompact && besideTimeline)} className={isSideways ? 'flex-none overflow-visible' : undefined} /> : editTools.menu}
    </SidePanel>
  );
  /** The line above the timeline. A higher timeline leaves less for the video. */
  const lineRef = useRef<{ y: number; height: number; highest: number; before: number | null } | null>(null);
  const getTimelineHeight = (): number => barRef.current?.querySelector('section')?.clientHeight ?? 0;
  /** On phones it can take all of the video's place, except for a small rest. */
  const getHighest = (): number => {
    const room = barRef.current?.parentElement?.querySelector('[data-video-main]')?.clientHeight ?? 0;
    return isCompact ? getTimelineHeight() + room - (isUpright ? LOWEST_VIDEO.upright : LOWEST_VIDEO.sideways) : window.innerHeight * 0.7;
  };
  const resizeTimeline = (height: number, highest = getHighest()) => setTimelineHeight(Math.round(clamp(height, LOWEST_TIMELINE, Math.max(LOWEST_TIMELINE, highest))));
  const watch = () => {
    watchVideo();
    setMenu(null);
  };
  const pressLine = (event: ReactKeyboardEvent) => {
    const way = event.key === 'ArrowUp' ? 1 : event.key === 'ArrowDown' ? -1 : 0;
    if (way !== 0) {
      event.preventDefault();
      if (way < 0 && isCompact && !isEmpty && getTimelineHeight() <= LOWEST_TIMELINE) {
        watch();
      } else {
        resizeTimeline(getTimelineHeight() + way * LINE_STEP);
      }
    }
  };
  const resizeLine = (
    <div
      role="separator"
      tabIndex={0}
      aria-orientation="horizontal"
      aria-label={t('Height of the timeline')}
      aria-valuenow={timelineHeight ?? undefined}
      title={isCompact ? undefined : t('Drag to make the video larger or smaller. Double click to reset.')}
      onPointerDown={(event: PointerEvent<HTMLDivElement>) => {
        if (event.button === 0) {
          event.currentTarget.setPointerCapture(event.pointerId);
          lineRef.current = { y: event.clientY, height: getTimelineHeight(), highest: getHighest(), before: timelineHeight };
        }
      }}
      onPointerMove={(event) => {
        const line = lineRef.current;
        if (line) {
          const height = line.height + line.y - event.clientY;
          resizeTimeline(height, line.highest);
          setIsPulledAway(isCompact && !isEmpty && height < LOWEST_TIMELINE - PULL_AWAY);
        }
      }}
      onPointerUp={() => {
        if (isPulledAway && lineRef.current) {
          // It has the same height as before when the video gets smaller again
          setTimelineHeight(lineRef.current.before);
          watch();
        }
      }}
      onLostPointerCapture={() => {
        lineRef.current = null;
        setIsPulledAway(false);
      }}
      onDoubleClick={() => setTimelineHeight(null)}
      onKeyDown={pressLine}
      className={cn('group/line z-20 cursor-row-resize touch-none focus-visible:outline-none', isUpright ? "relative -mt-1 h-6 shrink-0 before:absolute before:inset-x-0 before:-top-1.5 before:bottom-0 before:content-['']" : 'absolute -top-1.5 h-3 [@media(pointer:coarse)]:-top-3 [@media(pointer:coarse)]:h-5', isCompact ? 'inset-x-0 mx-auto w-24' : !isUpright && 'inset-x-0')}
    >
      {isPulledAway && (
        <span role="status" className="pointer-events-none absolute bottom-full left-1/2 mb-1 -translate-x-1/2 whitespace-nowrap rounded-md bg-slate-950/85 px-3 py-1.5 text-[13px] font-semibold text-white">
          {t('Let go to see only the video')}
        </span>
      )}
      <span aria-hidden className={cn('absolute inset-x-0 top-1/2 h-0.5 bg-sky-500 opacity-0 transition-opacity group-hover/line:opacity-100 group-focus-visible/line:opacity-100 group-active/line:opacity-100', isCompact && 'hidden')} />
      <span aria-hidden className={cn('absolute left-1/2 top-1/2 h-1 w-10 -translate-x-1/2 -translate-y-1/2 rounded-full bg-slate-400 dark:bg-slate-600', isCompact && 'transition-colors group-focus-visible/line:bg-sky-500 group-active/line:bg-sky-500')} />
    </div>
  );
  const placeSelected = (changes: Partial<Clip>, group: string) => selected && change((current) => changeClip(current, selected.id, (clip) => changeAt(clip, getTime(), changes)), `${group}-${selected.id}`);
  /** Only pictures of the main video. What is on top of it has a box of its own. */
  const isMovable = selected?.trackId === VIDEO_TRACK_ID && !getTrack(timeline, VIDEO_TRACK_ID)?.isLocked && (byId[selected.mediaId]?.width ?? 0) > 0;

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
      onContextMenu={(event) => {
        // Text and finished videos keep the menu of the browser, because it can do more there
        if (!isTyping(event.target) && !(event.target instanceof Element && event.target.closest('video, a'))) {
          event.preventDefault();
        }
      }}
      data-sideways={isSideways || undefined}
      data-guide-wide={isGuideWide || undefined}
      className={cn(
        'editor-layout video-layout fixed inset-0 z-40 bg-white pb-[env(safe-area-inset-bottom)] text-slate-900 dark:bg-slate-950 dark:text-slate-100',
        isGuideWide ? 'grid grid-cols-[minmax(0,1fr)_min(26rem,45%)] grid-rows-[auto_minmax(0,1fr)]' : isBare || isUpright ? 'flex' : 'grid grid-rows-[auto_minmax(0,1fr)_auto]',
        !isBare && !isUpright && (areTabsHidden ? 'grid-cols-[0_minmax(0,1fr)]' : isSideways ? 'grid-cols-[3.75rem_minmax(0,1fr)]' : 'grid-cols-[4.5rem_minmax(0,1fr)]'),
        (!isSideways || isWatching) && 'flex-col',
      )}
    >
      <input ref={fileInputRef} type="file" multiple accept={MEDIA_ACCEPT} onChange={handleFiles} className="hidden" />
      <input ref={folderInputRef} type="file" multiple {...{ webkitdirectory: '' }} onChange={handleFolder} className="hidden" />

      {isGuideOpen && guide.header}
      {!isBare && (
        <header className={cn('flex shrink-0 items-center gap-0.5 px-2', !isUpright && 'relative col-span-2 border-b border-slate-200 dark:border-slate-800', isSideways ? 'h-11' : 'h-14 lg:px-3')}>
          {iconButton('All projects', ArrowLeft, () => void close())}
          {fullScreen.canBeFull && (isSimple ? fullScreen.isFull : !isFullForTurning()) && iconButton(fullScreen.isFull ? 'Leave full screen' : 'Full screen', fullScreen.isFull ? Minimize : Maximize, fullScreen.toggle)}
          {!isCompact && (
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              onBlur={() => setName((current) => current.trim() || project.name)}
              onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
              aria-label={t('Name of this project')}
              className="min-w-0 max-w-xs flex-1 truncate rounded bg-transparent px-2 py-1.5 text-base font-semibold hover:bg-slate-100 focus:bg-slate-100 focus:outline-none focus:ring-1 focus:ring-sky-500 dark:hover:bg-slate-800 dark:focus:bg-slate-800 lg:text-sm"
            />
          )}
          {isCompact && historyButtons}
          {isSideways && guideButton && iconButton('Back to guided mode', Wand2, returnToGuide)}
          {isSideways && (
            <>
              {clock}
              <div className="mx-auto">{playButton}</div>
            </>
          )}
          <div className={cn('flex items-center', !isSideways && 'ml-auto')}>
            {!isCompact && guideButton}
            {!isCompact && historyButtons}
            {isSideways && (
              <>
                {splitButton}
                {snapButton}
                {/* Two fingers do the same, and small phones have no room for more */}
                <div className="flex max-[699px]:hidden">{zoomButtons}</div>
                {canHidePanel && iconButton(areTabsHidden ? 'Show the tabs' : 'Hide the tabs', areTabsHidden ? PanelLeftOpen : PanelLeftClose, () => hideTabs(!areTabsHidden))}
              </>
            )}
            <div className="ml-1">
              <ModeSwitch mode={isSimple ? 'simple' : 'pro'} onChange={(mode) => void chooseMode(mode)} />
            </div>
          </div>
        </header>
      )}
      {!isBare && isUpright && guideButton && <div className="flex shrink-0 justify-center px-2 pb-2">{guideButton}</div>}
      {(!isBare || isGuideOpen) && isUpright && loadingNotice}

      <div
        data-video-main
        className={cn(
          'grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)]',
          isUpright && timelineHeight !== null && !isBare ? 'min-h-32' : 'min-h-0',
          tool?.name === 'tap' && 'hidden',
          isGuideWide && 'col-start-1 row-start-2',
          !isBare && !isUpright && 'col-start-2 row-start-2',
          !isBare && isSideways && (areTabsHidden ? 'grid-cols-[minmax(0,1fr)_23rem]' : 'grid-cols-[minmax(0,1fr)_21rem]'),
          !isBare && !isCompact && !isPanelHidden && (editTools.values ? 'grid-cols-[17rem_minmax(0,1fr)_18rem]' : 'grid-cols-[17rem_minmax(0,1fr)]'),
        )}
      >
        {!isCompact && !isBare && !isWideMedia && !isPanelHidden && sidePanel}
        {isWideMedia && (
          <section data-video-media aria-label={t('Media')} className="z-[5] col-span-full col-start-1 row-start-1 flex min-h-0 flex-col bg-white dark:bg-slate-950">
            {loadingNotice}
            <div className="flex min-h-0 flex-1">
              <div className="flex min-w-0 flex-1 flex-col">
                <MediaList {...mediaList} {...besideTimeline} onWatch={canTurn ? pickFile : undefined} isWide />
              </div>
              {watched && (
                <FilePreview
                  ref={previewRef}
                  media={watched}
                  part={parts[watched.id]}
                  onPart={(part) => setParts((current) => ({ ...current, [watched.id]: part }))}
                  getOpen={getOpen}
                  isActive={isOnFile}
                  onActive={() => pickFile(watched.id)}
                  onPlay={() => player?.pause()}
                  onAdd={() => putInVideo([watched])}
                  onAddAtHead={() => putInVideo([watched], true)}
                  onClose={() => {
                    setPickedId(null);
                    setIsOnFile(false);
                  }}
                />
              )}
              {!watched && !canTurn && <EmptyPreview />}
            </div>
          </section>
        )}
        <div className={cn('relative min-h-0 bg-slate-100 dark:bg-[#0d0f0d]', isWatching ? 'p-0' : isSideways ? 'p-1.5' : 'p-2.5 sm:p-4', isUpright && !isBare && 'pb-0 sm:pb-0', isWideMedia && 'col-start-2 row-start-1')}>
          <div ref={stageRef} data-editor-area inert={isWideMedia} className="isolate flex h-full min-h-0 items-center justify-center overflow-hidden">
            <div ref={frameRef} data-editor-frame className="relative" onContextMenu={openPreviewMenu}>
              <canvas ref={canvasRef} aria-label={t('Video preview')} onClick={pressPreview} className={cn('block bg-black motion-safe:transition-opacity motion-safe:duration-300', isEmpty && 'opacity-0')} />
              {cover && !isEmpty && (
                <img
                  src={cover}
                  alt=""
                  aria-hidden
                  className={cn('pointer-events-none absolute inset-0 h-full w-full object-cover motion-safe:transition-opacity motion-safe:duration-200', !isCovered && 'opacity-0')}
                />
              )}
              {selected && !isPlaying && !isBare && isMovable && (
                <WhileShown clip={selected} length={length} getTime={getTime} subscribeTime={subscribeTime}>
                  <AtRedLine clip={selected} isPlaying={isPlaying} getTime={getTime} subscribeTime={subscribeTime}>
                    {(held) => (
                      <FrameBox
                        key={selected.id}
                        clip={held}
                        media={byId[selected.mediaId]!}
                        ratio={ratio}
                        getZoomNow={() => getZoom(selected, player?.getTime() ?? 0)}
                        onChange={(view) => placeSelected({ view }, 'view')}
                        onDone={endStep}
                        onTap={pressPreview}
                        onStuck={() => setMessage('All of this picture shows already. Make it larger first, then you can move it.')}
                        onSpot={held.keep && moveSpot}
                      />
                    )}
                  </AtRedLine>
                </WhileShown>
              )}
              {selected?.place && !isPlaying && !isBare && !editTools.onPath && (
                <WhileShown clip={selected} length={length} getTime={getTime} subscribeTime={subscribeTime}>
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
                </WhileShown>
              )}
              {guide.titleClip && !isPlaying && (
                <LayerBox clip={guide.titleClip} media={undefined} ratio={ratio} onChange={guide.moveTitle} onDone={endStep} onEdit={null} written={guide.written} />
              )}
              {guide.cover}
              {!isPlaying && !isBare && editTools.zoomFrames}
              {!isBare && <ColorPicker player={player} timeline={shown} getCanvas={getCanvas} />}
              {editTools.onPath && !isBare && <PathDrawer onDone={editTools.onPath} onCancel={editTools.cancelPath} />}
            </div>
          </div>
          {guide.playButton}
          {hasOnlyList && !isCompact && !isWideMedia && !isPanelHidden && editTools.page === 'media' && (
            <p className="video-welcome absolute inset-2.5 flex items-center justify-center rounded-lg border-2 border-dashed border-slate-300 px-6 text-center text-sm leading-relaxed text-slate-600 dark:border-slate-700 dark:text-slate-400 sm:inset-4">
              {t(canTurn ? 'Tap a file in the list to add it, or drag it to the timeline.' : 'Drag a file from the list to the timeline, or double click it.')}
            </p>
          )}
          {isEmpty && !progress && !isLoading && !isGuideOpen && !isWideMedia && !(hasOnlyList && !isCompact && !isPanelHidden && editTools.page === 'media') && (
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
          {!isBare && !isEmpty && !isWideMedia && (
            <button
              type="button"
              aria-label={t('See only the video')}
              title={t('See only the video')}
              onClick={() => {
                watchFull();
                setMenu(null);
              }}
              className="absolute bottom-1.5 right-1.5 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-slate-950/60 text-white transition-colors hover:bg-slate-950/85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
            >
              <Maximize2 aria-hidden className="size-4" />
            </button>
          )}
          {(isGuideWide || (isPanelHidden && !isBare)) && <div className="absolute inset-x-0 top-0 z-10 bg-white dark:bg-slate-950">{loadingNotice}</div>}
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
            {!progress && !message && !isBare && offeredShape && offeredShape !== timeline.shape && (
              <DropIn key="shape">
                <p role="status" className="pointer-events-auto flex max-w-md items-center gap-2 rounded-md bg-slate-950/85 py-1 pl-3 text-sm font-medium text-white">
                  {t(offeredShape === 'landscape' ? 'Your clips are landscape.' : 'Your clips are portrait.')}
                  <button
                    type="button"
                    onClick={() => {
                      change((current) => setShape(current, offeredShape));
                      endStep();
                      setOfferedShape(null);
                    }}
                    className="ml-1 shrink-0 rounded px-2 py-1.5 font-semibold underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                  >
                    {t('Change the video too')}
                  </button>
                  <button type="button" onClick={() => setOfferedShape(null)} aria-label={t('Close')} className="p-2.5 opacity-80 hover:opacity-100">
                    <X className="h-4 w-4" />
                  </button>
                </p>
              </DropIn>
            )}
            {!progress && message && (
              <DropIn key={message}>
                <p role="status" className="pointer-events-auto flex max-w-md items-center gap-2 rounded-md bg-slate-950/85 py-1 pl-3 text-sm font-medium text-white">
                  {t(message)}
                  {canPutBack && (
                    <button type="button" onClick={undoStep} className="ml-1 shrink-0 rounded px-2 py-1.5 font-semibold underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">
                      {t('Undo')}
                    </button>
                  )}
                  <button type="button" onClick={() => setMessage(null)} aria-label={t('Close')} className="p-2.5 opacity-80 hover:opacity-100">
                    <X className="h-4 w-4" />
                  </button>
                </p>
              </DropIn>
            )}
          </div>
        </div>
        {editTools.values && !isBare && !isPanelHidden && (
          <aside data-video-values aria-label={t('Every value')} inert={isWideMedia} onScroll={editTools.onValuesScroll} className={cn('min-h-0 overflow-y-auto border-l border-slate-200 [scrollbar-width:thin] dark:border-slate-800', editTools.page !== 'media' && "after:block after:h-[calc(100%-7rem)] after:content-['']", isWideMedia && 'col-start-3 row-start-1')}>
            {editTools.values}
          </aside>
        )}
        {isSideways && !isBare && !isPanelHidden && sidePanel}
      </div>
      {!isUpright && !isBare && !areTabsHidden && <SideTabs ref={sideTabsRef} {...tabs} />}

      {isGuideOpen && guide.panel}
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
      {tool?.name === 'object' && tool.title && (
        <BehindTool
          heading={tool.object?.purpose === 'keep' ? 'Keep in place' : 'Select an object'}
          timeline={tool.timeline}
          title={tool.title.clip}
          start={tool.title.start}
          byId={byId}
          getOpen={getOpen}
          player={player}
          frame={frameRef.current}
          onCancel={closeTool}
          onFinish={async (cutout) => (tool.object?.purpose === 'keep' ? keepObject(tool.title!.clip, cutout) : colorObject(tool.title!.clip, cutout, tool.object?.stepId))}
        />
      )}
      {tool?.name === 'behind' && tool.title && (
        <BehindTool
          heading="Behind something"
          timeline={tool.timeline}
          title={tool.title.clip}
          start={tool.title.start}
          byId={byId}
          getOpen={getOpen}
          player={player}
          frame={frameRef.current}
          onCancel={closeTool}
          onFinish={(cutout) => keepBehind(tool.title!.clip, cutout)}
          onRemove={tool.title.clip.behind ? () => putInFront(tool.title!.clip) : undefined}
        />
      )}
      {!hidesTools && (
        <div ref={barRef} data-video-tools className={cn('relative min-w-0 flex-col', isWatching ? 'hidden' : 'flex', isUpright && timelineHeight !== null ? 'min-h-0 shrink' : 'shrink-0', !isUpright && 'col-start-2 row-start-3', isSideways && 'border-t border-slate-200 dark:border-slate-800')}>
          {resizeLine}
          {!isSideways && (
            <div className="grid h-[3.25rem] shrink-0 grid-cols-[1fr_auto_1fr] items-center border-y border-slate-200 px-2 dark:border-slate-800 lg:px-3">
              <div className="flex items-center">
                {canHidePanel && barButton(isPanelHidden ? 'Show the tools' : 'Hide the tools', isPanelHidden ? PanelLeftOpen : PanelLeftClose, () => makeRoom(!isPanelHidden), { side: 'left' })}
                {clock}
                {!isCompact && !canTurn && <LineSwitch isFixed={isLineFixed} onChange={changeLine} />}
              </div>
              {playButton}
              <div className="flex items-center justify-end">
                {splitButton}
                {!isSimple && (
                  <>
                    {barButton('Duplicate', Copy, duplicate, { isDisabled: selectedClips.length === 0 })}
                    {barButton('Delete', Trash2, remove, { isDisabled: selectedClips.length === 0 && !captionLine })}
                    {snapButton}
                  </>
                )}
                {zoomButtons}
              </div>
            </div>
          )}
          <TimelineView
            ref={timelineViewRef}
            startView={hasShownRef.current ? null : lastView}
            timeline={timeline}
            byId={byId}
            isLoading={isLoading}
            drawingIds={drawingIds}
            isFileMissing={isFileMissing}
            comingClips={isSimple ? (progress?.coming ?? 0) : 0}
            dragged={dragged}
            onDropMedia={dropMedia}
            isTitleDragged={isTitleDragged}
            onDropTitle={(spot) => {
              setIsTitleDragged(false);
              editTools.addTitleAt(spot);
            }}
            player={player}
            subscribeTime={subscribeTime}
            selectedIds={selectedIds}
            isCompact={isCompact}
            isCentered={isCompact || canTurn || isLineFixed}
            hasNames={!canTurn}
            isSnapping={isSnapping || isSimple}
            beatMarks={isSimple ? NO_MARKS : beatMarks}
            stickyMarks={beatMarks}
            isLow={isSideways}
            height={timelineHeight}
            isSimple={isSimple}
            formatClock={formatClock}
            onAddSong={() => void chooseFiles(['audio'], 'song')}
            onAddTitle={editTools.addTitle}
            onSelect={selectToEdit}
            onSelectMore={selectMore}
            onOpen={openTools}
            captionId={captionLine?.id ?? null}
            onSelectCaption={selectCaption}
            onOpenCaption={(id) => {
              selectCaption(id);
              editTools.captions.editWords();
            }}
            onMenu={(x, y, isOnHead) => setMenu({ x, y, isOnHead })}
            onChange={change}
            onStepEnd={endStep}
            onCancel={undo}
          />

          {isUpright && <ToolTabs {...tabs} heading={editTools.heading} tools={editTools.tools} tray={editTools.tray} onClear={editTools.onClear} />}
        </div>
      )}

      {isWatching && !hidesTools && <WatchBar player={player} isPlaying={isPlaying} length={length} getTime={getTime} subscribeTime={subscribeTime} onClose={stopWatching} />}

      {askedWay && <TurnNote way={askedWay} canTurn={canTurn} onClose={() => setAskedWay(null)} />}
      {offersPro && !askedWay && <TurnNote way="landscape" canTurn={canTurn} onTurn={() => void chooseMode('pro')} onClose={() => setOffersPro(false)} />}
      {isDraggingFiles && (
        <div className="pointer-events-none absolute inset-2 z-50 flex items-center justify-center rounded-lg border-2 border-sky-500 bg-sky-500/15">
          <p className="rounded-md bg-sky-600 px-3 py-2 text-sm font-medium text-white">{t('Let go to add your clips')}</p>
        </div>
      )}
      {menu && <ClipMenu key={`${menu.x}-${menu.y}`} x={menu.x} y={menu.y} groups={getMenuGroups(menu)} onClose={() => setMenu(null)} />}
      {toResize && toResizeMedia && (
        <ClipLength
          clip={toResize}
          media={toResizeMedia}
          longest={Math.min(roomToResize, toSeconds(toResizeMedia.duration) / getSpeed(toResize))}
          isPlaying={isPlaying}
          getCanvas={getCanvas}
          subscribeTime={subscribeTime}
          onLength={(duration) => change((current) => setClipLength(current, toResize.id, duration, toResizeMedia.duration))}
          onMoment={(offset) => editTools.chooseMoment(toResize, offset)}
          onMomentDone={editTools.finishMoment}
          onPlay={() => {
            player?.seek(toResize.start);
            void player?.play();
          }}
          onPause={() => player?.pause()}
          onClose={() => setLengthId(null)}
        />
      )}
      {toResize && !toResizeMedia && (
        <TitleLength
          length={toSeconds(toResize.duration)}
          room={roomToResize}
          onChange={(seconds) => change((current) => trimEnd(current, toResize.id, toResize.start + toTicks(seconds), NO_END))}
          onClose={() => setLengthId(null)}
        />
      )}
      {isMediaOpen && isUpright && <MediaDialog {...mediaList} onClose={() => setIsMediaOpen(false)} />}
      {aboutId && byId[aboutId] && <FileInfo media={byId[aboutId]} getOpen={getOpen} onClose={() => setAboutId(null)} />}
      {isExportOpen && (
        <ExportDialog
          projectId={project.id}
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
            void addFiles(tooLarge.files, { isLayer: tooLarge.isLayer, isSong: tooLarge.isSong, replacesSong: tooLarge.replacesSong, isFirst: tooLarge.isFirst, isForList: tooLarge.isForList, isSure: true });
          }}
        />
      )}
      {editTools.dialogs}
      {searchDialog}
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
