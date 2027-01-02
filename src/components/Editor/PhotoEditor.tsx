import {
  Component,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { compact, isEqual, omit, pick, uniq } from 'lodash-es';
import { useStore } from '@nanostores/react';
import { LoaderCircle, X } from 'lucide-react';
import AdjustmentPanel from '@/components/Editor/AdjustmentPanel';
import CropPanel from '@/components/Editor/CropPanel';
import CurveEditor from '@/components/Editor/CurveEditor';
import EditorCanvas, { type BrushHandlers } from '@/components/Editor/EditorCanvas';
import EditorDialog from '@/components/Editor/EditorDialog';
import EditorToolbar from '@/components/Editor/EditorToolbar';
import ExportButton, { downloadPhoto } from '@/components/Editor/ExportButton';
import { FolderNameDialog } from '@/components/Editor/FolderMenu';
import Histogram from '@/components/Editor/Histogram';
import MaskPanel, { type BrushSettings } from '@/components/Editor/MaskPanel';
import PhotoLibrary from '@/components/Editor/PhotoLibrary';
import ReportLink from '@/components/Report/ReportLink';
import { noteError, noteStep } from '@/lib/report/lastSteps';
import type { ProblemKind } from '@/services/reportProblem';
import PhotoStrip from '@/components/Editor/PhotoStrip';
import PresetStrip from '@/components/Editor/PresetStrip';
import RetouchPanel, { DEFAULT_SPOT_SIZE } from '@/components/Editor/RetouchPanel';
import VersionsDialog from '@/components/Editor/VersionsDialog';
import SendToSession from '@/components/Editor/SendToSession';
import type { RetouchHandlers } from '@/components/Editor/SpotOverlay';
import StartScreen from '@/components/Editor/StartScreen';
import { DropIn } from '@/components/Editor/MotionParts';
import ToolRail, { TOOLS, type Tool } from '@/components/Editor/ToolRail';
import {
  closeIntoList,
  EDITOR_LAYOUT,
  getWaitingPlace,
  landInEditor,
  liftFromList,
  playEntrance,
  returnToList,
  SIGN_AFTER_MS,
  slideTools,
} from '@/components/Editor/editorMotion';
import { isTyping, useEditHistory } from '@/components/Editor/useEditHistory';
import PhotoChatPanel, { ChatStatus, EMPTY_DRAFT } from '@/components/Editor/PhotoChatPanel';
import { useAiMoves, useNoShortcuts } from '@/components/Editor/useAiMoves';
import { usePhotoChat } from '@/components/Editor/usePhotoChat';
import { useRoomAboveKeyboard } from '@/components/Editor/useRoomAboveKeyboard';
import { $aiKeyEnd } from '@/lib/editor/ai/key';
import { usePhotoCommands } from '@/components/Editor/usePhotoCommands';
import type { Size } from '@/components/Editor/useZoom';
import LoadFailed from '@/components/LoadFailed';
import LogoLoader from '@/components/LogoLoader';
import { Button } from '@/components/ui/button';
import { getBasePath, localizePath } from '@/i18n';
import { getPageLang, usePageText, type Translate } from '@/i18n/usePageText';
import { describeEdits } from '@/lib/editor/describeEdits';
import { startCropDraft, updateDraftCrop, type CropDraft, type Point } from '@/lib/editor/crop';
import { markFinished } from '@/lib/installSuggestion';
import { takeSharedFiles } from '@/lib/sharedFiles';
import { $downloadSettings, downloadBlob, getEditedName, type DownloadSettings } from '@/lib/editor/download';
import { getAutoAdjustments } from '@/lib/editor/autoAdjust';
import { createThumbnail, decodePhoto, exportDownload, exportPhoto, openSavedPhoto, renderThumbnail } from '@/lib/editor/exportImage';
import { hasPerspective, isSamePerspective, moveWithPerspective, NO_PERSPECTIVE } from '@/lib/editor/perspective';
import { findWhiteBalance, pickMaskColor } from '@/lib/editor/pickColor';
import { moveWithLens, type LensFix } from '@/lib/editor/lens';
import {
  ALL_FOLDERS,
  DEFAULT_VIEW,
  MAX_RATING,
  NO_FILTERS,
  NO_FOLDER,
  organizePhotos,
  type LibraryView,
} from '@/lib/editor/library';
import { findObject } from '@/lib/editor/findObject';
import { closeLine } from '@/lib/editor/objectCut';
import { createMask, DEFAULT_BRUSH_SIZE, DEFAULT_SOFTNESS, dropBlankMasks, hasMaskEffect, isBlankMask, isPainted, MASK_LIGHT_MS, MAX_MASKS } from '@/lib/editor/masks';
import { readTakenAt } from '@/lib/editor/photoInfo';
import { readPresets } from '@/lib/editor/importPresets';
import { BASIC_PRESETS, FILM_PRESETS, type Preset } from '@/lib/editor/presets';
import { canDecodeRaw, developPhoto, isRawFile, isRawImage, PHOTO_ACCEPT, type EditorImage } from '@/lib/editor/rawDecoder';
import { findEditedAlbum, forgetAskedEdit, getEditedAlbum, loadAskedFile, readAskedEdit, rememberEditedAlbum, type EditedAlbum } from '@/lib/albumEdit';
import { getSessionFileName, sendToSession, type SessionChoice } from '@/lib/editor/session';
import { findSources } from '@/lib/editor/spots';
import {
  createProject,
  deleteFolder,
  deletePreset,
  deleteProject,
  getEdits,
  listFolders,
  listPresets,
  listProjects,
  loadPhoto,
  loadProject,
  protectStorage,
  saveDetails,
  saveEdits,
  saveFolder,
  saveLargeThumbnail,
  saveLooks,
  savePreset,
  saveVersions,
  type EditorProject,
  type Folder,
  type Look,
  type PhotoDetails,
  type PhotoVersion,
  type SavedPreset,
} from '@/lib/editor/storage';
import {
  DEFAULT_ADJUSTMENTS,
  DEFAULT_EDITS,
  FULL_CROP,
  PLAIN_CAMERA,
  RAW_CAMERA,
  TOOL_KEYS,
  type AdjustmentKey,
  type Adjustments,
  type BrushStroke,
  type CameraSettings,
  type CurveChannel,
  type Curves,
  type Edits,
  type GradeKey,
  type Mask,
  type MaskKind,
  type Spot,
} from '@/lib/editor/types';
import { createZip } from '@/lib/editor/zip';
import { fadeBetween, waitForClosed } from '@/lib/motion';
import type { Box, Flight } from '@/lib/openMotion';
import { mustStopOffline } from '@/lib/offline';
import { cn } from '@/lib/utils';

type WindowWithPicker = Window & {
  showOpenFilePicker?: (options: { multiple: boolean; types: { accept: Record<string, string[]> }[] }) => Promise<FileSystemFileHandle[]>;
};

/**
 * Chrome on Android asks for the camera when a file input also takes raw photos. Its newer window only opens files, so it never asks.
 * Gives back null where the input has to do it.
 */
const pickOnAndroid = async (): Promise<File[] | null> => {
  const { showOpenFilePicker } = window as WindowWithPicker;
  if (!showOpenFilePicker || !/Android/.test(navigator.userAgent)) {
    return null;
  }
  const endings = PHOTO_ACCEPT.split(',').filter((ending) => ending.startsWith('.'));
  try {
    const links = await showOpenFilePicker.call(window, { multiple: true, types: [{ accept: { 'image/*': endings } }] });
    return await Promise.all(links.map((link) => link.getFile()));
  } catch (error) {
    // They closed the window without choosing
    return error instanceof DOMException && error.name === 'AbortError' ? [] : null;
  }
};

const SAVE_DELAY_MS = 400;
const OPEN_PHOTO_KEY = 'everspass-open-photo';
// Phones hold the whole file in memory, so large sets are split into several downloads.
const MAX_ZIP_BYTES = 400_000_000;
const NO_MASKS: Mask[] = [];
/** As shares of the photo's longest side. */
const MIN_OBJECT_SIZE = 0.015;
const OBJECT_LINE_STEP = 0.01;
/** How close to its start the line closes, in pixels on the screen. */
const FINGER_CLOSE_REACH = 28;
const MOUSE_CLOSE_REACH = 14;
const NO_OBJECT = "Couldn't tell it apart from what's around it. Try a closer line, or paint it with the brush.";
const NO_SPOTS: Spot[] = [];
const SIZE_SHOWN_MS = 800;
/** Closer together than this, as a share of the brush size, points only take up space. */
const STROKE_SPACING = 0.15;
/** Older photos are measured this many at a time, so the page stays quick. */
const MEASURE_COUNT = 25;

interface OpenPhoto {
  id: string;
  name: string;
  file: Blob;
  /** As it was taken, before the camera settings. */
  preview: EditorImage;
  lensFix: LensFix | null;
  size: Size;
}

/** Remembered in this tab, so a reload can go back to the same place. */
interface LastOpen {
  id: string;
  tool: Tool;
  /** Changes the browser may not have finished saving when the page closed. */
  edits?: Edits;
}

interface PendingSave {
  id: string;
  edits: Edits;
}

interface ReplacedLooks {
  /** What the photos had before. */
  looks: Look[];
  isAuto: boolean;
}

interface Progress {
  label: string;
  done: number;
  total: number;
}

interface Confirmation {
  title: string;
  description: string;
  action: string;
  onConfirm: () => void;
}

/** Naming a folder: a new one, or one that exists. */
interface FolderDraft {
  folder?: Folder;
  photosToMove: EditorProject[];
}

interface SentNotice {
  url: string;
  sessionName: string;
  sent: number;
  alreadyThere: number;
}

interface SentPhotos {
  photos: EditorProject[];
  sessionName: string;
}

const describeReplaced = ({ looks, isAuto }: ReplacedLooks, t: Translate): string => {
  const count = looks.length;
  if (isAuto) {
    return t(count === 1 ? 'Auto applied to 1 photo' : 'Auto applied to {count} photos', { count });
  }
  return t(count === 1 ? 'Look applied to 1 photo' : 'Look applied to {count} photos', { count });
};

const describeSent = ({ sent, alreadyThere, sessionName }: SentNotice, t: Translate): string => {
  if (sent === 0) {
    return t('Already in {name}', { name: sessionName });
  }
  const text = t(sent === 1 ? '1 photo sent to {name}' : '{count} photos sent to {name}', {
    count: sent,
    name: sessionName,
  });
  return alreadyThere > 0 ? `${text}, ${t('{count} already there', { count: alreadyThere })}` : text;
};

const getStartEdits = (file: File): Edits =>
  isRawFile(file) ? { ...DEFAULT_EDITS, camera: RAW_CAMERA } : DEFAULT_EDITS;

const createId = (time = Date.now()): string => `${time}-${Math.random().toString(36).slice(2)}`;

/** Forgets it too, so a photo that crashes the page isn't opened over and over. */
const takeLastOpen = (): LastOpen | null => {
  try {
    const saved = sessionStorage.getItem(OPEN_PHOTO_KEY);
    sessionStorage.removeItem(OPEN_PHOTO_KEY);
    return saved ? JSON.parse(saved) : null;
  } catch {
    return null;
  }
};

const rememberOpen = (open: LastOpen | null): void => {
  try {
    if (open) {
      sessionStorage.setItem(OPEN_PHOTO_KEY, JSON.stringify(open));
    } else {
      sessionStorage.removeItem(OPEN_PHOTO_KEY);
    }
  } catch {
    // The photo is still saved. It just won't open by itself.
  }
};

/** An open photo has its own step in the browser's history, so the back button closes it. */
const isPhotoStep = (state: unknown): boolean =>
  typeof state === 'object' && state !== null && 'isEditorPhoto' in state && state.isEditorPhoto === true;

/** The routers on this page replace these methods, and would load the page again. */
const setHistoryStep = (method: 'pushState' | 'replaceState', isPhoto: boolean): void =>
  History.prototype[method].call(
    window.history,
    { ...window.history.state, isEditorPhoto: isPhoto },
    '',
    localizePath('/editor', getPageLang()) + window.location.search,
  );

/** Reads what older photos were saved without. */
const measureProject = async ({ id, thumbnail }: EditorProject): Promise<PhotoDetails> => {
  const [file, picture] = await Promise.all([loadPhoto(id), createImageBitmap(thumbnail)]);
  const ratio = picture.width / picture.height;
  picture.close();
  if (!file) {
    throw new Error('That photo is no longer saved in this browser.');
  }
  return { ratio, takenAt: await readTakenAt(file) };
};

const PhotoEditor = () => {
  const { t } = usePageText('editor');
  const [projects, setProjects] = useState<EditorProject[]>([]);
  const [savedPresets, setSavedPresets] = useState<SavedPreset[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [view, setView] = useState<LibraryView>(DEFAULT_VIEW);
  const [folderDraft, setFolderDraft] = useState<FolderDraft | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [photo, setPhoto] = useState<OpenPhoto | null>(null);
  const [tool, setTool] = useState<Tool>('Presets');
  const [curveChannel, setCurveChannel] = useState<CurveChannel>('all');
  const [isPhoneCurveOpen, setIsPhoneCurveOpen] = useState(false);
  const [openMaskId, setOpenMaskId] = useState<string | null>(null);
  /** Only becomes part of the photo once something is selected with it, so undo and saving never know about empty ones. */
  const [draftMask, setDraftMask] = useState<Mask | null>(null);
  const draftMaskRef = useRef(draftMask);
  draftMaskRef.current = draftMask;
  /** Just selected, and shown in the list for the first time. */
  const [newMaskId, setNewMaskId] = useState<string | null>(null);
  const [isMaskAreaShown, setIsMaskAreaShown] = useState(false);
  const [brush, setBrush] = useState<BrushSettings>({ size: DEFAULT_BRUSH_SIZE, softness: DEFAULT_SOFTNESS, isErasing: false, isSelecting: false });
  const [isFindingObject, setIsFindingObject] = useState(false);
  const [isObjectLoading, setIsObjectLoading] = useState(false);
  const [isBrushSizeShown, setIsBrushSizeShown] = useState(false);
  const [litMaskId, setLitMaskId] = useState<string | null>(null);
  /** The stroke being painted. It joins the edits once finished, as one undo step. */
  const [stroke, setStroke] = useState<BrushStroke | null>(null);
  const [spotSize, setSpotSize] = useState(DEFAULT_SPOT_SIZE);
  const [selectedSpotId, setSelectedSpotId] = useState<string | null>(null);
  const [areSpotMarksShown, setAreSpotMarksShown] = useState(true);
  const [isComparing, setIsComparing] = useState(false);
  const [isShowingOriginal, setIsShowingOriginal] = useState(false);
  const [isMarkingLost, setIsMarkingLost] = useState(false);
  const [isPickingGray, setIsPickingGray] = useState(false);
  const [areVersionsShown, setAreVersionsShown] = useState(false);
  const [isChangingVersion, setIsChangingVersion] = useState(false);
  const [isOpening, setIsOpening] = useState(false);
  /** The new photo is on screen, though it may still be getting saved. */
  const [isPhotoReady, setIsPhotoReady] = useState(false);
  /** While the photo and the tools move into place. */
  const [isEntering, setIsEntering] = useState(false);
  /** The picture from the list, on its way into the editor. */
  const flightRef = useRef<Flight | null>(null);
  /** That picture is on the screen while the photo loads, so the ghost isn't needed. */
  const [hasFlight, setHasFlight] = useState(false);
  /** Where the photo waits, once that takes long enough to say so. */
  const [signPlace, setSignPlace] = useState<Box | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [cropDraft, setCropDraft] = useState<CropDraft | null>(null);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string> | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  /** What photos looked like before the last "Apply look", to be able to undo it. */
  const [replacedLooks, setReplacedLooks] = useState<ReplacedLooks | null>(null);
  const [sendTargets, setSendTargets] = useState<EditorProject[] | null>(null);
  const [sentNotice, setSentNotice] = useState<SentNotice | null>(null);
  /** Photos that reached an album, until the person says whether to keep them here too. */
  const [sentPhotos, setSentPhotos] = useState<SentPhotos | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  /** The message that says something failed, which people can report. */
  const [problem, setProblem] = useState<{ message: string; kind: ProblemKind } | null>(null);
  const showProblem = useCallback((text: string, kind: ProblemKind) => {
    noteStep('something failed');
    setProblem({ message: text, kind });
    setMessage(text);
  }, []);
  const [hasLoadedSaved, setHasLoadedSaved] = useState(false);
  /** Someone chose Edit on it in an album. */
  const [askedEdit] = useState(() => readAskedEdit('photo'));
  const [lastOpen] = useState(() => (askedEdit ? null : takeLastOpen()));
  /** Until the photo from before a reload is open again. */
  const [isReturning, setIsReturning] = useState(lastOpen !== null);
  /** What to do if they choose to leave something unfinished. */
  const [leave, setLeave] = useState<(() => void) | null>(null);

  /** What the last undo or redo changed. */
  const [stepNotice, setStepNotice] = useState<string | null>(null);
  const history = useEditHistory(photo !== null && cropDraft === null, (kind, before, after) =>
    setStepNotice(t(kind === 'undo' ? 'Undone: {what}' : 'Redone: {what}', { what: t(describeEdits(before, after)) })),
  );
  useEffect(() => {
    if (stepNotice) {
      const timer = window.setTimeout(() => setStepNotice(null), 2500);
      return () => window.clearTimeout(timer);
    }
  }, [stepNotice]);
  const { edits } = history;
  const { adjustments, camera, masks, spots } = edits;
  /** The open one counts too, also while it is still empty or after its first step was undone. */
  const shownMasks = useMemo(() => {
    const isOpen = draftMask !== null && draftMask.id === openMaskId && masks.length < MAX_MASKS;
    return isOpen && !masks.some(({ id }) => id === draftMask.id) ? [...masks, draftMask] : masks;
  }, [draftMask, masks, openMaskId]);
  // Coming back with redo isn't new
  useEffect(() => setNewMaskId(null), [masks]);
  const { change: changeEdits } = history;

  const fileInputRef = useRef<HTMLInputElement>(null);
  const pendingSaveRef = useRef<PendingSave | null>(null);
  const openRef = useRef<LastOpen | null>(null);
  const saveTimerRef = useRef<number | undefined>(undefined);
  const lastQueuedRef = useRef<Edits>(DEFAULT_EDITS);
  const strokeRef = useRef<BrushStroke | null>(null);
  /** In pixels of the photo. The zoom can't change while a line is being drawn. */
  const closeReachRef = useRef(0);
  const objectSearchRef = useRef<AbortController | null>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const sizeTimerRef = useRef<number | undefined>(undefined);
  const lightTimerRef = useRef<number | undefined>(undefined);
  const isCancelledRef = useRef(false);
  const sendStopRef = useRef<AbortController | null>(null);
  const pictureRef = useRef<{ id: string; image: EditorImage } | null>(null);
  const failedThumbnailsRef = useRef(new Set<string>());
  const unmeasuredRef = useRef(new Set<string>());
  const libraryScrollRef = useRef(0);

  const flushSave = useCallback(async () => {
    window.clearTimeout(saveTimerRef.current);
    const pending = pendingSaveRef.current;
    pendingSaveRef.current = null;
    if (!pending) {
      return;
    }
    try {
      await saveEdits(pending.id, pending.edits);
      markFinished();
      setProjects((current) =>
        current.map((project) =>
          project.id === pending.id ? { ...project, ...pending.edits } : project,
        ),
      );
    } catch {
      showProblem("Your latest edits couldn't be saved in this browser.", 'save');
    }
  }, []);

  const refreshSaved = useCallback(async () => {
    try {
      const [nextProjects, nextPresets, nextFolders] = await Promise.all([
        listProjects(),
        listPresets(),
        listFolders(),
      ]);
      setProjects(nextProjects);
      setSavedPresets(nextPresets);
      setFolders(nextFolders);
    } catch {
      setMessage("This browser is blocking storage, so photos won't be kept after you leave.");
    }
    setHasLoadedSaved(true);
  }, []);

  useEffect(() => {
    void refreshSaved();
  }, [refreshSaved]);

  const isUnfinished = progress !== null || cropDraft !== null;
  const isUnfinishedRef = useRef(isUnfinished);
  isUnfinishedRef.current = isUnfinished;
  /** They already chose to leave, so the browser doesn't need to ask again. */
  const isLeavingRef = useRef(false);

  useEffect(() => {
    if (!isUnfinished) {
      setLeave(null);
      return;
    }
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (isUnfinishedRef.current && !isLeavingRef.current) {
        event.preventDefault();
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isUnfinished]);

  useEffect(() => {
    const handlePageHide = () => {
      const open = openRef.current;
      const pending = pendingSaveRef.current;
      if (open && pending?.id === open.id) {
        rememberOpen({ ...open, edits: pending.edits });
      }
      void flushSave();
    };
    // Browsers can bring the same page back, where the save did finish
    const handlePageShow = ({ persisted }: PageTransitionEvent) => {
      if (persisted) {
        rememberOpen(openRef.current);
      }
    };
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('pageshow', handlePageShow);
    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('pageshow', handlePageShow);
      void flushSave();
    };
  }, [flushSave]);

  // Browsers can drop a save that starts while the page is closing, so links wait for it first.
  // They also ask before stopping something unfinished.
  useEffect(() => {
    const handleLinkClick = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest('a') : null;
      const isNewTab = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || link?.target === '_blank';
      if (!link?.href || link.hasAttribute('download') || isNewTab || link.hasAttribute('data-lang-switch')) {
        return;
      }
      const isUpdate = link.hasAttribute('data-update-now');
      const follow = () => {
        isLeavingRef.current = true;
        if (!isUpdate) {
          rememberOpen(null);
        }
        void flushSave().then(() => window.location.assign(link.href));
      };
      if (!isUnfinishedRef.current && !pendingSaveRef.current) {
        if (!isUpdate) {
          rememberOpen(null);
        }
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (isUnfinishedRef.current) {
        setLeave(() => follow);
      } else {
        follow();
      }
    };
    document.addEventListener('click', handleLinkClick, true);
    return () => document.removeEventListener('click', handleLinkClick, true);
  }, [flushSave]);

  useEffect(() => () => photo?.preview.close(), [photo]);

  const { hasCameraColors, hasLensFix } = camera;
  // While cropping the photo is shown as it was, and the canvas is tilted to follow the sliders.
  const isCropping = cropDraft !== null;
  const vertical = isCropping ? 0 : edits.crop.vertical;
  const horizontal = isCropping ? 0 : edits.crop.horizontal;
  /** What every tool works on. Only made again when the photo, its camera settings or its perspective change. */
  const image = useMemo(
    () => photo && developPhoto(photo.preview, photo.lensFix, { hasCameraColors, hasLensFix }, { vertical, horizontal }),
    [photo, hasCameraColors, hasLensFix, vertical, horizontal],
  );
  useEffect(
    () => () => {
      if (image && image !== photo?.preview) {
        image.close();
      }
    },
    [image, photo],
  );
  const commandPresets = useMemo(
    () => [...BASIC_PRESETS, ...FILM_PRESETS, ...savedPresets.filter(({ isHidden }) => !isHidden)].map(({ label, adjustments: values }) => ({ name: label, adjustments: values })),
    [savedPresets],
  );
  const commands = usePhotoCommands({ photo, image, edits, presets: commandPresets, isCropping, change: changeEdits, undo: history.undo });
  const chat = usePhotoChat({ commands, photoId: photo?.id ?? null, edits, undo: history.undo });
  const hasAiKey = useStore($aiKeyEnd) !== null;
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [chatDraft, setChatDraft] = useState(EMPTY_DRAFT);
  const [undoneAnswerId, setUndoneAnswerId] = useState<number | null>(null);
  const isAiWorking = chat.phase === 'working';
  const isChatShown = hasAiKey && isChatOpen && !isAiWorking && !isCropping && photo !== null;
  const keyboardRoom = useRoomAboveKeyboard(isChatShown);
  useNoShortcuts(isAiWorking);

  // Saved pictures already show the camera settings and the perspective, so changing those needs a new one.
  useEffect(() => {
    if (!photo || !image || isCropping) {
      return;
    }
    const { id } = photo;
    const isJustOpened = pictureRef.current?.id !== id;
    if (isJustOpened || pictureRef.current?.image === image) {
      pictureRef.current = { id, image };
      return;
    }
    pictureRef.current = { id, image };
    let isCurrent = true;
    const updateThumbnail = async () => {
      try {
        const thumbnail = await createThumbnail(image);
        if (!isCurrent) {
          return;
        }
        await saveLargeThumbnail(id, thumbnail);
        setProjects((current) =>
          current.map((project) => (project.id === id ? { ...project, thumbnail, hasLargeThumbnail: true } : project)),
        );
      } catch {
        // The old one still shows which photo it is.
      }
    };
    void updateThumbnail();
    return () => {
      isCurrent = false;
    };
  }, [image, isCropping, photo]);

  /** Nothing is saved yet, so the page scrolls normally and shows the text below. */
  const isStart = !photo && hasLoadedSaved && !isReturning && projects.length === 0;

  const openPhotoId = photo?.id;
  const isPhotoOpen = photo !== null;
  useEffect(() => {
    document.documentElement.toggleAttribute('data-photo-open', isPhotoOpen);
  }, [isPhotoOpen]);
  // Only when leaving, or the menu would come back for a moment each time a photo opens
  useEffect(() => () => document.documentElement.removeAttribute('data-photo-open'), []);

  useLayoutEffect(() => {
    if (!isEntering || !editorRef.current) {
      return;
    }
    let isCurrent = true;
    const flight = flightRef.current;
    flightRef.current = null;
    let hasLanded = false;
    const landing = flight && landInEditor(flight, editorRef.current).then(() => {
      hasLanded = true;
    });
    void Promise.all([playEntrance(editorRef.current), landing]).then(() => {
      if (isCurrent) {
        setIsEntering(false);
      }
    });
    return () => {
      isCurrent = false;
      // Closed before it arrived
      if (!hasLanded) {
        flight?.remove();
      }
    };
  }, [isEntering]);

  // Quick photos are open before it would show
  const isPhotoWaiting = isOpening && hasFlight && !isPhotoReady;
  useEffect(() => {
    const flight = flightRef.current;
    if (!isPhotoWaiting || !flight) {
      return undefined;
    }
    const timer = window.setTimeout(() => setSignPlace(getWaitingPlace(flight)), SIGN_AFTER_MS);
    // The picture on its way is gone then, so the ghost takes over
    const stop = () => setHasFlight(false);
    window.addEventListener('resize', stop);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('resize', stop);
      setSignPlace(null);
    };
  }, [isPhotoWaiting]);

  // The editor covers the site, so the page underneath must not scroll.
  useEffect(() => {
    if (isStart) {
      return;
    }
    const { style } = document.documentElement;
    const previous = style.overflow;
    style.overflow = 'hidden';
    return () => {
      style.overflow = previous;
    };
  }, [isStart]);

  useEffect(() => {
    if (!photo || edits === lastQueuedRef.current) {
      return;
    }
    lastQueuedRef.current = edits;
    pendingSaveRef.current = { id: photo.id, edits };
    window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => void flushSave(), SAVE_DELAY_MS);
  }, [edits, flushSave, photo]);

  const showPhoto = (next: OpenPhoto | null, saved: Edits) => {
    const nextEdits = next ? dropBlankMasks(saved, next.size) : saved;
    lastQueuedRef.current = nextEdits;
    setIsPhotoReady(next !== null);
    setIsEntering(next !== null && photo === null);
    setPhoto(next);
    setCropDraft(null);
    setOpenMaskId(null);
    setDraftMask(null);
    setSelectedSpotId(null);
    setIsPickingGray(false);
    setAreVersionsShown(false);
    setReplacedLooks(null);
    setSentNotice(null);
    setNotice(null);
    history.reset(nextEdits);
  };

  const openWith = async (open: () => Promise<void>) => {
    setIsOpening(true);
    setHasFlight(flightRef.current !== null);
    setIsPhotoReady(false);
    setMessage(null);
    try {
      await flushSave();
      await open();
    } catch (error) {
      noteError(error);
      showProblem(error instanceof Error ? error.message : 'The photo could not be opened.', 'open');
    } finally {
      setIsOpening(false);
    }
  };

  /** New photos go into the folder being looked at. */
  const newFolderId = view.folderId === ALL_FOLDERS || view.folderId === NO_FOLDER ? undefined : view.folderId;

  /** Shows photos that were just added, which a filter or search might leave out. */
  const showNewPhotos = async () => {
    setView((current) => ({ ...current, search: '', filters: NO_FILTERS }));
    await refreshSaved();
    void protectStorage();
  };

  const openFile = (file: File, album?: EditedAlbum) =>
    openWith(async () => {
      const startEdits = getStartEdits(file);
      const { preview, lensFix, width, height, thumbnail, notice, takenAt } = await decodePhoto(
        file,
        startEdits.camera,
      );
      const id = createId();
      if (album) {
        rememberEditedAlbum(id, album);
      }
      showPhoto({ id, name: file.name, file, preview, lensFix, size: { width, height } }, startEdits);
      setMessage(notice);

      try {
        await createProject(
          {
            id,
            name: file.name,
            thumbnail,
            hasLargeThumbnail: true,
            folderId: newFolderId,
            takenAt,
            ratio: width / height,
            ...startEdits,
            updatedAt: Date.now(),
          },
          file,
        );
      } catch {
        showProblem("This photo couldn't be saved in this browser. You can still edit and download it.", 'save');
        return;
      }
      await showNewPhotos();
    });

  const openFiles = async (chosen: File[]) => {
    noteStep('added photos');
    const canOpenAll = !chosen.some(isRawFile) || (await canDecodeRaw());
    const files = canOpenAll ? chosen : chosen.filter((file) => !isRawFile(file));
    if (!canOpenAll) {
      mustStopOffline(t('RAW photos need internet the first time. After that they open offline too.'));
    }
    if (files.length === 0) {
      return undefined;
    }
    if (files.length === 1) {
      return openFile(files[0]);
    }
    return openWith(async () => {
      isCancelledRef.current = false;
      const startedAt = Date.now();
      let failed = 0;
      let isFirst = true;
      for (const [index, file] of files.entries()) {
        if (isCancelledRef.current) {
          break;
        }
        setProgress({ label: 'Adding photos', done: index, total: files.length });
        try {
          const startEdits = getStartEdits(file);
          const { preview, lensFix, width, height, thumbnail, takenAt } = await decodePhoto(file, startEdits.camera);
          // Times count down, so the newest-first list still shows a group in the order it was picked.
          const id = createId(startedAt - index);
          if (isFirst) {
            isFirst = false;
            showPhoto({ id, name: file.name, file, preview, lensFix, size: { width, height } }, startEdits);
          } else {
            preview.close();
          }
          const project = {
            id,
            name: file.name,
            thumbnail,
            hasLargeThumbnail: true,
            folderId: newFolderId,
            takenAt,
            ratio: width / height,
            ...startEdits,
            updatedAt: Date.now(),
          };
          await createProject(project, file);
        } catch (error) {
          noteError(error);
          failed += 1;
        }
      }
      setProgress(null);
      await showNewPhotos();
      if (failed > 0) {
        showProblem(
          t(
            "{failed} of {total} photos couldn't be added. They may not be supported, or this browser may be out of space.",
            { failed, total: files.length },
          ),
          'open',
        );
      }
    });
  };

  const openProject = (id: string) => {
    flightRef.current = photo ? null : liftFromList(id);
    return openWith(async () => {
      try {
        noteStep('opened a photo');
        const [file, project] = await Promise.all([loadPhoto(id), loadProject(id)]);
        if (!file || !project) {
          throw new Error('That photo is no longer saved in this browser.');
        }
        const savedEdits = getEdits(project);
        const { preview, lensFix, width, height, notice } = await openSavedPhoto(file);
        showPhoto({ id, name: project.name, file, preview, lensFix, size: { width, height } }, savedEdits);
        setMessage(notice);
      } catch (error) {
        const flight = flightRef.current;
        flightRef.current = null;
        if (flight) {
          void returnToList(flight, id);
        }
        throw error;
      }
    });
  };

  // Runs once the saved photos are known
  const returnToPhoto = async ({ id, tool: lastTool, edits: unsaved }: LastOpen) => {
    if (projects.some((project) => project.id === id)) {
      setTool(lastTool);
      if (unsaved) {
        await saveEdits(id, unsaved).catch(() => undefined);
      }
      await openProject(id);
    }
    setIsReturning(false);
  };
  const returnToPhotoRef = useRef(returnToPhoto);
  returnToPhotoRef.current = returnToPhoto;
  useEffect(() => {
    if (hasLoadedSaved && lastOpen) {
      void returnToPhotoRef.current(lastOpen);
    }
  }, [hasLoadedSaved, lastOpen]);

  const openAskedEdit = async (signal: AbortSignal) => {
    if (!askedEdit) {
      return;
    }
    setIsOpening(true);
    try {
      const file = await loadAskedFile(askedEdit, signal);
      // First, so a photo that crashes the page isn't opened over and over
      forgetAskedEdit();
      await openFile(file, askedEdit.album);
    } catch (error) {
      if (signal.aborted) {
        return;
      }
      forgetAskedEdit();
      noteError(error);
      setIsOpening(false);
      showProblem("That photo couldn't be downloaded from the album. Check your internet and try again.", 'open');
    }
  };
  const openAskedEditRef = useRef(openAskedEdit);
  openAskedEditRef.current = openAskedEdit;
  useEffect(() => {
    if (!hasLoadedSaved) {
      return;
    }
    const stop = new AbortController();
    void openAskedEditRef.current(stop.signal);
    return () => stop.abort();
  }, [hasLoadedSaved]);

  const openFilesRef = useRef(openFiles);
  openFilesRef.current = openFiles;
  useEffect(() => {
    if (!hasLoadedSaved || isReturning) {
      return;
    }
    // Shared from the phone's gallery
    void takeSharedFiles('editor').then((files) => {
      const pictures = files.filter(({ type }) => type.startsWith('image/'));
      if (pictures.length > 0) {
        void openFilesRef.current(pictures);
      }
    });
  }, [hasLoadedSaved, isReturning]);

  useEffect(() => {
    if (!isReturning) {
      openRef.current = openPhotoId ? { id: openPhotoId, tool } : null;
      rememberOpen(openRef.current);
    }
  }, [isReturning, openPhotoId, tool]);

  useEffect(() => {
    if (isReturning || isPhotoOpen === isPhotoStep(window.history.state)) {
      return;
    }
    if (isPhotoOpen) {
      setHistoryStep('pushState', true);
    } else {
      window.history.back();
    }
  }, [isPhotoOpen, isReturning]);

  const showAllPhotos = async () => {
    setMessage(null);
    await flushSave();
    const close = () => {
      showPhoto(null, DEFAULT_EDITS);
      setSelectedIds(null);
    };
    if (photo) {
      closeIntoList(photo.id, close);
    } else {
      close();
    }
  };

  const removeProjects = async (targets: EditorProject[]) => {
    const ids = targets.map(({ id }) => id);
    if (pendingSaveRef.current && ids.includes(pendingSaveRef.current.id)) {
      window.clearTimeout(saveTimerRef.current);
      pendingSaveRef.current = null;
    }
    try {
      await Promise.all([waitForClosed(), ...ids.map(deleteProject)]);
    } catch {
      setMessage(targets.length === 1 ? "That photo couldn't be removed." : "Some photos couldn't be removed.");
      await refreshSaved();
      return;
    }
    const takeOff = () => {
      setProjects((current) => current.filter(({ id }) => !ids.includes(id)));
      setSelectedIds(null);
    };
    if (photo && ids.includes(photo.id)) {
      await new Promise<void>((resolve) =>
        closeIntoList(photo.id, () => {
          showPhoto(null, DEFAULT_EDITS);
          takeOff();
          resolve();
        }),
      );
    } else if (!photo && projects.every(({ id }) => ids.includes(id))) {
      await fadeBetween(takeOff);
    } else {
      takeOff();
    }
  };

  const removeSentPhotos = async (targets: EditorProject[]) => {
    const notice = sentNotice;
    setSentPhotos(null);
    await removeProjects(targets);
    // Removing the open photo clears this, but it has the link to the album
    setSentNotice(notice);
  };

  const changeView = (next: LibraryView) => {
    setNotice(null);
    libraryScrollRef.current = 0;
    setView(next);
  };

  const askToRemove = (targets: EditorProject[]) => {
    const isOne = targets.length === 1;
    setConfirmation({
      title: isOne ? t('Remove this photo?') : t('Remove {count} photos?', { count: targets.length }),
      description: isOne
        ? t('{name} and its edits will be gone from the editor. Your original file stays where it is.', {
            name: targets[0].name,
          })
        : t('They and their edits will be gone from the editor. Your original files stay where they are.'),
      action: isOne ? t('Remove') : t('Remove {count}', { count: targets.length }),
      onConfirm: () => void removeProjects(targets),
    });
  };

  const changeDetails = async (targets: EditorProject[], details: PhotoDetails) => {
    const ids = new Set(targets.map(({ id }) => id));
    setProjects((current) => current.map((project) => (ids.has(project.id) ? { ...project, ...details } : project)));
    try {
      await saveDetails([...ids].map((id) => ({ id, details })));
    } catch {
      showProblem("That change couldn't be saved in this browser.", 'save');
      await refreshSaved();
    }
  };

  const moveToFolder = async (targets: EditorProject[], folderId: string | undefined, name = t('No folder')) => {
    await changeDetails(targets, { folderId });
    setSelectedIds(null);
    setNotice(
      t(targets.length === 1 ? '1 photo moved to {name}' : '{count} photos moved to {name}', {
        count: targets.length,
        name,
      }),
    );
  };

  const nameFolder = async ({ folder, photosToMove }: FolderDraft, name: string) => {
    setFolderDraft(null);
    const saved = { id: folder?.id ?? createId(), name };
    try {
      await saveFolder(saved);
    } catch {
      setMessage("That folder couldn't be saved in this browser.");
      return;
    }
    await refreshSaved();
    if (photosToMove.length > 0) {
      await moveToFolder(photosToMove, saved.id, name);
    } else {
      changeView({ ...DEFAULT_VIEW, sort: view.sort, isReversed: view.isReversed, folderId: saved.id });
    }
  };

  const removeFolder = async ({ id }: Folder) => {
    try {
      await Promise.all([waitForClosed(), deleteFolder(id)]);
    } catch {
      setMessage("That folder couldn't be deleted.");
      return;
    }
    changeView({ ...view, folderId: ALL_FOLDERS });
    await refreshSaved();
  };

  const askToRemoveFolder = (folder: Folder) =>
    setConfirmation({
      title: t('Delete "{name}"?', { name: folder.name }),
      description: t('The photos inside stay in the editor, without a folder.'),
      action: t('Delete'),
      onConfirm: () => void removeFolder(folder),
    });

  const applyLook = async (targets: EditorProject[]) => {
    setMessage(null);
    try {
      await saveLooks(targets.map(({ id }) => ({ id, adjustments })));
    } catch {
      setMessage("The look couldn't be applied in this browser.");
      return;
    }
    setReplacedLooks({
      looks: targets.map((project) => ({ id: project.id, adjustments: getEdits(project).adjustments })),
      isAuto: false,
    });
    setSelectedIds(null);
    await refreshSaved();
  };

  const autoAdjustOpen = async () => {
    if (!photo || !image) {
      return;
    }
    setMessage(null);
    const { id } = photo;
    try {
      const auto = await getAutoAdjustments(await createThumbnail(image), edits.crop);
      // Another photo may have been opened in the meantime.
      if (openRef.current?.id !== id) {
        return;
      }
      if (isEqual(auto, pick(adjustments, Object.keys(auto)))) {
        setNotice(t('Auto is already on for this photo.'));
        return;
      }
      changeAdjustments((current) => ({ ...current, ...auto }));
    } catch {
      if (openRef.current?.id === id) {
        setMessage("Auto couldn't read this photo.");
      }
    }
  };

  const autoAdjustMany = async (targets: EditorProject[]) => {
    isCancelledRef.current = false;
    setMessage(null);
    setReplacedLooks(null);
    await flushSave();

    const before: Look[] = [];
    const after: Look[] = [];
    for (const [index, { id }] of targets.entries()) {
      setProgress({ label: 'Adjusting photos', done: index, total: targets.length });
      try {
        // Read again, because the last edit may have been saved a moment ago.
        const project = await loadProject(id);
        if (project) {
          const { adjustments: current, crop } = getEdits(project);
          const auto = await getAutoAdjustments(project.thumbnail, crop);
          before.push({ id, adjustments: current });
          after.push({ id, adjustments: { ...current, ...auto } });
        }
      } catch {
        // Counted below, with the rest left as they are.
      }
      if (isCancelledRef.current) {
        break;
      }
    }
    setProgress(null);
    if (isCancelledRef.current) {
      return;
    }
    const failed = targets.length - after.length;
    if (failed > 0) {
      setMessage(t("{failed} of {total} photos couldn't be adjusted.", { failed, total: targets.length }));
    }
    if (after.length === 0) {
      return;
    }
    if (!(await replaceLooks(after))) {
      setMessage("The look couldn't be applied in this browser.");
      return;
    }
    setReplacedLooks({ looks: before, isAuto: true });
    setSelectedIds(null);
  };

  /** The open photo changes through its own history, which would otherwise save over this. */
  const replaceLooks = async (looks: Look[]): Promise<boolean> => {
    const open = looks.find(({ id }) => id === photo?.id);
    try {
      await saveLooks(looks.filter((look) => look !== open));
    } catch {
      return false;
    }
    if (open) {
      changeAdjustments(() => open.adjustments);
    }
    await refreshSaved();
    return true;
  };

  const undoLook = async (looks: Look[]) => {
    if (!(await replaceLooks(looks))) {
      setMessage("The look couldn't be undone in this browser.");
      return;
    }
    setReplacedLooks(null);
  };

  const isLibraryIdle = photo === null && !isOpening && progress === null;
  const smallThumbnailId = projects.find(
    ({ id, hasLargeThumbnail }) => !hasLargeThumbnail && !failedThumbnailsRef.current.has(id),
  )?.id;

  // Photos saved with small thumbnails get larger ones, one at a time while nothing else is happening.
  useEffect(() => {
    if (!isLibraryIdle || !smallThumbnailId) {
      return;
    }
    let isCurrent = true;
    const enlarge = async () => {
      try {
        const file = await loadPhoto(smallThumbnailId);
        if (!file || !isCurrent) {
          return;
        }
        // Only photos from before the camera settings existed have small ones.
        const { preview, thumbnail } = await decodePhoto(file, PLAIN_CAMERA);
        preview.close();
        await saveLargeThumbnail(smallThumbnailId, thumbnail);
        setProjects((current) =>
          current.map((project) =>
            project.id === smallThumbnailId ? { ...project, thumbnail, hasLargeThumbnail: true } : project,
          ),
        );
      } catch {
        // The small one still works, so it is kept.
        failedThumbnailsRef.current.add(smallThumbnailId);
        setProjects((current) => [...current]);
      }
    };
    void enlarge();
    return () => {
      isCurrent = false;
    };
  }, [isLibraryIdle, smallThumbnailId]);

  const unmeasured = projects.filter(
    ({ id, ratio }) => ratio === undefined && !unmeasuredRef.current.has(id),
  );
  const unmeasuredKey = unmeasured
    .slice(0, MEASURE_COUNT)
    .map(({ id }) => id)
    .join();

  // Photos from before they could be sorted by date taken, or laid out before being drawn.
  useEffect(() => {
    if (!isLibraryIdle || !unmeasuredKey) {
      return;
    }
    let isCurrent = true;
    const measure = async () => {
      const batch = unmeasured.slice(0, MEASURE_COUNT);
      const results = await Promise.allSettled(batch.map(measureProject));
      // Tried once each, so one that can't be read isn't read forever.
      batch.forEach(({ id }) => unmeasuredRef.current.add(id));
      const changes = results.flatMap((result, index) =>
        result.status === 'fulfilled' ? [{ id: batch[index].id, details: result.value }] : [],
      );
      await saveDetails(changes).catch(() => undefined);
      const found = new Map(changes.map(({ id, details }) => [id, details]));
      if (isCurrent) {
        setProjects((current) => current.map((project) => ({ ...project, ...found.get(project.id) })));
      }
    };
    void measure();
    return () => {
      isCurrent = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLibraryIdle, unmeasuredKey]);

  /** Exports photos one at a time, until done or stopped. Returns how many failed. */
  const exportEach = async (
    targets: EditorProject[],
    label: string,
    handle: (project: EditorProject, blob: Blob) => Promise<void>,
    /** Missing when sending to an album, which gets the photo at full size. */
    settings?: DownloadSettings,
  ): Promise<number> => {
    let failed = 0;
    for (const [index, { id }] of targets.entries()) {
      if (isCancelledRef.current) {
        break;
      }
      setProgress({ label, done: index, total: targets.length });
      try {
        // Read again, because the last edit may have been saved a moment ago.
        const [file, project] = await Promise.all([loadPhoto(id), loadProject(id)]);
        if (!file || !project) {
          throw new Error('That photo is no longer saved in this browser.');
        }
        const { blob } = settings
          ? await exportDownload(file, getEdits(project), settings, project.takenAt)
          : await exportPhoto(file, getEdits(project));
        // Stop may have been pressed during a slow export.
        if (isCancelledRef.current) {
          break;
        }
        await handle(project, blob);
      } catch (error) {
        // Pressing Stop also ends what was being sent
        if (!isCancelledRef.current) {
          noteError(error);
          failed += 1;
        }
      }
    }
    setProgress(null);
    return failed;
  };

  const downloadMany = async (targets: EditorProject[]) => {
    noteStep('downloaded photos');
    isCancelledRef.current = false;
    setMessage(null);
    setReplacedLooks(null);
    await flushSave();

    const settings = $downloadSettings.get();
    const names = new Map<string, number>();
    let zip = createZip();
    let zipCount = 0;
    const saveZip = () => {
      if (zip.count > 0) {
        zipCount += 1;
        downloadBlob(zip.finish(), zipCount === 1 ? 'edited-photos.zip' : `edited-photos-${zipCount}.zip`);
        zip = createZip();
      }
    };

    const addToZip = async (project: EditorProject, blob: Blob) => {
      const name = getEditedName(project.name, settings.type);
      const uses = (names.get(name) ?? 0) + 1;
      names.set(name, uses);
      if (zip.size + blob.size > MAX_ZIP_BYTES) {
        saveZip();
      }
      await zip.add(uses === 1 ? name : name.replace(/\.(jpg|png)$/, `-${uses}.$1`), blob);
    };
    const failed = await exportEach(targets, 'Preparing photos', addToZip, settings);

    if (isCancelledRef.current) {
      return;
    }
    saveZip();
    setSelectedIds(null);
    if (failed > 0) {
      showProblem(t("{failed} of {total} photos couldn't be exported.", { failed, total: targets.length }), 'export');
    }
  };

  /** Going back leaves for the album once it's there. */
  const sendMany = async (targets: EditorProject[], { session, url }: SessionChoice, goesBack = false) => {
    noteStep('sent photos to an album');
    setSendTargets(null);
    isCancelledRef.current = false;
    setMessage(null);
    setReplacedLooks(null);
    await flushSave();

    const stop = new AbortController();
    sendStopRef.current = stop;
    let sent = 0;
    let alreadyThere = 0;
    const arrived = new Map<string, string>();
    let stopReason: string | null = null;
    const failed = await exportEach(targets, 'Sending photos', async (project, blob) => {
      const name = getSessionFileName(project.id, project.name, getEdits(project));
      const result = await sendToSession(session.id, blob, name, stop.signal);
      if (result === 'sent') {
        sent += 1;
        arrived.set(project.id, name);
      } else if (result === 'already-there') {
        alreadyThere += 1;
        arrived.set(project.id, name);
      } else if (result === 'failed') {
        throw new Error('The photo could not be sent.');
      } else {
        stopReason = result === 'storage-full' ? 'Your storage is full.' : 'That album no longer exists.';
        isCancelledRef.current = true;
      }
    });

    setSelectedIds(null);
    if (goesBack && sent + alreadyThere > 0) {
      await flushSave();
      isLeavingRef.current = true;
      rememberOpen(null);
      window.location.assign(url);
      return;
    }
    if (sent + alreadyThere > 0) {
      setSentNotice({ url, sessionName: session.name, sent, alreadyThere });
      // Photos can be edited while they are being sent, and those newer edits are only here
      await flushSave();
      const current = compact(await Promise.all([...arrived.keys()].map((id) => loadProject(id))));
      const unchanged = current.filter(
        (project) => getSessionFileName(project.id, project.name, getEdits(project)) === arrived.get(project.id),
      );
      if (unchanged.length > 0) {
        setSentPhotos({ photos: unchanged, sessionName: session.name });
      }
    }
    const missing = targets.length - sent - alreadyThere;
    if (stopReason) {
      setMessage(
        `${t(stopReason)} ${t("{missing} of {total} photos weren't sent.", { missing, total: targets.length })}`,
      );
    } else if (failed > 0) {
      showProblem(
        t("{failed} of {total} photos couldn't be sent. You can try again; nothing is sent twice.", {
          failed,
          total: targets.length,
        }),
        'other',
      );
    }
  };

  const saveToItsAlbum = async (target: EditorProject, album: EditedAlbum) => {
    setMessage(null);
    setProgress({ label: 'Sending photos', done: 0, total: 1 });
    const choice = await findEditedAlbum(album).catch(() => undefined);
    setProgress(null);
    if (choice?.canAdd) {
      await sendMany([target], choice, true);
    } else {
      setMessage(choice === undefined ? "The album couldn't be reached. Try again." : 'That album no longer exists.');
    }
  };

  const finishCropping = useCallback(
    (draft: CropDraft) => {
      changeEdits((current) => ({
        ...current,
        ...(!isSamePerspective(current.crop, draft.crop) && moveWithPerspective(current, current.crop, draft.crop)),
        crop: draft.crop,
      }));
      setCropDraft(null);
    },
    [changeEdits],
  );

  useEffect(() => {
    if (!cropDraft || leave) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      const isOnButton = event.target instanceof HTMLButtonElement;
      if (event.key === 'Escape' && !isTyping(event.target)) {
        setCropDraft(null);
      } else if (event.key === 'Enter' && !isTyping(event.target) && !isOnButton) {
        finishCropping(cropDraft);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [cropDraft, finishCropping, leave]);

  const chooseTool = (next: Tool) => {
    if (next !== activeTool) {
      setDraftMask(null);
      setNewMaskId(null);
    }
    setIsPhoneCurveOpen(false);
    setIsPickingGray(false);
    setNotice(null);
    if (next === 'Crop') {
      if (!cropDraft && photo) {
        setCropDraft(startCropDraft(edits.crop, photo.size));
      }
      return;
    }
    if (cropDraft) {
      finishCropping(cropDraft);
    }
    setTool(next);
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

  const importPresets = async (files: readonly File[]) => {
    setMessage(null);
    const { added, failed } = await readPresets(files, savedPresets, createId);
    try {
      await Promise.all(added.map((preset) => savePreset(omit(preset, 'leftOut'))));
    } catch {
      setMessage("That preset couldn't be saved in this browser.");
      return;
    }
    await refreshSaved();
    const parts = uniq(added.flatMap((preset) => preset.leftOut)).map((part) => t(part)).join(', ');
    const count = added.filter(({ id }) => !savedPresets.some((saved) => saved.id === id)).length;
    const countText = count === 1 ? t('1 preset added.') : t('{count} presets added.', { count });
    const messages = [
      ...(files.length > 1 && added.length > 0 ? [count > 0 ? countText : t('These presets were already here.')] : []),
      ...(failed.length > 0 ? [t("{names} couldn't be read. Choose .cube LUTs or Lightroom .xmp presets.", { names: failed.join(', ') })] : []),
      ...(parts && files.length > 1 ? [t('Some can look a little different here, because these parts only work in Lightroom: {parts}.', { parts })] : []),
      ...(parts && files.length === 1 ? [t('Preset added. It can look a little different here, because these parts only work in Lightroom: {parts}.', { parts })] : []),
    ];
    if (messages.length > 0) {
      setMessage(messages.join(' '));
    }
    if (added.length === 1) {
      const [{ adjustments: look }] = added;
      changeAdjustments((current) => (look.lut ? { ...current, ...pick(look, ['lut', 'lutStrength']) } : look));
    }
  };

  const removePreset = async (preset: Preset) => {
    try {
      await Promise.all([waitForClosed(), deletePreset(preset.id)]);
    } catch {
      setMessage("That preset couldn't be deleted.");
      return;
    }
    await refreshSaved();
  };

  const askToRemovePreset = (preset: Preset) =>
    setConfirmation({
      title: t('Delete "{name}"?', { name: preset.label }),
      description: t('Photos that already use this preset keep their look.'),
      action: t('Delete'),
      onConfirm: () => void removePreset(preset),
    });

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const files = [...(event.target.files ?? [])];
    // Clearing the value lets the same file be picked again.
    event.target.value = '';
    if (files.length > 0) {
      void openFiles(files);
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

  const openDropped = (dropped: FileList) => {
    setIsDragging(false);
    const files = [...dropped];
    if (files.length > 0 && !isOpening && !progress) {
      void openFiles(files);
    }
  };
  const openDroppedRef = useRef(openDropped);
  openDroppedRef.current = openDropped;

  const handleDrop = (event: DragEvent) => {
    event.preventDefault();
    openDropped(event.dataTransfer.files);
  };

  // The text below the start screen isn't part of the editor, and the browser would leave to show the photo
  useEffect(() => {
    if (!isStart) {
      return;
    }
    const handleOver = (event: globalThis.DragEvent) => {
      if (!event.defaultPrevented && event.dataTransfer?.types.includes('Files')) {
        event.preventDefault();
        setIsDragging(true);
      }
    };
    const handleLeave = ({ relatedTarget }: globalThis.DragEvent) => {
      if (!relatedTarget) {
        setIsDragging(false);
      }
    };
    const handleOutsideDrop = (event: globalThis.DragEvent) => {
      if (!event.defaultPrevented && event.dataTransfer?.types.includes('Files')) {
        event.preventDefault();
        openDroppedRef.current(event.dataTransfer.files);
      }
    };
    document.addEventListener('dragover', handleOver);
    document.addEventListener('dragleave', handleLeave);
    document.addEventListener('drop', handleOutsideDrop);
    return () => {
      document.removeEventListener('dragover', handleOver);
      document.removeEventListener('dragleave', handleLeave);
      document.removeEventListener('drop', handleOutsideDrop);
    };
  }, [isStart]);

  const changeAdjustments = (
    update: (current: Adjustments) => Adjustments,
    group: string | null = null,
  ) =>
    changeEdits(
      (current) => ({ ...current, adjustments: update(current.adjustments) }),
      group,
    );

  const handleSliderChange = (key: AdjustmentKey, value: number) =>
    changeAdjustments((current) => ({ ...current, [key]: value }), key);

  const changeGrade = (values: Partial<Record<GradeKey, number>>) =>
    changeAdjustments((current) => ({ ...current, ...values }), 'grade');

  const changeCurves = (curves: Curves) =>
    changeAdjustments((current) => ({ ...current, curves }), 'curves');

  const changeMasks = (update: (current: Mask[]) => Mask[], group: string | null = null) =>
    changeEdits((current) => ({ ...current, masks: update(current.masks) }), group);

  const putMask = (current: Mask[], mask: Mask): Mask[] => {
    if (current.some(({ id }) => id === mask.id)) {
      return current.map((item) => (item.id === mask.id ? mask : item));
    }
    return current.length < MAX_MASKS ? [...current, mask] : current;
  };

  const removeMask = (id: string, group: string | null = null) => changeMasks((current) => current.filter((mask) => mask.id !== id), group);

  const changeMask = (mask: Mask, group: string | null = null) => {
    if (isBlankMask(mask) || isEqual(mask, draftMask)) {
      setDraftMask(mask);
      removeMask(mask.id, group);
    } else {
      changeMasks((current) => putMask(current, mask), group);
    }
  };

  const addMask = (kind: MaskKind) => {
    if (!photo) {
      return;
    }
    const mask = createMask(kind, createId(), edits.crop, photo.size);
    setDraftMask(mask);
    setOpenMaskId(mask.id);
    setIsMaskAreaShown(false);
    setBrush((current) => ({ ...current, isErasing: false, isSelecting: kind === 'object' }));
  };

  const openMaskById = (id: string | null) => {
    setNewMaskId(id === null && openMaskId === draftMask?.id && masks.some((mask) => mask.id === openMaskId) ? openMaskId : null);
    setDraftMask(null);
    setOpenMaskId(id);
    setBrush((current) => ({ ...current, isSelecting: true }));
  };

  const changeCamera = (next: CameraSettings) =>
    changeEdits((current) => {
      const lensFix = photo?.lensFix;
      const isSwitchingLens = next.hasLensFix !== current.camera.hasLensFix;
      if (!lensFix || !isSwitchingLens) {
        return { ...current, camera: next };
      }
      // The lens is fixed before the photo is straightened, so its points move there and back.
      const flat = moveWithPerspective(current, current.crop, NO_PERSPECTIVE);
      const moved = moveWithLens(hasPerspective(current.crop) ? flat : current, lensFix, photo.size, next.hasLensFix);
      return {
        ...current,
        ...(hasPerspective(current.crop) ? moveWithPerspective(moved, NO_PERSPECTIVE, current.crop) : moved),
        camera: next,
      };
    });

  const updateStroke = (next: BrushStroke | null) => {
    strokeRef.current = next;
    setStroke(next);
  };

  // Rounded to a fraction of a pixel, because every point is saved with the photo.
  const roundPoint = ({ x, y }: Point): Point => ({ x: Number(x.toFixed(5)), y: Number(y.toFixed(5)) });

  const extendStroke = (point: Point) => {
    const current = strokeRef.current;
    const last = current?.points.at(-1);
    if (!current || !last || !photo) {
      return;
    }
    const { width, height } = photo.size;
    const distance = Math.hypot((point.x - last.x) * width, (point.y - last.y) * height) / Math.max(width, height);
    if (distance >= current.size * STROKE_SPACING) {
      updateStroke({ ...current, points: [...current.points, roundPoint(point)] });
    }
  };

  const addStroke = (added: BrushStroke) => {
    // Read now, because someone can leave before the update runs
    const { current: draft } = draftMaskRef;
    changeMasks((current) => {
      const mask = [...current, ...(draft ? [draft] : [])].find(({ id }) => id === openMaskId);
      if (!mask || !isPainted(mask)) {
        return current;
      }
      const next = { ...mask, strokes: [...mask.strokes, added] };
      return isBlankMask(next) ? current : putMask(current, next);
    });
  };

  const finishStroke = () => {
    const finished = strokeRef.current;
    updateStroke(null);
    if (finished) {
      addStroke(finished);
    }
  };

  const cancelObject = useCallback(() => {
    objectSearchRef.current?.abort();
    objectSearchRef.current = null;
    strokeRef.current = null;
    setStroke(null);
    setIsFindingObject(false);
    setIsObjectLoading(false);
  }, []);

  const measureCloseReach = (): number => {
    const shown = editorRef.current?.querySelector<HTMLElement>('[data-editor-frame] canvas[role=img]');
    if (!shown || !photo) {
      return 0;
    }
    const reach = window.matchMedia('(pointer: coarse)').matches ? FINGER_CLOSE_REACH : MOUSE_CLOSE_REACH;
    return (reach * photo.size.width) / Math.max(1, shown.offsetWidth);
  };

  const lightUpMask = () => {
    setLitMaskId(openMaskId);
    window.clearTimeout(lightTimerRef.current);
    lightTimerRef.current = window.setTimeout(() => setLitMaskId(null), MASK_LIGHT_MS);
  };

  const finishObject = async () => {
    const drawn = strokeRef.current;
    if (!drawn || !image || !photo) {
      cancelObject();
      return;
    }
    const line = { ...drawn, points: closeLine(drawn.points, photo.size, closeReachRef.current) };
    const xs = line.points.map(({ x }) => x * photo.size.width);
    const ys = line.points.map(({ y }) => y * photo.size.height);
    const reach = Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    if (reach < Math.max(photo.size.width, photo.size.height) * MIN_OBJECT_SIZE) {
      cancelObject();
      setMessage('Draw the line all the way around it.');
      return;
    }
    // Taking away follows the line itself, because what goes is often only a piece of something.
    if (line.isErasing) {
      cancelObject();
      addStroke({ points: [], size: 0, softness: 0, isErasing: true, rings: [line.points] });
      return;
    }
    const search = new AbortController();
    objectSearchRef.current = search;
    updateStroke(null);
    setStroke(line);
    setMessage(null);
    setIsFindingObject(true);
    try {
      const rings = await findObject(image, line.points, search.signal, () => setIsObjectLoading(true));
      cancelObject();
      if (rings.length === 0) {
        setMessage(NO_OBJECT);
      } else {
        addStroke({ points: [], size: 0, softness: 0, isErasing: false, rings });
        lightUpMask();
      }
    } catch {
      if (!search.signal.aborted) {
        cancelObject();
        setMessage(NO_OBJECT);
      }
    }
  };

  const showBrushSize = () => {
    setIsBrushSizeShown(true);
    window.clearTimeout(sizeTimerRef.current);
    sizeTimerRef.current = window.setTimeout(() => setIsBrushSizeShown(false), SIZE_SHOWN_MS);
  };

  const changeBrush = (next: BrushSettings) => {
    if (next.size !== brush.size) {
      showBrushSize();
    }
    setBrush(next);
  };

  const changeSpots = (update: (current: Spot[]) => Spot[], group: string | null = null) =>
    changeEdits((current) => ({ ...current, spots: update(current.spots) }), group);

  const changeSpot = (spot: Spot, group: string | null = null) =>
    changeSpots((current) => current.map((item) => (item.id === spot.id ? spot : item)), group);

  const removeSpot = (id: string) => {
    changeSpots((current) => current.filter((spot) => spot.id !== id));
    setSelectedSpotId(null);
  };

  const finishSpot = () => {
    const finished = strokeRef.current;
    updateStroke(null);
    if (!finished || !image) {
      return;
    }
    const { points, size } = finished;
    const [offset] = findSources(image, { points, size }, spots);
    if (!offset) {
      setMessage("That's too large to remove. Try a smaller size.");
      return;
    }
    const spot: Spot = { id: createId(), points, size, offset };
    changeSpots((current) => [...current, spot]);
    setSelectedSpotId(spot.id);
  };

  const tryAnotherSource = (spot: Spot) => {
    if (!image) {
      return;
    }
    const others = spots.filter(({ id }) => id !== spot.id);
    const places = findSources(image, spot, others);
    // Starts over at the best one after the last, or after it was dragged somewhere else.
    const current = places.findIndex((place) => isEqual(place, spot.offset));
    const offset = places[(current + 1) % places.length];
    if (offset) {
      changeSpot({ ...spot, offset });
    }
  };

  const isToolChanged = (keys: (keyof Adjustments)[]): boolean =>
    !isEqual(pick(adjustments, keys), pick(DEFAULT_ADJUSTMENTS, keys));

  const changedTools: Tool[] = [];
  if (isToolChanged(TOOL_KEYS.Light)) {
    changedTools.push('Light');
  }
  if (isToolChanged(TOOL_KEYS.Color)) {
    changedTools.push('Color');
  }
  if (isToolChanged(TOOL_KEYS.Detail)) {
    changedTools.push('Detail');
  }
  if (masks.length > 0) {
    changedTools.push('Masks');
  }
  if (spots.length > 0) {
    changedTools.push('Retouch');
  }
  if (!isEqual(edits.crop, FULL_CROP)) {
    changedTools.push('Crop');
  }

  const openId = photo?.id;
  const activeTool = cropDraft ? 'Crop' : tool;
  const lastToolRef = useRef<Tool>(activeTool);
  useLayoutEffect(() => {
    const last = lastToolRef.current;
    lastToolRef.current = activeTool;
    if (last !== activeTool && editorRef.current) {
      const find = (name: Tool) => TOOLS.findIndex((item) => item.tool === name);
      slideTools(editorRef.current, find(activeTool) > find(last));
    }
  }, [activeTool]);
  const isAdjusting = activeTool === 'Light' || activeTool === 'Color' || activeTool === 'Detail';
  const isCurveOnPhoto = isPhoneCurveOpen && activeTool === 'Light';
  const isMasking = activeTool === 'Masks';
  const isRetouching = activeTool === 'Retouch';
  const aiMove = useAiMoves(isAiWorking, edits, chooseTool);
  useEffect(() => {
    // Their marks can be changed on the photo, which the chat has no buttons for
    if (isChatShown && (isMasking || isRetouching)) {
      chooseTool('Presets');
    }
  }, [isChatShown, isMasking, isRetouching]);
  const isRetouchEditable = isRetouching && !isShowingOriginal && !isComparing;
  const openMask = isMasking && !isShowingOriginal ? shownMasks.find(({ id }) => id === openMaskId) : undefined;
  const isMaskEditable = openMask !== undefined && !isComparing;
  const shownMaskId = isMaskEditable && (isMaskAreaShown || !hasMaskEffect(openMask)) ? openMask.id : null;

  const isGrayPickable = isPickingGray && activeTool === 'Color' && !isComparing && !isShowingOriginal;
  useEffect(() => {
    if (!isPickingGray) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setIsPickingGray(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isPickingGray]);

  const changePickingGray = (isPicking: boolean) => {
    setIsPickingGray(isPicking);
    setIsComparing(false);
    setMessage(null);
    setNotice(null);
  };

  const pickGray = (point: Point) => {
    const found = image && findWhiteBalance(image, point);
    if (!found) {
      setMessage("That spot can't be made gray. Pick something gray or white that isn't too dark or too bright.");
      return;
    }
    setMessage(null);
    setIsPickingGray(false);
    history.endStep();
    changeAdjustments((current) => ({ ...current, ...found.balance }));
    setNotice(found.isExact ? null : t("That's as far as the colors go. Another spot may look better."));
  };

  const getPickHandler = (): ((point: Point) => void) | null => {
    if (isGrayPickable) {
      return pickGray;
    }
    if (image && isMaskEditable && openMask.kind === 'color') {
      return (point) => {
        history.endStep();
        changeMask({ ...openMask, color: pickMaskColor(image, point) });
      };
    }
    return null;
  };

  const isSelectingObject = isMaskEditable && openMask.kind === 'object' && brush.isSelecting;

  // Leaving in the middle of a line, or while the object is being looked for, drops it.
  useEffect(() => {
    if (!isSelectingObject) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && (strokeRef.current || objectSearchRef.current)) {
        event.preventDefault();
        cancelObject();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      cancelObject();
    };
  }, [cancelObject, isSelectingObject, openMaskId, openId]);

  // Kept the same between renders, because a new list redraws the photo.
  const flatEdits = useMemo(
    () => (isCropping && hasPerspective(edits.crop) ? moveWithPerspective(edits, edits.crop, NO_PERSPECTIVE) : null),
    [edits, isCropping],
  );
  const drawnMasks = useMemo(() => {
    if (isShowingOriginal) {
      return NO_MASKS;
    }
    if (flatEdits) {
      return flatEdits.masks;
    }
    return stroke && !isSelectingObject
      ? shownMasks.map((mask) =>
          isPainted(mask) && mask.id === openMaskId ? { ...mask, strokes: [...mask.strokes, stroke] } : mask,
        )
      : shownMasks;
  }, [flatEdits, isSelectingObject, isShowingOriginal, shownMasks, openMaskId, stroke]);

  const getBrushHandlers = (): BrushHandlers | null => {
    const shared = {
      isSizeShown: isBrushSizeShown,
      onMove: extendStroke,
      onCancel: () => updateStroke(null),
    };
    if (isRetouchEditable) {
      return {
        ...shared,
        size: spotSize,
        onStart: (point) => {
          setSelectedSpotId(null);
          updateStroke({ size: spotSize, softness: 0, isErasing: false, points: [roundPoint(point)] });
        },
        onEnd: finishSpot,
      };
    }
    if (isSelectingObject) {
      return {
        ...shared,
        size: 0,
        isSizeShown: false,
        onStart: (point, isAltHeld) => {
          if (!objectSearchRef.current) {
            setMessage(null);
            closeReachRef.current = measureCloseReach();
            updateStroke({ size: OBJECT_LINE_STEP, softness: 0, isErasing: isAltHeld, points: [roundPoint(point)] });
          }
        },
        // While it looks for the object, touches only move the photo.
        onCancel: () => {
          if (!objectSearchRef.current) {
            cancelObject();
          }
        },
        onEnd: () => {
          if (!objectSearchRef.current) {
            void finishObject();
          }
        },
      };
    }
    if (isMaskEditable && isPainted(openMask)) {
      return {
        ...shared,
        size: brush.size,
        onStart: (point) => updateStroke({ ...pick(brush, ['size', 'softness', 'isErasing']), points: [roundPoint(point)] }),
        onEnd: finishStroke,
      };
    }
    return null;
  };

  const retouchHandlers: RetouchHandlers | null = isRetouchEditable
    ? {
        spots: areSpotMarksShown ? spots : NO_SPOTS,
        selectedId: selectedSpotId,
        draft: stroke,
        onSelect: setSelectedSpotId,
        onChange: (spot) => changeSpot(spot, 'spot-source'),
        onRemove: removeSpot,
      }
    : null;

  const hasOwnReset = isAdjusting || isMasking || isRetouching;
  const canReset = hasOwnReset ? changedTools.includes(activeTool) : changedTools.length > 0;

  // The camera settings are switches of their own, and part of what the photo starts from.
  const resetAll = () => {
    setDraftMask(null);
    changeEdits((current) => ({ ...DEFAULT_EDITS, camera: current.camera }));
  };

  const resetTool = () => {
    if (isMasking) {
      setDraftMask(null);
      changeMasks(() => []);
    } else if (isRetouching) {
      changeSpots(() => []);
    } else if (isAdjusting) {
      changeAdjustments((current) => ({ ...current, ...pick(DEFAULT_ADJUSTMENTS, TOOL_KEYS[activeTool]) }));
    } else {
      resetAll();
    }
  };

  const choosePhoto = async () => {
    const files = await pickOnAndroid();
    if (!files) {
      fileInputRef.current?.click();
    } else if (files.length > 0) {
      void openFiles(files);
    }
  };

  const startSending = (targets: EditorProject[]) => {
    if (mustStopOffline(t('Sending to an album needs internet.'))) {
      return;
    }
    setSentNotice(null);
    const album = targets.length === 1 ? getEditedAlbum(targets[0].id) : undefined;
    if (album) {
      void saveToItsAlbum(targets[0], album);
      return;
    }
    setSendTargets(targets);
  };

  const openedProject = projects.find(({ id }) => id === photo?.id);

  /** Saves how the open version looks now, and then runs the change on the whole list. */
  const changeVersions = async (
    getNext: (versions: PhotoVersion[], current: EditorProject) => { versions: PhotoVersion[]; versionId: string; edits: Edits },
  ) => {
    if (!photo || isChangingVersion) {
      return;
    }
    const { id } = photo;
    setIsChangingVersion(true);
    try {
      await flushSave();
      const current = await loadProject(id);
      if (!current) {
        throw new Error('That photo is no longer saved in this browser.');
      }
      const saved = getEdits(current);
      const picture = await renderThumbnail(current.thumbnail, saved);
      const versions = current.versions ?? [{ id: createId(), number: 1, edits: saved }];
      const versionId = current.versionId ?? versions[0].id;
      const next = getNext(
        versions.map((version) => (version.id === versionId ? { ...version, edits: saved, picture } : version)),
        { ...current, versionId },
      );
      const changes = { versions: next.versions, versionId: next.versionId, ...next.edits };
      await saveVersions(id, changes);
      setProjects((list) => list.map((project) => (project.id === id ? { ...project, ...changes } : project)));
      // Another photo may have been opened in the meantime.
      if (openRef.current?.id === id && next.versionId !== versionId) {
        const nextEdits = photo ? dropBlankMasks(next.edits, photo.size) : next.edits;
        lastQueuedRef.current = nextEdits;
        setOpenMaskId(null);
        setDraftMask(null);
        setSelectedSpotId(null);
        history.reset(nextEdits);
        setAreVersionsShown(false);
      }
    } catch {
      setMessage("That version couldn't be saved in this browser.");
    } finally {
      setIsChangingVersion(false);
    }
  };

  const addVersion = () =>
    changeVersions((versions, current) => {
      const added = { id: createId(), number: Math.max(...versions.map(({ number }) => number)) + 1, edits: getEdits(current) };
      return { versions: [...versions, added], versionId: added.id, edits: added.edits };
    });

  const openVersion = ({ id }: PhotoVersion) =>
    changeVersions((versions, current) => {
      const target = versions.find((version) => version.id === id);
      return target
        ? {
            versions,
            versionId: id,
            // Versions made before a tool existed have no value for it.
            edits: getEdits({ ...current, ...target.edits }),
          }
        : { versions, versionId: current.versionId ?? id, edits: getEdits(current) };
    });

  const removeVersion = ({ id }: PhotoVersion) =>
    changeVersions((versions, current) => ({
      versions: versions.filter((version) => version.id !== id),
      versionId: current.versionId ?? id,
      edits: getEdits(current),
    }));

  const shownProjects = useMemo(() => organizePhotos(projects, view, openId), [openId, projects, view]);
  // Photos can stop matching while picked, for example after losing their stars.
  const shownSelectedIds = useMemo(
    () => selectedIds && new Set(shownProjects.filter(({ id }) => selectedIds.has(id)).map(({ id }) => id)),
    [selectedIds, shownProjects],
  );
  const isBusy = isOpening || progress !== null;
  // The page keeps its ghost until it's known what to show, or until the photo from before a reload is back
  const isWaiting = !photo && (!hasLoadedSaved || isReturning);

  /** Returns whether the key did something. */
  const pressPhotoKey = (key: string): boolean => {
    if (!openedProject) {
      return false;
    }
    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      const index = shownProjects.indexOf(openedProject) + (key === 'ArrowLeft' ? -1 : 1);
      const next = shownProjects[index];
      if (next && !isBusy) {
        void openProject(next.id);
      }
      return next !== undefined;
    }
    if (key.toLowerCase() === 'f') {
      void changeDetails([openedProject], { isFavorite: !openedProject.isFavorite });
      return true;
    }
    if (/^\d$/.test(key) && Number(key) <= MAX_RATING) {
      void changeDetails([openedProject], { rating: Number(key) });
      return true;
    }
    return false;
  };
  const pressPhotoKeyRef = useRef(pressPhotoKey);
  pressPhotoKeyRef.current = pressPhotoKey;
  const arePhotoKeysOn =
    photo !== null && !cropDraft && !confirmation && !sendTargets && !sentPhotos && !folderDraft && !areVersionsShown && selectedIds === null;

  useEffect(() => {
    if (!arePhotoKeysOn) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      const isArrow = event.key.startsWith('Arrow');
      // Sliders, points and menus use the same keys.
      if (
        event.defaultPrevented ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        (event.repeat && !isArrow) ||
        isTyping(event.target) ||
        target?.closest('[role=menu], [role=dialog]') ||
        (isArrow && target?.closest('input, [role=slider], [role=application], svg [tabindex]'))
      ) {
        return;
      }
      if (pressPhotoKeyRef.current(event.key)) {
        event.preventDefault();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [arePhotoKeysOn]);

  /** The phone's back button closes what is on top, one thing at a time. */
  const goBack = () => {
    if (!photo) {
      return;
    }
    if (isPickingGray) {
      setIsPickingGray(false);
    } else if (isAiWorking) {
      chat.cancel();
    } else if (isChatShown) {
      closeChat();
    } else if (leave || confirmation || folderDraft || sendTargets || sentPhotos || areVersionsShown) {
      setAreVersionsShown(false);
      setLeave(null);
      setConfirmation(null);
      setFolderDraft(null);
      setSendTargets(null);
      setSentPhotos(null);
    } else if (cropDraft) {
      setLeave(() => () => {
        setCropDraft(null);
        void showAllPhotos();
      });
    } else {
      void showAllPhotos();
      return;
    }
    setHistoryStep('pushState', true);
  };
  const goBackRef = useRef(goBack);
  goBackRef.current = goBack;

  useEffect(() => {
    const handleBack = (event: Event) => {
      // Back to the tab someone came from
      if (getBasePath(window.location.pathname) !== '/editor') {
        return;
      }
      event.preventDefault();
      if (isPhotoStep(window.history.state)) {
        // Going forward to a closed photo has nothing to show
        window.history.back();
        return;
      }
      // The language can have changed since this step was made
      setHistoryStep('replaceState', false);
      goBackRef.current();
    };
    document.addEventListener('everspass:back', handleBack);
    return () => document.removeEventListener('everspass:back', handleBack);
  }, []);

  const closeChat = () => {
    setIsChatOpen(false);
    document.querySelector<HTMLElement>('[data-chat-button]')?.focus();
  };
  const openChat = () => {
    setIsComparing(false);
    setIsChatOpen(true);
  };

  const toggleMarkingLost = () => setIsMarkingLost((current) => !current);

  const savedPhotosProps = {
    projects: shownProjects,
    folders,
    isDisabled: isBusy,
    selectedIds: shownSelectedIds,
    onSelectedChange: setSelectedIds,
    onOpen: (id: string) => void openProject(id),
    onRemove: askToRemove,
    onAuto: (targets: EditorProject[]) => void autoAdjustMany(targets),
    onDownload: (targets: EditorProject[]) => void downloadMany(targets),
    onSend: startSending,
    onDetailsChange: (targets: EditorProject[], details: PhotoDetails) => void changeDetails(targets, details),
    onMove: (targets: EditorProject[], folderId: string | undefined) =>
      void moveToFolder(targets, folderId, folders.find(({ id }) => id === folderId)?.name),
    onCreateFolder: (photosToMove: EditorProject[]) => setFolderDraft({ photosToMove }),
  };

  return (
    <div
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      data-page-waiting={isWaiting || undefined}
      data-editor-full={!isStart || undefined}
      style={keyboardRoom}
      className={cn(
        'flex flex-col bg-white text-slate-900 dark:bg-slate-950 dark:text-slate-100',
        !isStart && 'fixed inset-x-0 z-40',
        // The nav bar stays visible above, and makes room while a photo is open.
        !isStart &&
          (photo
            ? 'bottom-0 top-0 pb-[env(safe-area-inset-bottom)]'
            : 'bottom-[var(--tabs-height)] top-16 pb-[var(--safe-bottom)]'),
      )}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={PHOTO_ACCEPT}
        onChange={handleFileChange}
        className="hidden"
        aria-label={t('Choose photos')}
      />
      {photo && <h1 className="sr-only">{t('Photo Editor')}</h1>}
      <div className="relative min-h-0 flex-1">
        {photo && hasAiKey && <ChatStatus chat={chat} undoneId={undoneAnswerId} />}
        {photo && image && isAiWorking && (
          <Button
            variant="secondary-cta"
            autoFocus
            className="absolute right-2 top-2 z-20 h-10 px-4 lg:right-[25.25rem]"
            onClick={chat.cancel}
          >
            {t('Cancel')}
          </Button>
        )}
        {photo && image ? (
          <div
            ref={editorRef}
            className={cn(
              EDITOR_LAYOUT,
              isEntering && 'editor-entering',
            )}
          >
            <EditorToolbar
              photoName={photo.name}
              isOpening={isOpening || progress !== null}
              canUndo={history.canUndo}
              canRedo={history.canRedo}
              canReset={changedTools.length > 0}
              albumName={getEditedAlbum(photo.id)?.name}
              canSend={openedProject !== undefined && cropDraft === null && progress === null}
              isComparing={isComparing}
              isShowingOriginal={isShowingOriginal}
              isCropping={cropDraft !== null}
              onOpen={choosePhoto}
              onShowAll={() => void showAllPhotos()}
              onUndo={history.undo}
              onRedo={history.redo}
              onReset={resetAll}
              onShowVersions={() => void flushSave().then(() => setAreVersionsShown(true))}
              versionNumber={openedProject?.versions?.find(({ id }) => id === openedProject.versionId)?.number ?? null}
              onSend={() => openedProject && startSending([openedProject])}
              onDownload={() => {
                setProgress({ label: 'Preparing photos', done: 0, total: 1 });
                void downloadPhoto({ file: photo.file, name: photo.name, edits, takenAt: openedProject?.takenAt, onMessage: setMessage }, t).then(() => setProgress(null));
              }}
              onToggleCompare={() => setIsComparing((current) => !current)}
              onShowOriginal={setIsShowingOriginal}
              chat={hasAiKey ? { isOpen: isChatShown, onToggle: () => (isChatOpen ? closeChat() : openChat()) } : null}
              isLocked={isAiWorking}
              exportButton={
                <ExportButton
                  file={photo.file}
                  name={photo.name}
                  edits={edits}
                  takenAt={openedProject?.takenAt}
                  isDisabled={cropDraft !== null || progress !== null}
                  onMessage={setMessage}
                />
              }
            />

            {/* One undo step for the whole request, so nothing else may change the photo meanwhile. */}
            <div
              data-editor-area
              inert={isAiWorking}
              className={cn(
                'relative min-h-0 flex-1 bg-slate-200 dark:bg-[#0c0e0c]',
                // Hidden rather than turned off, so the compare line keeps its position.
                isShowingOriginal && '[&_[role=slider]]:invisible',
              )}
            >
              <EditorCanvas
                file={photo.file}
                image={image}
                photoSize={photo.size}
                camera={camera}
                adjustments={isShowingOriginal ? DEFAULT_ADJUSTMENTS : adjustments}
                masks={drawnMasks}
                openMask={isMaskEditable ? openMask : undefined}
                shownMaskId={shownMaskId}
                litMaskId={isMaskEditable && openMask.id === litMaskId ? litMaskId : null}
                spots={isShowingOriginal ? NO_SPOTS : (flatEdits?.spots ?? spots)}
                retouch={retouchHandlers}
                brush={getBrushHandlers()}
                objectLine={
                  isSelectingObject && stroke
                    ? { points: closeLine(stroke.points, photo.size, closeReachRef.current), isFinding: isFindingObject }
                    : null
                }
                onPick={getPickHandler()}
                onMaskChange={(mask) => changeMask(mask, 'mask-shape')}
                onStepEnd={history.endStep}
                crop={edits.crop}
                cropDraft={cropDraft}
                onCropChange={(crop) =>
                  setCropDraft((current) => current && updateDraftCrop(current, crop))
                }
                isComparing={isComparing && cropDraft === null}
                isMarkingLost={isMarkingLost && cropDraft === null}
                overlay={
                  isCurveOnPhoto && !isShowingOriginal && (
                    <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-10 [container-type:size] lg:hidden">
                      <div className="pointer-events-auto h-[min(100cqw,100cqh,22rem)] w-[min(100cqw,100cqh,22rem)]">
                        <CurveEditor
                          curves={adjustments.curves}
                          channel={curveChannel}
                          onChange={changeCurves}
                          onStepEnd={history.endStep}
                          isOverPhoto
                        />
                      </div>
                    </div>
                  )
                }
                onMessage={setMessage}
              />
              {isAiWorking && (
                <p aria-hidden data-chat-step className="pointer-events-none absolute inset-x-0 bottom-14 flex justify-center px-3">
                  <span className="flex items-center gap-2 rounded-md bg-black/80 px-3 py-2 text-sm text-white">
                    <LoaderCircle className="h-4 w-4 motion-safe:animate-spin" />
                    {t(chat.steps.at(-1)?.text ?? 'Working on your photo')}
                  </span>
                </p>
              )}
              {/* Phones only have room for it on top of the photo. */}
              {isAdjusting && !isCurveOnPhoto && !isAiWorking && !isChatShown && (
                <Histogram
                  isMarkingLost={isMarkingLost}
                  onToggle={toggleMarkingLost}
                  className="absolute bottom-3 left-3 w-36 opacity-90 lg:hidden"
                />
              )}
            </div>

            <div
              data-editor-panel
              inert={isAiWorking}
              className={cn(
                'shrink-0 overflow-y-auto overflow-x-hidden overscroll-contain lg:col-start-2 lg:row-span-3 lg:row-start-1 lg:block lg:border-l lg:border-slate-200 lg:px-5 lg:pb-6 lg:pt-3 lg:dark:border-slate-800',
                activeTool === 'Photos' && 'max-lg:!hidden',
                // One height for every tool, so the photo doesn't move when switching on phones.
                !cropDraft && 'max-lg:flex max-lg:h-[9.5rem] max-lg:flex-col max-lg:justify-center',
                isChatShown && '!hidden',
              )}
            >
              {!cropDraft && (
                <Histogram
                  isMarkingLost={isMarkingLost}
                  onToggle={toggleMarkingLost}
                  className="hidden w-full lg:block"
                />
              )}
              <div className="mb-3 mt-4 hidden items-baseline justify-between lg:flex">
                <h2 className="text-xl font-bold text-slate-950 [font-stretch:115%] dark:text-white">
                  {t(activeTool === 'Photos' ? 'Presets' : activeTool)}
                </h2>
                {!cropDraft && (
                  <button
                    type="button"
                    onClick={resetTool}
                    disabled={!canReset}
                    className="text-sm text-slate-600 hover:text-slate-950 disabled:pointer-events-none disabled:opacity-40 dark:text-slate-400 dark:hover:text-white"
                  >
                    {t(hasOwnReset ? 'Reset' : 'Reset all')}
                  </button>
                )}
              </div>
              {cropDraft && (
                <CropPanel
                  draft={cropDraft}
                  photo={photo.size}
                  onChange={setCropDraft}
                  onCancel={() => setCropDraft(null)}
                  onDone={() => finishCropping(cropDraft)}
                />
              )}
              {isAdjusting && (
                <AdjustmentPanel
                  tool={activeTool}
                  adjustments={adjustments}
                  camera={{
                    settings: camera,
                    canMatchColors: isRawImage(photo.preview) && photo.preview.look !== null,
                    isRaw: isRawImage(photo.preview),
                    lensFix: photo.lensFix,
                    onChange: changeCamera,
                  }}
                  curveChannel={curveChannel}
                  onCurveChannelChange={setCurveChannel}
                  isPhoneCurveOpen={isPhoneCurveOpen}
                  onPhoneCurveOpenChange={setIsPhoneCurveOpen}
                  onChange={handleSliderChange}
                  onGradeChange={changeGrade}
                  onCurvesChange={changeCurves}
                  isPickingGray={isPickingGray}
                  onPickingGrayChange={changePickingGray}
                  move={aiMove}
                  onStepEnd={history.endStep}
                  onAuto={() => void autoAdjustOpen()}
                  isAutoDisabled={!image || progress !== null}
                />
              )}
              {isMasking && (
                <MaskPanel
                  masks={shownMasks}
                  selected={shownMasks.find(({ id }) => id === openMaskId)}
                  newId={newMaskId}
                  brush={brush}
                  isAreaShown={isMaskAreaShown}
                  isFinding={isFindingObject}
                  isLoading={isObjectLoading}
                  onAdd={addMask}
                  onSelect={openMaskById}
                  onRemove={(id) => {
                    setDraftMask((current) => (current?.id === id ? null : current));
                    removeMask(id);
                  }}
                  onChange={changeMask}
                  onBrushChange={changeBrush}
                  onAreaShownChange={setIsMaskAreaShown}
                  onStepEnd={history.endStep}
                />
              )}
              {isRetouching && (
                <RetouchPanel
                  spots={spots}
                  selected={spots.find(({ id }) => id === selectedSpotId)}
                  size={spotSize}
                  areMarksShown={areSpotMarksShown}
                  onSizeChange={(size) => {
                    setSpotSize(size);
                    showBrushSize();
                  }}
                  onMarksShownChange={setAreSpotMarksShown}
                  onTryAnother={tryAnotherSource}
                  onRemove={removeSpot}
                />
              )}
              {/* Kept while other tools are open, so its pictures aren't drawn again each time. */}
              <div className={cn((cropDraft || hasOwnReset) && 'hidden')}>
                <PresetStrip
                  key={photo.id}
                  image={image}
                  adjustments={adjustments}
                  savedPresets={savedPresets}
                  onSelect={(next) => changeAdjustments(() => next)}
                  onStrengthChange={(next) => changeAdjustments(() => next, 'strength')}
                  onStepEnd={history.endStep}
                  onSave={(name) => void addPreset(name)}
                  onImport={(files) => void importPresets(files)}
                  onRemove={askToRemovePreset}
                />
              </div>
            </div>

            <div
              data-editor-strip
              inert={isAiWorking}
              className={cn(
                'shrink-0 max-lg:h-[9.5rem] lg:col-start-1 lg:row-start-3 lg:block lg:min-w-0',
                activeTool !== 'Photos' && 'hidden',
                isChatShown && 'max-lg:!hidden',
              )}
            >
              <PhotoStrip
                {...savedPhotosProps}
                openId={photo.id}
                onChoose={choosePhoto}
                onApplyLook={(targets) => void applyLook(targets)}
              />
            </div>

            {isChatShown && (
              <PhotoChatPanel
                key={photo.id}
                chat={chat}
                draft={chatDraft}
                undoneId={undoneAnswerId}
                hasKeyboard={keyboardRoom !== undefined}
                canSavePreset={chat.hasNewLook && !isEqual(adjustments, DEFAULT_ADJUSTMENTS)}
                onDraftChange={setChatDraft}
                onUndo={(id) => {
                  setUndoneAnswerId(id);
                  chat.undo();
                }}
                onShowOriginal={setIsShowingOriginal}
                onSavePreset={(name) => void addPreset(name)}
                onClose={closeChat}
              />
            )}

            <ToolRail
              tool={activeTool}
              changed={changedTools}
              isLocked={isAiWorking}
              onChange={(next) => {
                setIsChatOpen(false);
                chooseTool(next);
              }}
              className={cn(
                'shrink-0 border-t border-slate-200 dark:border-slate-800 lg:col-start-3 lg:row-span-3 lg:row-start-1 lg:flex lg:border-l lg:border-t-0',
                // Cropping on a phone needs the room, and has its own Done and Cancel.
                cropDraft && 'hidden',
                isChatShown && 'max-lg:hidden',
              )}
            />
          </div>
        ) : (
          hasLoadedSaved &&
          !isReturning &&
          (!isStart ? (
            <>
              <PhotoLibrary
                {...savedPhotosProps}
                allProjects={projects}
                view={view}
                onViewChange={changeView}
                onRenameFolder={(folder) => setFolderDraft({ folder, photosToMove: [] })}
                onDeleteFolder={askToRemoveFolder}
                scrollRef={libraryScrollRef}
                onChoose={choosePhoto}
              />
              {isDragging && (
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-2 rounded-lg border-2 border-sky-500 bg-sky-500/15"
                />
              )}
            </>
          ) : (
            <StartScreen isDragging={isDragging} isOpening={isOpening} onChoose={choosePhoto} />
          ))
        )}

        {isOpening && hasFlight && (
          <p role="status" className="sr-only">
            {t('Opening photo. RAW files can take a few seconds.')}
          </p>
        )}
        {/* On top of the photo, which is over the whole page while it waits */}
        {signPlace &&
          createPortal(
            <div
              aria-hidden
              data-opening-sign
              className="pointer-events-none fixed z-[46] flex -translate-x-1/2 -translate-y-[calc(100%+0.75rem)] items-center gap-2 rounded-md bg-black/70 px-3 py-2 text-xs text-white motion-safe:animate-in motion-safe:fade-in"
              style={{ left: signPlace.left + signPlace.width / 2, top: signPlace.top + signPlace.height }}
            >
              <LoaderCircle className="h-4 w-4 motion-safe:animate-spin" />
              {t('Opening photo')}
            </div>,
            document.body,
          )}
        <LogoLoader
          isShown={isOpening && !isPhotoReady && !progress && !hasFlight}
          label={t('Opening photo. RAW files can take a few seconds.')}
          className={cn(
            'pointer-events-none inset-0 z-10 justify-center bg-white/80 dark:bg-slate-950/80',
            isStart ? 'fixed top-16' : 'absolute',
          )}
        />
        <div
          className={cn(
            'pointer-events-none inset-x-0 z-10 flex flex-col items-center gap-2 px-4',
            isStart ? 'fixed top-[4.75rem]' : 'absolute',
            !isStart && (photo ? 'top-[4.25rem] lg:pr-[25.5rem]' : 'top-3'),
          )}
        >
          {progress && (
            <DropIn>
              <div className="pointer-events-auto flex items-center gap-3 rounded-md bg-black/80 px-3 py-2 text-sm text-white">
                <p role="status">
                  {t('{label}: {number} of {total}', {
                    label: t(progress.label),
                    number: progress.done + 1,
                    total: progress.total,
                  })}
                </p>
                <button
                  type="button"
                  className="font-medium underline underline-offset-2"
                  onClick={() => {
                    isCancelledRef.current = true;
                    sendStopRef.current?.abort();
                  }}
                >
                  {t('Stop')}
                </button>
              </div>
            </DropIn>
          )}
          {replacedLooks && (
            <DropIn>
              <div className="pointer-events-auto flex items-center gap-3 rounded-md bg-black/80 px-3 py-2 text-sm text-white">
                <p role="status">
                  {describeReplaced(replacedLooks, t)}
                </p>
                <button
                  type="button"
                  className="font-medium underline underline-offset-2"
                  onClick={() => void undoLook(replacedLooks.looks)}
                >
                  {t('Undo')}
                </button>
                <button type="button" onClick={() => setReplacedLooks(null)} aria-label={t('Dismiss')}>
                  <X className="h-4 w-4" />
                </button>
              </div>
            </DropIn>
          )}
          {isGrayPickable && (
            <DropIn>
              <div className="pointer-events-auto flex items-center gap-3 rounded-md bg-black/80 px-3 py-2 text-sm text-white">
                <p role="status">{t('Pick something that should be gray or white.')}</p>
                <button
                  type="button"
                  className="font-medium underline underline-offset-2"
                  onClick={() => changePickingGray(false)}
                >
                  {t('Cancel')}
                </button>
              </div>
            </DropIn>
          )}
          {notice && (
            <DropIn>
              <div className="pointer-events-auto flex items-center gap-3 rounded-md bg-black/80 px-3 py-2 text-sm text-white">
                <p role="status">{notice}</p>
                <button type="button" onClick={() => setNotice(null)} aria-label={t('Dismiss')}>
                  <X className="h-4 w-4" />
                </button>
              </div>
            </DropIn>
          )}
          {sentNotice && (
            <DropIn>
              <div className="pointer-events-auto flex items-center gap-3 rounded-md bg-black/80 px-3 py-2 text-sm text-white">
                <p role="status">{describeSent(sentNotice, t)}</p>
                <a
                  href={sentNotice.url}
                  target="_blank"
                  rel="noreferrer"
                  className="shrink-0 font-medium underline underline-offset-2"
                >
                  {t('Open')}
                </a>
                <button type="button" onClick={() => setSentNotice(null)} aria-label={t('Dismiss')}>
                  <X className="h-4 w-4" />
                </button>
              </div>
            </DropIn>
          )}
          {(photo || projects.length > 0) && isDragging && (
            <p className="rounded-md bg-sky-600 px-3 py-2 text-sm text-white">{t(photo ? 'Drop to open' : 'Drop to add')}</p>
          )}
          {stepNotice && !message && (
            <DropIn>
              <p role="status" className="rounded-md bg-slate-950/85 px-3 py-2 text-sm font-medium text-white shadow-lg">
                {stepNotice}
              </p>
            </DropIn>
          )}
          {message && (
            <DropIn>
              <div className="pointer-events-auto flex max-w-xl items-start gap-2 rounded-md bg-amber-100 px-3 py-2 text-sm text-amber-900 shadow-lg">
                <p role="status">
                  {t(message)}
                  {problem?.message === message && (
                    <>
                      {' '}
                      <ReportLink area="photo" kind={problem.kind} className="underline" />
                    </>
                  )}
                </p>
                <button type="button" onClick={() => setMessage(null)} aria-label={t('Dismiss')}>
                  <X className="h-4 w-4" />
                </button>
              </div>
            </DropIn>
          )}
        </div>
      </div>

      {confirmation && (
        <EditorDialog
          title={confirmation.title}
          description={confirmation.description}
          onClose={() => setConfirmation(null)}
        >
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" className="px-4" onClick={() => setConfirmation(null)}>
              {t('Cancel')}
            </Button>
            <Button
              className="bg-red-700 px-4 text-white hover:bg-red-800"
              onClick={() => {
                setConfirmation(null);
                confirmation.onConfirm();
              }}
            >
              {confirmation.action}
            </Button>
          </div>
        </EditorDialog>
      )}
      {sentPhotos && !confirmation && !leave && !folderDraft && !cropDraft && (
        <EditorDialog
          title={t(sentPhotos.photos.length === 1 ? 'Remove it from the editor?' : 'Remove {count} photos from the editor?', {
            count: sentPhotos.photos.length,
          })}
          description={t(
            sentPhotos.photos.length === 1
              ? "It's in {name} now. Albums delete themselves after 24 hours, so keep it here if you'll want this edit again."
              : "They're in {name} now. Albums delete themselves after 24 hours, so keep them here if you'll want these edits again.",
            { name: sentPhotos.sessionName },
          )}
          onClose={() => setSentPhotos(null)}
        >
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" className="px-4" onClick={() => setSentPhotos(null)}>
              {t('Keep')}
            </Button>
            <Button className="bg-red-700 px-4 text-white hover:bg-red-800" onClick={() => void removeSentPhotos(sentPhotos.photos)}>
              {t('Remove')}
            </Button>
          </div>
        </EditorDialog>
      )}
      {areVersionsShown && openedProject && !confirmation && !leave && (
        <VersionsDialog
          project={openedProject}
          isBusy={isChangingVersion}
          onAdd={() => void addVersion()}
          onOpen={(version) => void openVersion(version)}
          onRemove={(version) =>
            setConfirmation({
              title: t('Delete "{name}"?', { name: t('Version {number}', { number: version.number }) }),
              description: t('Its edits will be gone. The photo and its other versions stay.'),
              action: t('Delete'),
              onConfirm: () => void removeVersion(version),
            })
          }
          onClose={() => setAreVersionsShown(false)}
        />
      )}
      {leave && (
        <EditorDialog
          title={t('Leave before this is finished?')}
          description={
            cropDraft
              ? t("Your crop hasn't been applied yet. Everything else is saved.")
              : t('Your photos are still being prepared or sent. Leaving stops the ones that are left.')
          }
          onClose={() => setLeave(null)}
        >
          <div className="flex justify-end gap-2 pt-1">
            <Button
              variant="ghost"
              className="px-4"
              onClick={() => {
                setLeave(null);
                leave();
              }}
            >
              {t('Leave')}
            </Button>
            <Button className="px-4" onClick={() => setLeave(null)}>
              {t('Stay')}
            </Button>
          </div>
        </EditorDialog>
      )}
      {folderDraft && (
        <FolderNameDialog
          folder={folderDraft.folder}
          folders={folders}
          onSave={(name) => void nameFolder(folderDraft, name)}
          onClose={() => setFolderDraft(null)}
        />
      )}
      {sendTargets && (
        <SendToSession
          count={sendTargets.length}
          onSend={(choice) => void sendMany(sendTargets, choice)}
          onClose={() => setSendTargets(null)}
        />
      )}
    </div>
  );
};

/** Without this, a mistake in the code would leave the page loading forever. */
class SafePhotoEditor extends Component<object, { hasFailed: boolean }> {
  state = { hasFailed: false };

  static getDerivedStateFromError() {
    return { hasFailed: true };
  }

  render(): ReactNode {
    return this.state.hasFailed ? (
      <LoadFailed
        message="This page couldn't be loaded. Check your connection and try again."
        onRetry={() => window.location.reload()}
        area="photo"
      />
    ) : (
      <PhotoEditor />
    );
  }
}

export default SafePhotoEditor;
