import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent,
  type PointerEvent,
  type Ref,
} from 'react';
import { createPortal } from 'react-dom';
import { clamp, isEqual, sumBy, times } from 'lodash-es';
import { AudioLines, Captions, Eye, EyeOff, Film, Layers, Lock, LockOpen, Plus, Type, Volume2, VolumeX, WandSparkles, type LucideIcon } from 'lucide-react';
import { usePageText } from '@/i18n/usePageText';
import { arrive } from '@/lib/motion';
import { startsBar, type BeatMark } from '@/lib/videoEditor/beatCuts';
import { getCaptionLines, placeCaption } from '@/lib/videoEditor/captions';
import { moveKeys } from '@/lib/videoEditor/keyPoints';
import type { LastView } from '@/lib/videoEditor/lastView';
import { getRowIndex, liftBelow, type RowKind } from '@/lib/videoEditor/newRow';
import type { Player } from '@/lib/videoEditor/player';
import {
  addLayer,
  addMedia,
  addTitle,
  findSnap,
  getDropIndex,
  getEdges,
  getLength,
  getSnapPoints,
  getSpan,
  getTrack,
  getTrackClips,
  getVideoClips,
  getWholePlace,
  liftClip,
  lowerClip,
  moveMusicClip,
  moveTogether,
  moveVideoClips,
  NO_END,
  trimEnd,
  trimStart,
  updateClip,
  isEffectBlock,
  updateTrack,
  VIDEO_TRACK_ID,
  type NewClip,
} from '@/lib/videoEditor/timeline';
import { toSeconds, toTicks, type Clip, type Media, type Timeline as TimelineData, type TitleText, type Track } from '@/lib/videoEditor/types';
import { cn } from '@/lib/utils';
import CaptionBlock from './CaptionBlock';
import { PIECE_WIDTH } from './ClipPicture';
import { drawRuler, RULER_HEIGHT } from './drawRuler';
import { formatDuration } from './formatTime';
import { KeyMenu, type KeySpot } from './KeyPoints';
import TimelineClip from './TimelineClip';
import type { TitleSpot } from './useEditTools';
import type { ChangeTimeline } from './useTimelineHistory';

export interface TimelineHandle {
  zoom: (factor: number) => void;
  /** Shows the whole video, unless it's too long for that. */
  fit: () => void;
  getView: () => TimelineView;
}

/** What of the timeline shows, and where the red line is. */
export type TimelineView = Pick<LastView, 'time' | 'zoom' | 'scroll'>;

interface TimelineProps {
  ref: Ref<TimelineHandle>;
  /** How it looked the last time. Otherwise all of the video shows. */
  startView?: TimelineView | null;
  timeline: TimelineData;
  byId: Record<string, Media | undefined>;
  isLoading: boolean;
  drawingIds: ReadonlySet<string>;
  isFileMissing: (mediaId: string) => boolean;
  /** How many clips are still being added at the end. */
  comingClips: number;
  /** The files from the list that someone is dragging right now. */
  dragged: (Media & NewClip)[] | null;
  /** The video with those files in it, where they begin, and their new clips. */
  onDropMedia: (next: TimelineData, start: number, newIds: string[]) => void;
  /** The button for a title is being dragged. */
  isTitleDragged: boolean;
  onDropTitle: (spot: TitleSpot) => void;
  player: Player | null;
  subscribeTime: (onTime: (time: number) => void) => () => void;
  selectedIds: string[];
  /** The controls of each track are next to its clips, for phones. */
  isCompact: boolean;
  /** The playhead stays in the middle and the timeline moves under it, for fingers. */
  isCentered: boolean;
  /** Without them, only the icons of the tracks show, which leaves more room. */
  hasNames: boolean;
  isSnapping: boolean;
  /** Where the song's beats are, to show them. */
  beatMarks: BeatMark[];
  /** Edges and the red line stick to these. */
  stickyMarks: BeatMark[];
  /** Only as high as it has to be, for a phone that is held sideways. */
  isLow?: boolean;
  /** How high someone made it, in pixels. Without it, it's as high as its tracks. */
  height?: number | null;
  /** Shows only the most used controls. */
  isSimple: boolean;
  /** Writes a time the same way as the clock. */
  formatClock: (time: number) => string;
  onAddSong: () => void;
  onAddTitle: () => void;
  onSelect: (id: string | null) => void;
  /** Someone clicked with Shift, for everything up to there, or with Command or Control, for one more. */
  onSelectMore: (id: string, isRange: boolean) => void;
  /** Someone double clicked a clip. */
  onOpen: (id: string) => void;
  /** The selected sentence. */
  captionId: string | null;
  onSelectCaption: (id: string) => void;
  onOpenCaption: (id: string) => void;
  /** A right click, or a finger that stays in one place. The clip under it is already selected then. */
  onMenu: (x: number, y: number, isOnHead: boolean) => void;
  onChange: ChangeTimeline;
  onStepEnd: () => void;
  onCancel: () => void;
}

/** Between the edge of the screen and the name of a clip that goes past it. */
const LABEL_SPACE = 6;

interface Gesture {
  type: 'scrub' | 'pan' | 'move' | 'start' | 'end' | 'pinch' | 'key';
  clipId: string | null;
  /** A sentence of the captions instead of a clip. */
  captionId: string | null;
  /** Which of the clip's points it is, as a time from the clip's start. */
  keyAt: number | null;
  /** Every clip that moves with it, and itself. */
  movingIds: string[];
  /** Where the finger began, on the screen and along the timeline. */
  startX: number;
  startPlace: number;
  lastX: number;
  lastTime: number;
  speed: number;
  startScroll: number;
  startTime: number;
  hasMoved: boolean;
  origin: TimelineData;
  group: string;
  /** The clip's place among the others, or how far apart two fingers are. */
  gap: number;
  /** Only a mouse moves clips up and down, because a finger scrolls that way. */
  startY: number | null;
  /** Where a finger began on something over the video that was selected already. Only that moves up and down with it. */
  fingerY: number | null;
  canLift: boolean;
  lastY: number | null;
  /** A finger held still until the clip came up. It goes anywhere from there, and without moving the menu opens. */
  isLifted: boolean;
  /** How far down the rows were scrolled then. */
  startRows: number;
  /** The other track it goes to when someone lets go. */
  drop: DropPlace | null;
}

/** Where a file from the list would go. */
interface DropPlace {
  next: TimelineData;
  /** The first of them. */
  clip: Clip;
  ids: string[];
  /** For a new title. See TitleSpot. */
  trackId?: string | null;
  /** The new row is under the others of its kind, and not over them. */
  isBelow?: boolean;
}

const getDropEnd = ({ next, ids }: DropPlace): number => Math.max(0, ...next.clips.filter(({ id }) => ids.includes(id)).map(({ start, duration }) => start + duration));

/** The empty row that shows up over the others of its kind. */
const NEW_ROW = 'new-row';
/** How long a title is until someone writes it. */
const TITLE_LENGTH = toTicks(4);
const NO_TITLE: TitleText = { title: '', subtitle: '', design: 'clean', color: '#ffffff' };

const MIN_ZOOM = 2;
const MAX_ZOOM = 240;
const LEFT_SPACE = 16;
/** In pixels. */
const CLOSEST_BEATS = 24;
const TRACK_GAP = 5;
const OFFER_HEIGHT = 36;
const EDGE = 44;
const MOVE_START = 4;
/** A finger never moves in a straight line, so it has to go this far up or down to reach another row. In pixels. */
const FINGER_PULL = 18;
/** The part of the video's row where something lifted gets a new row over it. */
const UPPER_PART = 0.4;
/** This close to the top or bottom, a finger scrolls the rows. In pixels. */
const ROW_EDGE = 18;

const getPull = ({ startY, fingerY, canLift }: Gesture, y: number): number => {
  if (startY !== null) {
    return canLift ? Math.abs(y - startY) : 0;
  }
  const pull = fingerY === null ? 0 : Math.abs(y - fingerY);
  return pull < FINGER_PULL ? 0 : pull;
};

const getKeyAt = (target: Element | null): number | null => {
  const at = target?.closest<HTMLElement>('[data-key]')?.dataset.key;
  return at === undefined ? null : Number(at);
};

/** A right click this close to the red line is on it. */
const HEAD_REACH = 9;
/** How long a finger stays in one place to open the menu. */
const HOLD_MS = 450;
/** A finger that holds still never does completely. In pixels. */
const HOLD_SLACK = 8;
/** How far above a finger the time of a point is, so it isn't covered. In pixels. */
const ABOVE_FINGER = 36;
/** Half of what the time of a point needs, so it stays on the screen. */
const HALF_TIME = 40;
/** How long a clip looks, in seconds, before anyone knows how long it is. */
const COMING_LENGTH = 3;

const buzz = () => navigator.vibrate?.(8);

const TRACK_NAMES: Record<Track['kind'], string> = { video: 'Video', music: 'Audio', layer: 'On top', text: 'Text', effect: 'Effects' };
const TRACK_ICONS: Record<Track['kind'], LucideIcon> = { video: Film, music: AudioLines, layer: Layers, text: Type, effect: WandSparkles };

const Timeline = ({
  ref,
  startView = null,
  timeline,
  byId,
  isLoading,
  drawingIds,
  isFileMissing,
  comingClips,
  dragged,
  onDropMedia,
  isTitleDragged,
  onDropTitle,
  player,
  subscribeTime,
  selectedIds,
  isCompact,
  isCentered,
  hasNames,
  isSnapping,
  beatMarks,
  stickyMarks,
  isLow,
  height = null,
  isSimple,
  formatClock,
  onAddSong,
  onAddTitle,
  onSelect,
  onSelectMore,
  onOpen,
  captionId,
  onSelectCaption,
  onOpenCaption,
  onMenu,
  onChange,
  onStepEnd,
  onCancel,
}: TimelineProps) => {
  const { t } = usePageText();
  const [zoom, setZoom] = useState(startView?.zoom ?? (isCompact ? 40 : 46));
  const [visibleFrom, setVisibleFrom] = useState(0);
  const [width, setWidth] = useState(0);
  const [drag, setDrag] = useState<{ id: string; left: number; top?: number } | null>(null);
  const [liftedId, setLiftedId] = useState<string | null>(null);
  const [isStill, setIsStill] = useState(false);
  const [drop, setDrop] = useState<DropPlace | null>(null);
  const [newRow, setNewRow] = useState<{ kind: RowKind; isBelow: boolean } | null>(null);
  /** While something is on its way, so people see where a new track would go. */
  const [offeredRow, setOfferedRow] = useState<'layer' | 'text' | null>(null);
  /** While a song is on its way, its empty track is there to drop it on. */
  const [isSongComing, setIsSongComing] = useState(false);

  const areaRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const rulerRef = useRef<HTMLCanvasElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const guideRef = useRef<HTMLDivElement>(null);
  const edgeTimeRef = useRef<HTMLSpanElement>(null);
  /** What moves many times a second, kept out of React so it stays smooth. */
  // While a clip is dragged, `held` keeps the timeline still, also when the video gets shorter than the red line's time
  const viewRef = useRef({ time: startView?.time ?? player?.getTime() ?? 0, scroll: startView?.scroll ?? 0, nudge: 0, zoom, width: 0, guide: null as number | null, edge: null as number | null, edgeLength: null as number | null, held: null as number | null });
  const pointersRef = useRef(new Map<number, number>());
  const gestureRef = useRef<Gesture | null>(null);
  const glideRef = useRef(0);
  const holdRef = useRef<number | undefined>(undefined);
  const wasLiftedRef = useRef(false);
  const snappedRef = useRef<number | null>(null);
  const hasFitRef = useRef(startView !== null);

  const heights: Record<Track['kind'], number> = isLow ? { video: 38, music: 24, layer: 28, text: 24, effect: 24 } : isCompact ? { video: 58, music: 44, layer: 40, text: 32, effect: 32 } : { video: 66, music: 48, layer: 44, text: 34, effect: 34 };
  /** Empty rows say what could go there. */
  const offers =
    getTrackClips(timeline, VIDEO_TRACK_ID).length > 0
      ? {
          // A locked track stays, so it can be unlocked
          song: !isSongComing && (isSimple || timeline.tracks.some(({ kind }) => kind === 'music')) && !timeline.tracks.some(({ id, kind, isLocked }) => kind === 'music' && (isLocked || getTrackClips(timeline, id).length > 0)),
          title: isSimple && !timeline.clips.some(({ text }) => text),
        }
      : { song: false, title: false };
  const tracks = offers.song ? timeline.tracks.filter(({ id, kind }) => kind !== 'music' || getTrackClips(timeline, id).length > 0) : timeline.tracks;
  const captionLines = getCaptionLines(timeline);
  /** What the row of the captions takes, over all the others. */
  const captionSpace = captionLines.length > 0 ? heights.text + TRACK_GAP : 0;
  const emptyRow = newRow?.kind ?? offeredRow;
  const topIndex = emptyRow ? getRowIndex(tracks, emptyRow, newRow?.isBelow === true) : 0;
  const rows: Track[] = emptyRow ? [...tracks.slice(0, topIndex), { id: NEW_ROW, kind: emptyRow }, ...tracks.slice(topIndex)] : tracks;
  /** Whether the last touch slid the timeline, so its button isn't pressed too. */
  const hasSlidRef = useRef(false);
  const offerButton = (label: string, onClick: () => void) => (
    <button
      type="button"
      data-slides
      onClick={({ detail }) => {
        if (detail === 0 || !hasSlidRef.current) {
          onClick();
        }
      }}
      // In Pro as high as the track it stands for, so the video keeps its size when a song comes in
      style={{ height: isSimple ? OFFER_HEIGHT : heights.music, marginBottom: TRACK_GAP }}
      className="relative z-[17] mx-3 flex items-center after:absolute after:inset-x-0 after:-bottom-3 after:top-0 gap-2.5 rounded-md border border-dashed border-slate-400 bg-slate-100 px-3 text-left text-sm font-medium text-slate-700 transition-colors hover:border-slate-600 hover:text-slate-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:border-slate-700 dark:bg-[#0f120f] dark:text-slate-300 dark:hover:border-slate-500 dark:hover:text-white"
    >
      <Plus className="h-4 w-4 shrink-0" aria-hidden />
      {t(label)}
    </button>
  );
  const isUpright = isCompact && !isLow;
  const length = getLength(timeline);
  const isOverEmptyRow = drop !== null && !getTrack(timeline, drop.clip.trackId);
  const latestRef = useRef({ timeline, isCentered, isSnapping, beatMarks, stickyMarks, player, length, rows, formatClock });
  latestRef.current = { timeline, isCentered, isSnapping, beatMarks, stickyMarks, player, length, rows, formatClock };

  const getLeft = useCallback((): number => {
    const { time, held, scroll, width: areaWidth, zoom: scale } = viewRef.current;
    return latestRef.current.isCentered ? areaWidth / 2 - toSeconds(held ?? time) * scale : LEFT_SPACE - scroll;
  }, []);

  const place = useCallback(() => {
    const view = viewRef.current;
    const left = getLeft() + view.nudge;
    const toX = (time: number) => left + toSeconds(time) * view.zoom;
    if (contentRef.current) {
      contentRef.current.style.transform = `translate3d(${left}px, 0, 0)`;
      // A name stays in sight for as long as its clip does
      contentRef.current.querySelectorAll<HTMLElement>('[data-label-from]').forEach((label) => {
        const [from, to] = [toX(Number(label.dataset.labelFrom)), toX(Number(label.dataset.labelTo))];
        const isCut = from < 0 && to > 0;
        if (isCut || label.style.left) {
          label.style.left = isCut ? `${LABEL_SPACE - from}px` : '';
        }
      });
    }
    if (headRef.current) {
      headRef.current.style.transform = `translate3d(${latestRef.current.isCentered ? view.width / 2 : toX(view.time)}px, 0, 0)`;
    }
    if (guideRef.current) {
      const shown = view.guide ?? view.edge;
      guideRef.current.hidden = shown === null;
      guideRef.current.toggleAttribute('data-stuck', view.guide !== null);
      guideRef.current.style.transform = `translate3d(${toX(shown ?? 0)}px, 0, 0)`;
      if (edgeTimeRef.current) {
        edgeTimeRef.current.hidden = shown === null;
        edgeTimeRef.current.textContent = view.edgeLength === null ? latestRef.current.formatClock(shown ?? 0) : formatDuration(view.edgeLength);
        // The ruler can be scrolled out of sight, and its time comes along
        const down = areaRef.current?.closest('section')?.scrollTop ?? 0;
        edgeTimeRef.current.style.transform = `translate3d(${clamp(toX(shown ?? 0), HALF_TIME, Math.max(HALF_TIME, view.width - HALF_TIME))}px, ${down}px, 0) translateX(-50%)`;
      }
    }
    if (rulerRef.current) {
      drawRuler(rulerRef.current, view.width, left, view.zoom, latestRef.current.beatMarks);
    }
    setVisibleFrom(Math.floor(-left / PIECE_WIDTH) * PIECE_WIDTH);
  }, [getLeft]);

  const setScroll = useCallback(
    (scroll: number) => {
      const view = viewRef.current;
      const longest = toSeconds(latestRef.current.length) * view.zoom - view.width * 0.4;
      view.scroll = clamp(scroll, 0, Math.max(0, longest));
      place();
    },
    [place],
  );

  const zoomTo = useCallback(
    (next: number, x?: number) => {
      const view = viewRef.current;
      const anchor = x ?? toSeconds(view.time) * view.zoom + getLeft();
      const seconds = (anchor - getLeft()) / view.zoom;
      view.zoom = clamp(next, MIN_ZOOM, MAX_ZOOM);
      if (!latestRef.current.isCentered) {
        setScroll(LEFT_SPACE + seconds * view.zoom - anchor);
      }
      setZoom(view.zoom);
      place();
    },
    [getLeft, place, setScroll],
  );

  const fit = useCallback(() => {
    const view = viewRef.current;
    const seconds = toSeconds(latestRef.current.length);
    if (seconds > 0 && view.width > 0) {
      view.scroll = 0;
      zoomTo(clamp((view.width * 0.85) / seconds, 14, 60));
    }
  }, [zoomTo]);

  useImperativeHandle(ref, () => ({ zoom: (factor) => zoomTo(viewRef.current.zoom * factor), fit, getView: () => ({ time: viewRef.current.time, zoom: viewRef.current.zoom, scroll: viewRef.current.scroll }) }), [fit, zoomTo]);

  useEffect(
    () =>
      subscribeTime((time) => {
        const view = viewRef.current;
        const hasAdvanced = time > view.time;
        const hasGoneBack = time < view.time;
        view.time = time;
        if (!latestRef.current.isCentered && !gestureRef.current && (hasAdvanced || hasGoneBack)) {
          const head = getLeft() + toSeconds(time) * view.zoom;
          if (hasAdvanced && head > view.width * 0.9) {
            view.scroll += head - view.width * 0.25;
          } else if (hasGoneBack && head < 0) {
            view.scroll = Math.max(0, view.scroll + head - view.width * 0.75);
          }
        }
        place();
      }),
    [getLeft, place, subscribeTime],
  );

  useLayoutEffect(() => {
    const area = areaRef.current;
    if (!area) {
      return;
    }
    const measure = () => {
      viewRef.current.width = area.clientWidth;
      setWidth(area.clientWidth);
      place();
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    return () => observer.disconnect();
  }, [place]);

  useLayoutEffect(() => {
    if (!hasFitRef.current && length > 0 && width > 0) {
      hasFitRef.current = true;
      fit();
    }
  }, [fit, length, width]);

  // Clips glide when the video changes, but follow the fingers right away while zooming
  const lastZoomRef = useRef(zoom);
  const isZooming = lastZoomRef.current !== zoom;
  useLayoutEffect(() => {
    lastZoomRef.current = zoom;
  }, [zoom]);

  // New clips pop in, and the two halves of a split jump apart for a moment
  const lastClipsRef = useRef(timeline.clips);
  useLayoutEffect(() => {
    const before = lastClipsRef.current;
    lastClipsRef.current = timeline.clips;
    if (before === timeline.clips) {
      return;
    }
    const known = new Set(before.map(({ id }) => id));
    const find = (id: string) => contentRef.current?.querySelector(`[data-clip="${CSS.escape(id)}"]`)?.firstElementChild;
    timeline.clips.forEach((clip) => {
      if (known.has(clip.id)) {
        return;
      }
      const old = before.find(({ trackId, start, duration }) => trackId === clip.trackId && clip.start > start && clip.start + clip.duration === start + duration);
      const firstHalf = old && timeline.clips.find(({ id, start, duration }) => id === old.id && start + duration === clip.start);
      if (firstHalf) {
        arrive(find(firstHalf.id), { transform: 'translateX(-7px)' });
        arrive(find(clip.id), { transform: 'translateX(7px)' });
      } else {
        arrive(find(clip.id), { opacity: 0, transform: 'scale(0.7)' });
      }
    });
  }, [timeline.clips]);

  // The red line would be out of sight when it stops being fixed
  const wasCenteredRef = useRef(isCentered);
  useLayoutEffect(() => {
    if (wasCenteredRef.current && !isCentered) {
      const { time, width: areaWidth, zoom: scale } = viewRef.current;
      setScroll(LEFT_SPACE + toSeconds(time) * scale - areaWidth / 2);
    }
    wasCenteredRef.current = isCentered;
  }, [isCentered, setScroll]);

  useLayoutEffect(place, [beatMarks, isCentered, place, timeline, visibleFrom, zoom]);

  // The page must not scroll or zoom instead, which only a listener of its own can stop
  useEffect(() => {
    const area = areaRef.current;
    const whole = area?.closest('section');
    if (!area || !whole) {
      return;
    }
    const handleWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        zoomTo(viewRef.current.zoom * Math.exp(-event.deltaY * 0.01), Math.max(0, event.clientX - area.getBoundingClientRect().left));
        return;
      }
      const amount = Math.abs(event.deltaX) > Math.abs(event.deltaY) || event.shiftKey ? event.deltaX || event.deltaY : 0;
      if (amount === 0) {
        return;
      }
      if (event.cancelable) {
        event.preventDefault();
      }
      const { player: current, isCentered } = latestRef.current;
      if (isCentered) {
        current?.seek(viewRef.current.time + toTicks(amount / viewRef.current.zoom));
      } else {
        setScroll(viewRef.current.scroll + amount);
      }
    };
    whole.addEventListener('wheel', handleWheel, { passive: false });
    return () => whole.removeEventListener('wheel', handleWheel);
  }, [setScroll, zoomTo]);

  // A lifted clip goes up and down too, where a finger usually scrolls
  useEffect(() => {
    const area = areaRef.current;
    const keep = (event: TouchEvent) => {
      if (gestureRef.current?.isLifted && event.cancelable) {
        event.preventDefault();
      }
    };
    // The menu opens right under the finger, and the click that follows would press the first thing in it
    const skipClick = (event: TouchEvent) => {
      if (wasLiftedRef.current && event.cancelable) {
        event.preventDefault();
      }
      wasLiftedRef.current = false;
    };
    area?.addEventListener('touchmove', keep, { passive: false });
    area?.addEventListener('touchend', skipClick, { passive: false });
    return () => {
      area?.removeEventListener('touchmove', keep);
      area?.removeEventListener('touchend', skipClick);
    };
  }, []);

  useEffect(
    () => () => {
      cancelAnimationFrame(glideRef.current);
      window.clearTimeout(holdRef.current);
    },
    [],
  );

  /** Beats that are too close together on the screen would hold on to every move, so only the starts of bars count then. */
  const getSticky = (): number[] => {
    const { stickyMarks: marks } = latestRef.current;
    const gap = marks.length > 1 ? toSeconds(marks[1].time - marks[0].time) * viewRef.current.zoom : 0;
    return gap >= CLOSEST_BEATS ? marks.map(({ time }) => time) : gap * 4 >= CLOSEST_BEATS ? marks.filter(startsBar).map(({ time }) => time) : [];
  };

  /** Sticks to edges nearby, and says so with a line and a tiny buzz. */
  const snap = (time: number, movingIds: string[], origin: TimelineData): number | null => {
    if (!latestRef.current.isSnapping) {
      return null;
    }
    const reach = toTicks(9 / viewRef.current.zoom);
    const points = getSnapPoints(origin, movingIds, viewRef.current.time);
    return findSnap(time, points.concat(getSticky()), reach);
  };

  /** The red line sticks too, so splits and new titles land right on a cut or on the beat. */
  const stickHead = (time: number): number => {
    if (!latestRef.current.isSnapping) {
      return time;
    }
    const found = findSnap(time, getEdges(latestRef.current.timeline).concat(getSticky()), toTicks(7 / viewRef.current.zoom));
    if (found !== null && found !== snappedRef.current) {
      buzz();
    }
    snappedRef.current = found;
    return found ?? time;
  };

  const showGuide = (time: number | null) => {
    if (time !== null && time !== snappedRef.current) {
      buzz();
    }
    snappedRef.current = time;
    viewRef.current.guide = time;
  };

  /** Which row the pointer is on, as a place for something over the video. The main video is a place too, and a null track is a new one. */
  const findRow = (kind: RowKind | 'effect', y: number, isLifted = false): { trackId: string | null; isBelow?: boolean } | 'video' | null => {
    const top = (contentRef.current?.getBoundingClientRect().top ?? 0) + captionSpace;
    let bottom = top;
    const row = latestRef.current.rows.find((item) => {
      bottom += heights[item.kind] + TRACK_GAP;
      return y < bottom;
    });
    if (isLifted && kind !== 'effect') {
      const { rows: all } = latestRef.current;
      const [at, last] = [row ? all.indexOf(row) : all.length, all.findLastIndex((item) => item.kind === kind && item.id !== NEW_ROW)];
      // Right under the others of its kind. For what lies over the video, that's the upper part of the video's own row
      const isInUpperPart = row !== undefined && y < bottom - TRACK_GAP - heights[row.kind] * (1 - UPPER_PART);
      if (last >= 0 && at > last && (kind !== 'layer' || row?.id === NEW_ROW || row?.kind === 'effect' || (row?.kind === 'video' && isInUpperPart))) {
        return { trackId: null, isBelow: true };
      }
      if (kind === 'music') {
        return row?.kind === 'music' && !row.isLocked ? { trackId: row.id } : null;
      }
    }
    if (kind !== 'effect' && kind !== 'music' && (y < top || row?.id === NEW_ROW || (kind === 'layer' && row?.kind === 'text'))) {
      return { trackId: null };
    }
    if (row?.kind === kind) {
      return row.isLocked ? null : { trackId: row.id };
    }
    return kind === 'layer' ? 'video' : null;
  };

  const showDrop = (next: DropPlace | null) => {
    setDrop((current) => (current && next && current.clip.start === next.clip.start && current.clip.trackId === next.clip.trackId && current.isBelow === next.isBelow ? current : next));
    const kind = next?.next.tracks.find(({ id }) => id === next.clip.trackId)?.kind;
    if (next && !getTrack(timeline, next.clip.trackId) && (kind === 'layer' || kind === 'text' || kind === 'music')) {
      setNewRow((current) => (current?.kind === kind && current.isBelow === Boolean(next.isBelow) ? current : { kind, isBelow: Boolean(next.isBelow) }));
    }
  };

  /** Where a clip of the timeline would go on another row. */
  const findMove = ({ origin, movingIds, startPlace, startY, lastY, fingerY, isLifted }: Gesture, clip: Clip, x: number): { place: DropPlace; guide: number | null } | null => {
    const own = getTrack(origin, clip.trackId);
    if (lastY === null || movingIds.length > 1 || !own || (own.kind === 'music' && !isLifted) || (isLifted && Math.abs(lastY - (startY ?? lastY)) < FINGER_PULL)) {
      return null;
    }
    const row = findRow(own.kind === 'video' ? 'layer' : own.kind, lastY, isLifted);
    const start = Math.max(0, clip.start + toTicks((x - getLeft() - startPlace) / viewRef.current.zoom));
    const show = (next: TimelineData, guide: number | null, isBelow?: boolean) => {
      const moved = next.clips.find(({ id }) => id === clip.id);
      return moved ? { place: { next, clip: moved, ids: [clip.id], isBelow }, guide } : null;
    };
    // A finger can't take anything out of the main video, so it doesn't put anything in by accident either
    if (row === null || (row === 'video' && fingerY !== null)) {
      return null;
    }
    if (row === 'video') {
      const isStaying = own.kind === 'video' || getTrack(origin, VIDEO_TRACK_ID)?.isLocked;
      return isStaying ? null : show(lowerClip(origin, clip.id, getDropIndex(origin, movingIds, start + clip.duration / 2)), null);
    }
    const isAlone = getTrackClips(origin, own.id).length === 1;
    // A new row for the only clip of the top one would look the same, and the main video can't be empty
    const alike = origin.tracks.filter(({ kind }) => kind === own.kind);
    const isPointless = own.kind === 'video' ? isAlone : row.trackId === null && isAlone && (row.isBelow ? alike.at(-1) : alike[0])?.id === own.id;
    if (row.trackId === own.id || isPointless) {
      return null;
    }
    const guide = snap(start, movingIds, origin);
    const whole = getWholePlace(byId[clip.mediaId] ?? { width: 0, height: 0 }, origin.shape);
    return show(row.isBelow ? liftBelow(origin, clip.id, guide ?? start, whole) : liftClip(origin, clip.id, guide ?? start, row.trackId, whole), guide, row.isBelow);
  };

  /** A sentence stays on its row, and never goes over the ones beside it. */
  const dragCaption = ({ type, captionId: id, origin, startPlace, group }: Gesture, x: number) => {
    const line = getCaptionLines(origin).find((item) => item.id === id);
    if (!line) {
      return;
    }
    const view = viewRef.current;
    const moved = toTicks((x - getLeft() - startPlace) / view.zoom);
    const [byStart, byEnd] = [type === 'end' ? null : snap(line.start + moved, [], origin), type === 'start' ? null : snap(line.end + moved, [], origin)];
    const time = type === 'move' ? (byStart ?? (byEnd === null ? line.start + moved : byEnd - (line.end - line.start))) : type === 'start' ? (byStart ?? line.start + moved) : (byEnd ?? line.end + moved);
    const next = placeCaption(origin, line, time, type === 'move' ? 'whole' : type === 'end' ? 'end' : 'start');
    const placed = getCaptionLines(next).find((item) => item.id === id) ?? line;
    view.edge = type === 'end' ? placed.end : placed.start;
    showGuide([byStart, byEnd].find((edge) => edge !== null && (edge === placed.start || edge === placed.end)) ?? null);
    onChange(() => next, group);
    place();
  };

  const dragClip = (gesture: Gesture, x: number) => {
    if (gesture.captionId) {
      dragCaption(gesture, x);
      return;
    }
    const { clipId, movingIds, origin, group, isLifted } = gesture;
    const clip = origin.clips.find(({ id }) => id === clipId);
    if (!clip) {
      return;
    }
    const view = viewRef.current;
    const moved = toTicks((x - getLeft() - gesture.startPlace) / view.zoom);
    const isVideo = clip.trackId === VIDEO_TRACK_ID;
    // What was lifted stays under the finger, also when the rows move
    const rowsDown = (areaRef.current?.closest('section')?.scrollTop ?? 0) - gesture.startRows;
    const top = isLifted ? (gesture.lastY ?? 0) - (gesture.startY ?? 0) + rowsDown : undefined;
    const isEndless = clip.text !== undefined || isEffectBlock(clip) || byId[clip.mediaId]?.kind === 'picture';

    const other = gesture.type === 'move' ? findMove(gesture, clip, x) : null;
    if (gesture.drop || other) {
      gesture.drop = other?.place ?? null;
      showDrop(gesture.drop);
    }
    if (other) {
      // Nothing changes until someone lets go
      gesture.gap = -2;
      onChange(() => origin, group);
      setDrag(isVideo || isLifted ? { id: clip.id, left: toSeconds(clip.start + moved) * view.zoom, top } : null);
      showGuide(other.guide);
      view.edge = other.place.clip.start;
      place();
      return;
    }
    if (gesture.type === 'move' && isVideo) {
      const left = clip.start + moved;
      // Going straight up, a long clip would already change places with a short one next to it
      const isStraight = isLifted && Math.abs(x - gesture.startX) < FINGER_PULL;
      const index = isStraight ? getDropIndex(origin, movingIds, clip.start) : getDropIndex(origin, movingIds, left + clip.duration / 2);
      setDrag((current) => {
        const next = { id: clip.id, left: toSeconds(left) * view.zoom, top };
        return current?.left === next.left && current.top === top ? current : next;
      });
      if (index !== gesture.gap) {
        gesture.gap = index;
        buzz();
        const next = moveVideoClips(origin, movingIds, index);
        const start = next.clips.find(({ id }) => id === clip.id)?.start ?? clip.start;
        view.edge = start;
        // What is over the video and selected too goes along
        const all = movingIds.length > 1 ? moveTogether(next, movingIds, start - clip.start) : next;
        onChange(() => all, group);
      }
      place();
      return;
    }
    if (gesture.type === 'move') {
      const wanted = clip.start + moved;
      const byStart = snap(wanted, movingIds, origin);
      const byEnd = byStart === null ? snap(wanted + clip.duration, movingIds, origin) : null;
      const start = byStart ?? (byEnd === null ? wanted : byEnd - clip.duration);
      const next = movingIds.length > 1 ? moveTogether(origin, movingIds, start - clip.start) : moveMusicClip(origin, clip.id, start);
      const placed = next.clips.find(({ id }) => id === clip.id)?.start ?? start;
      const isStuck = placed === start;
      view.edge = placed;
      if (isLifted) {
        setDrag({ id: clip.id, left: toSeconds(placed) * view.zoom, top });
      }
      showGuide(isStuck ? (byStart ?? byEnd) : null);
      onChange(() => next, group);
      place();
      return;
    }

    const edge = gesture.type === 'end' ? clip.start + clip.duration + moved : clip.start + moved;
    const stuck = gesture.type === 'start' && isVideo ? null : snap(edge, [clip.id], origin);
    const next =
      gesture.type === 'end'
        ? trimEnd(origin, clip.id, stuck ?? edge, isEndless ? NO_END : (byId[clip.mediaId]?.duration ?? clip.offset + getSpan(clip)))
        : trimStart(origin, clip.id, stuck ?? edge, isEndless ? NO_END : (byId[clip.mediaId]?.duration ?? clip.offset + getSpan(clip)));
    const trimmed = next.clips.find(({ id }) => id === clip.id);
    if (!trimmed) {
      return;
    }
    if (gesture.type === 'start' && isVideo) {
      // The clip keeps its place, so everything moves over to keep the edge under the finger
      view.nudge = toSeconds(clip.duration - trimmed.duration) * view.zoom;
      // Its time never changes, but its length does
      view.edgeLength = trimmed.duration;
    }
    const shownEdge = gesture.type === 'end' ? trimmed.start + trimmed.duration : trimmed.start;
    showGuide(stuck !== null && stuck === shownEdge ? stuck : null);
    view.edge = shownEdge;
    onChange(() => next, group);
    if (isVideo) {
      latestRef.current.player?.peek(trimmed, gesture.type === 'end' ? shownEdge - 1 : shownEdge);
    }
    place();
  };

  /** Brings rows that are out of sight to a finger that waits at the top or bottom. */
  const followRows = ({ fingerY, isLifted, lastY }: Gesture): boolean => {
    const section = areaRef.current?.closest('section');
    if (!section || (fingerY === null && !isLifted) || lastY === null) {
      return false;
    }
    const { top, bottom } = section.getBoundingClientRect();
    const before = section.scrollTop;
    section.scrollTop += lastY < top + ROW_EDGE ? -2 : lastY > bottom - ROW_EDGE ? 2 : 0;
    return section.scrollTop !== before;
  };

  /** Keeps going while the finger waits near an edge of the screen. */
  const followEdge = () => {
    const gesture = gestureRef.current;
    if (!gesture || !['move', 'start', 'end'].includes(gesture.type)) {
      return;
    }
    const view = viewRef.current;
    const x = gesture.lastX;
    const push = x < EDGE ? (x - EDGE) / EDGE : x > view.width - EDGE ? (x - view.width + EDGE) / EDGE : 0;
    if (push !== 0 && gesture.hasMoved && gesture.type !== 'start') {
      const amount = clamp(push, -1, 1) * 9;
      if (latestRef.current.isCentered) {
        view.held = clamp((view.held ?? view.time) + toTicks(amount / view.zoom), 0, latestRef.current.length);
        player?.seek(view.held);
      } else {
        setScroll(view.scroll + amount);
      }
      dragClip(gesture, x);
    }
    if (followRows(gesture)) {
      dragClip(gesture, x);
    }
    glideRef.current = requestAnimationFrame(followEdge);
  };

  const getX = (event: PointerEvent): number => event.clientX - (areaRef.current?.getBoundingClientRect().left ?? 0);

  const [keySpot, setKeySpot] = useState<KeySpot | null>(null);
  /** The time of the point that is being dragged, and where that shows on the screen. */
  const [keyTime, setKeyTime] = useState<{ time: number; x: number; y: number } | null>(null);
  const spotClip = timeline.clips.find(({ id }) => id === keySpot?.clipId);

  const openMenu = (clipId: string | null, x: number, y: number, isOnHead = false) => {
    const time = viewRef.current.time;
    const [first] = selectedIds.length === 1 ? timeline.clips.filter(({ id }) => id === selectedIds[0]) : [];
    // On the red line, the menu is for the clip that a cut would be in
    const staysSelected = clipId ? selectedIds.includes(clipId) : isOnHead && first && time >= first.start && time < first.start + first.duration;
    if (!staysSelected) {
      onSelect(clipId);
    }
    onMenu(x, y, isOnHead);
  };

  const openCaptionMenu = (id: string, x: number, y: number) => {
    onSelectCaption(id);
    onMenu(x, y, false);
  };

  /** Moves everything a clip remembers at one moment. It sticks to the red line. */
  const dragKey = ({ origin, clipId, keyAt, group }: Gesture, x: number, { clientY, pointerType }: PointerEvent) => {
    const clip = origin.clips.find(({ id }) => id === clipId);
    if (!clip || keyAt === null) {
      return;
    }
    const { time, zoom: perSecond } = viewRef.current;
    const [at, head] = [toTicks((x - getLeft()) / perSecond) - clip.start, time - clip.start];
    const isNearHead = Math.abs(toSeconds(at - head)) * perSecond <= HEAD_REACH;
    const placed = clamp(isNearHead ? head : at, 0, clip.duration);
    onChange(() => updateClip(origin, clip.id, moveKeys(clip, keyAt, placed)), group);

    const area = areaRef.current?.getBoundingClientRect().left ?? 0;
    const top = areaRef.current?.querySelector(`[data-clip="${CSS.escape(clip.id)}"]`)?.getBoundingClientRect().top ?? clientY;
    setKeyTime({
      time: clip.start + placed,
      x: clamp(area + getLeft() + toSeconds(clip.start + placed) * perSecond, HALF_TIME, window.innerWidth - HALF_TIME),
      y: Math.min(top, clientY - (pointerType === 'mouse' ? 0 : ABOVE_FINGER)),
    });
  };

  const handleContextMenu = (event: MouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    // A finger that stays in one place opened the menu already
    if (pointersRef.current.size > 0 || ('pointerType' in event.nativeEvent && event.nativeEvent.pointerType === 'touch')) {
      return;
    }
    const target = event.target instanceof Element ? event.target : null;
    const keyAt = getKeyAt(target);
    const keyClip = keyAt !== null && target?.closest<HTMLElement>('[data-clip]')?.dataset.clip;
    if (keyClip) {
      player?.pause();
      setKeySpot({ clipId: keyClip, at: keyAt, x: event.clientX, y: event.clientY });
      return;
    }
    const caption = target?.closest<HTMLElement>('[data-caption]')?.dataset.caption;
    if (caption) {
      player?.pause();
      openCaptionMenu(caption, event.clientX, event.clientY);
      return;
    }
    if (!target?.closest('button')) {
      player?.pause();
      const { time, zoom: perSecond, width: viewWidth } = viewRef.current;
      const head = isCentered ? viewWidth / 2 : getLeft() + toSeconds(time) * perSecond;
      const isOnHead = Math.abs(event.clientX - (areaRef.current?.getBoundingClientRect().left ?? 0) - head) <= HEAD_REACH;
      openMenu(target?.closest<HTMLElement>('[data-clip]')?.dataset.clip ?? null, event.clientX, event.clientY, isOnHead);
    }
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const target = event.target instanceof Element ? event.target : null;
    window.clearTimeout(holdRef.current);
    // On a Mac, Control and a click is a right click
    if (event.button !== 0 || (event.ctrlKey && navigator.platform.startsWith('Mac')) || !player || target?.closest('button:not([data-slides])')) {
      return;
    }
    const isOnButton = Boolean(target?.closest('[data-slides]'));
    hasSlidRef.current = false;
    cancelAnimationFrame(glideRef.current);
    const x = getX(event);
    pointersRef.current.set(event.pointerId, x);
    // The button would never be pressed otherwise
    if (!isOnButton) {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    if (pointersRef.current.size === 2) {
      const [first, second] = [...pointersRef.current.values()];
      const current = gestureRef.current;
      if (current) {
        finishDrag(current);
        gestureRef.current = { ...current, type: 'pinch', gap: Math.max(1, Math.abs(first - second)) };
      }
      return;
    }

    if (!isOnButton) {
      player.pause();
    }
    const clipId = target?.closest<HTMLElement>('[data-clip]')?.dataset.clip ?? null;
    const caption = target?.closest<HTMLElement>('[data-caption]')?.dataset.caption ?? null;
    const handle = target?.closest<HTMLElement>('[data-handle]')?.dataset.handle;
    const clip = timeline.clips.find(({ id }) => id === clipId);
    const keyAt = getKeyAt(target);
    const isLocked = clip !== undefined && getTrack(timeline, clip.trackId)?.isLocked === true;
    const getType = (): Gesture['type'] => {
      if (isOnButton) {
        return 'pan';
      }
      if (caption) {
        return handle === 'start' || handle === 'end' ? handle : !isCentered || caption === captionId ? 'move' : 'pan';
      }
      if (clip && !isLocked && keyAt !== null) {
        return 'key';
      }
      if (clip && !isLocked && (handle === 'start' || handle === 'end')) {
        return handle;
      }
      // On phones the first touch picks a clip, so sliding the timeline never moves one by accident
      if (clip && !isLocked && (!isCentered || (clipId !== null && selectedIds.includes(clipId)))) {
        return 'move';
      }
      return isCentered || clip ? 'pan' : 'scrub';
    };
    const isOverVideo = ['text', 'layer'].includes(getTrack(timeline, clip?.trackId ?? '')?.kind ?? '');
    const view = viewRef.current;
    const isWithOthers = clipId !== null && selectedIds.length > 1 && selectedIds.includes(clipId);
    const gesture: Gesture = {
      type: getType(),
      clipId,
      captionId: caption,
      keyAt,
      movingIds: isWithOthers ? selectedIds : clipId ? [clipId] : [],
      startX: x,
      startPlace: x - getLeft(),
      lastX: x,
      lastTime: event.timeStamp,
      speed: 0,
      startScroll: view.scroll,
      startTime: view.time,
      hasMoved: false,
      origin: timeline,
      group: `drag-${event.timeStamp}`,
      gap: isWithOthers ? -1 : getVideoClips(timeline).findIndex(({ id }) => id === clipId),
      startY: event.pointerType === 'mouse' && !isOnButton ? event.clientY : null,
      fingerY: event.pointerType !== 'mouse' && getType() === 'move' && isOverVideo && isEqual(selectedIds, [clipId]) ? event.clientY : null,
      canLift: clip !== undefined && !isLocked && !handle && getTrack(timeline, clip.trackId)?.kind !== 'music',
      lastY: null,
      isLifted: false,
      startRows: 0,
      drop: null,
    };
    gestureRef.current = gesture;
    if (event.pointerType !== 'mouse' && !isOnButton) {
      const { clientX, clientY } = event;
      holdRef.current = window.setTimeout(() => {
        if (gestureRef.current !== gesture || gesture.hasMoved) {
          return;
        }
        if ((caption || (clipId && !isLocked)) && (gesture.type === 'move' || gesture.type === 'pan')) {
          navigator.vibrate?.(12);
          cancelAnimationFrame(glideRef.current);
          Object.assign(gesture, { type: 'move', isLifted: true, canLift: true, startY: clientY, fingerY: null, startRows: areaRef.current?.closest('section')?.scrollTop ?? 0 });
          view.held = view.time;
          glideRef.current = requestAnimationFrame(followEdge);
          setLiftedId(caption ?? clipId);
          return;
        }
        gestureRef.current = null;
        finishDrag(gesture);
        navigator.vibrate?.(12);
        if (caption) {
          openCaptionMenu(caption, clientX, clientY);
          return;
        }
        if (gesture.type === 'key' && clipId && keyAt !== null) {
          setKeySpot({ clipId, at: keyAt, x: clientX, y: clientY });
          return;
        }
        openMenu(clipId, clientX, clientY);
      }, HOLD_MS);
    }
    if (gesture.type === 'scrub') {
      player.seek(toTicks(gesture.startPlace / view.zoom));
    } else if (gesture.type !== 'pan' && gesture.type !== 'key') {
      view.held = view.time;
      glideRef.current = requestAnimationFrame(followEdge);
    }
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current;
    if (!pointersRef.current.has(event.pointerId) || !gesture) {
      return;
    }
    const x = getX(event);
    pointersRef.current.set(event.pointerId, x);
    const view = viewRef.current;
    if (gesture.type === 'pinch') {
      const [first, second] = [...pointersRef.current.values()];
      if (second !== undefined) {
        const gap = Math.max(1, Math.abs(first - second));
        zoomTo((view.zoom * gap) / gesture.gap, (first + second) / 2);
        gesture.gap = gap;
      }
      return;
    }
    if (!gesture.hasMoved) {
      const across = Math.abs(x - gesture.startX);
      const down = getPull(gesture, event.clientY);
      if (gesture.fingerY !== null && Math.abs(event.clientY - gesture.fingerY) >= HOLD_SLACK) {
        // A slow finger is on its way to another row, and the menu would stop it
        window.clearTimeout(holdRef.current);
      }
      if (Math.max(across, down) < MOVE_START) {
        return;
      }
      gesture.hasMoved = true;
      if (event.target instanceof Element && event.target.closest('[data-slides]')) {
        hasSlidRef.current = true;
        player?.pause();
        event.currentTarget.setPointerCapture(event.pointerId);
      }
      if (gesture.type === 'pan' && down > across) {
        // Sideways the timeline slides, but a clip that is pulled up or down comes along
        gesture.type = 'move';
        view.held = view.time;
        glideRef.current = requestAnimationFrame(followEdge);
      }
      if (gesture.captionId && gesture.type !== 'pan') {
        if (!gesture.isLifted) {
          onSelectCaption(gesture.captionId);
        }
        setIsStill(true);
      }
      if (gesture.clipId && gesture.type !== 'pan') {
        // Selecting it brings other tools, and those can move everything under the finger
        if (gesture.movingIds.length === 1 && !gesture.isLifted) {
          onSelect(gesture.clipId);
        }
        setIsStill(gesture.type !== 'move');
      }
    }
    gesture.speed = 0.7 * gesture.speed + (0.3 * (x - gesture.lastX)) / Math.max(1, event.timeStamp - gesture.lastTime);
    gesture.lastX = x;
    if (gesture.startY !== null || gesture.lastY !== null || getPull(gesture, event.clientY) > 0) {
      gesture.lastY = event.clientY;
    }
    gesture.lastTime = event.timeStamp;

    if (gesture.type === 'scrub') {
      player?.seek(stickHead(toTicks((x - getLeft()) / view.zoom)));
    } else if (gesture.type === 'pan' && isCentered) {
      player?.seek(gesture.startTime - toTicks((x - gesture.startX) / view.zoom));
    } else if (gesture.type === 'pan') {
      setScroll(gesture.startScroll - (x - gesture.startX));
    } else if (gesture.type === 'key') {
      dragKey(gesture, x, event);
    } else {
      dragClip(gesture, x);
    }
  };

  /** On phones the timeline moves under the red line, and slides the last bit to a cut or a beat when it comes to rest. */
  const settleHead = () => {
    if (!isCentered) {
      return;
    }
    const from = viewRef.current.time;
    const to = stickHead(from);
    snappedRef.current = null;
    if (to === from) {
      return;
    }
    const startedAt = performance.now();
    const slide = (now: number) => {
      const part = Math.min(1, (now - startedAt) / 140);
      player?.seek(part === 1 ? to : Math.round(to + (from - to) * (1 - part) ** 3));
      if (part < 1) {
        glideRef.current = requestAnimationFrame(slide);
      }
    };
    glideRef.current = requestAnimationFrame(slide);
  };

  const finishDrag = (gesture: Gesture) => {
    cancelAnimationFrame(glideRef.current);
    snappedRef.current = null;
    viewRef.current.guide = null;
    viewRef.current.edge = null;
    viewRef.current.edgeLength = null;
    const heldLeft = getLeft();
    viewRef.current.held = null;
    viewRef.current.nudge += heldLeft - getLeft();
    setDrag(null);
    setDrop(null);
    setNewRow(null);
    setLiftedId(null);
    setKeyTime(null);
    if (!gesture.hasMoved || !['move', 'start', 'end', 'key'].includes(gesture.type)) {
      setIsStill(false);
      return;
    }
    onStepEnd();
    player?.peek(null);
    const from = viewRef.current.nudge;
    const startedAt = performance.now();
    const settle = (now: number) => {
      const part = Math.min(1, (now - startedAt) / 220);
      viewRef.current.nudge = from * (1 - part) ** 3;
      place();
      if (part < 1) {
        glideRef.current = requestAnimationFrame(settle);
      } else {
        setIsStill(false);
      }
    };
    settle(startedAt);
  };

  const handlePointerUp = (event: PointerEvent<HTMLDivElement>) => {
    window.clearTimeout(holdRef.current);
    pointersRef.current.delete(event.pointerId);
    const gesture = gestureRef.current;
    if (!gesture) {
      return;
    }
    if (gesture.type === 'pinch') {
      if (pointersRef.current.size === 0) {
        gestureRef.current = null;
      }
      return;
    }
    gestureRef.current = null;
    wasLiftedRef.current = gesture.isLifted && event.type === 'pointerup';
    if (gesture.drop && event.type === 'pointerup') {
      const { next } = gesture.drop;
      onChange(() => next, gesture.group);
    }
    finishDrag(gesture);
    if (gesture.captionId && gesture.isLifted && !gesture.hasMoved) {
      openCaptionMenu(gesture.captionId, event.clientX || gesture.startX, event.clientY || (gesture.startY ?? 0));
      return;
    }
    if (gesture.captionId && (gesture.isLifted || (!gesture.hasMoved && event.type === 'pointerup'))) {
      onSelectCaption(gesture.captionId);
      return;
    }
    if (gesture.isLifted) {
      if (!gesture.hasMoved) {
        openMenu(gesture.clipId, event.clientX || gesture.startX, event.clientY || (gesture.startY ?? 0));
      } else if (gesture.movingIds.length === 1) {
        onSelect(gesture.clipId);
      }
      return;
    }
    if (!gesture.hasMoved) {
      const isPress = event.target instanceof Element && event.target.closest('[data-slides]') !== null;
      if (event.type === 'pointerup' && !isPress) {
        const keyClip = gesture.type === 'key' ? timeline.clips.find(({ id }) => id === gesture.clipId) : undefined;
        if (keyClip && gesture.keyAt !== null) {
          // The very end of a clip shows the next one already
          player?.seek(keyClip.start + Math.min(gesture.keyAt, keyClip.duration - 1));
          return;
        }
        const isMore = event.shiftKey || event.metaKey || event.ctrlKey;
        if (gesture.clipId && isMore) {
          onSelectMore(gesture.clipId, event.shiftKey);
        } else {
          onSelect(gesture.clipId);
        }
        // A fixed line has to be able to go somewhere with one click too
        if (isCentered && event.pointerType === 'mouse' && !gesture.clipId) {
          player?.seek(toTicks(clamp(gesture.startPlace / viewRef.current.zoom, 0, toSeconds(length))));
        }
      }
      return;
    }
    if (gesture.type !== 'pan') {
      return;
    }
    // Keeps gliding after a quick swipe
    let speed = Math.abs(gesture.speed) > 0.15 ? gesture.speed : 0;
    let last = performance.now();
    const glide = (now: number) => {
      const passed = now - last;
      last = now;
      speed *= 0.996 ** passed;
      if (Math.abs(speed) < 0.02) {
        settleHead();
        return;
      }
      if (isCentered) {
        player?.seek(viewRef.current.time - toTicks((speed * passed) / viewRef.current.zoom));
      } else {
        setScroll(viewRef.current.scroll - speed * passed);
      }
      glideRef.current = requestAnimationFrame(glide);
    };
    glideRef.current = requestAnimationFrame(glide);
  };

  /** The browser took over, so what was being dragged goes back. */
  const handlePointerCancel = (event: PointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current;
    const hasChanged = gesture?.hasMoved && ['move', 'start', 'end', 'key'].includes(gesture.type) && timeline !== gesture.origin;
    handlePointerUp(event);
    if (hasChanged) {
      onCancel();
    }
  };

  /** One after another on the same track. */
  const addLayers = (items: (Media & NewClip)[], start: number, trackId: string | null): { timeline: TimelineData; ids: string[] } => {
    const { next, ids } = items.reduce<{ next: TimelineData; ids: string[]; time: number; trackId: string | null }>(
      (before, item) => {
        const added = addLayer(before.next, item, before.time, getWholePlace(item, timeline.shape), before.trackId);
        const clip = added.timeline.clips.find(({ id }) => id === added.newId);
        return { next: added.timeline, ids: [...before.ids, added.newId], time: before.time + (clip?.duration ?? 0), trackId: clip?.trackId ?? null };
      },
      { next: timeline, ids: [], time: start, trackId },
    );
    return { timeline: next, ids };
  };

  /** Videos go between the clips closest to the pointer, or on top when it's over a track for that, or higher. Songs begin right there. */
  const findDrop = (items: (Media & NewClip)[], x: number, y: number): { place: DropPlace; guide: number | null } | null => {
    const [media] = items;
    const time = Math.max(0, toTicks((x - getLeft()) / viewRef.current.zoom));
    const row = media.kind === 'music' || getVideoClips(timeline).length === 0 ? 'video' : findRow('layer', y);
    if (row === null) {
      return null;
    }
    const isMain = media.kind !== 'music' && row === 'video';
    if (isMain && getTrack(timeline, VIDEO_TRACK_ID)?.isLocked) {
      return null;
    }
    const guide = isMain ? null : snap(time, [], timeline);
    const added = row !== 'video' ? addLayers(items, guide ?? time, row.trackId) : addMedia(timeline, items, guide ?? time);
    const clip = added.timeline.clips.find(({ id }) => id === added.ids[0]);
    return clip ? { place: { next: added.timeline, clip, ids: added.ids }, guide } : null;
  };

  /** A title goes to the row under the pointer, to a new one over all others, or to any with room. */
  const findTitleDrop = (x: number, y: number): { place: DropPlace; guide: number | null } | null => {
    const row = findRow('text', y);
    const trackId = row && row !== 'video' ? row.trackId : undefined;
    const time = Math.max(0, toTicks((x - getLeft()) / viewRef.current.zoom));
    const guide = snap(time, [], timeline);
    const added = addTitle(timeline, NO_TITLE, guide ?? time, TITLE_LENGTH, undefined, trackId);
    const clip = added.timeline.clips.find(({ id }) => id === added.newId);
    return clip ? { place: { next: added.timeline, clip, ids: [clip.id], trackId }, guide } : null;
  };

  const handleDragOver = (event: DragEvent<HTMLElement>) => {
    if (!dragged && !isTitleDragged) {
      return;
    }
    event.preventDefault();
    const x = event.clientX - (areaRef.current?.getBoundingClientRect().left ?? 0);
    const view = viewRef.current;
    if (!isCentered && (x < EDGE || x > view.width - EDGE)) {
      setScroll(view.scroll + (x < EDGE ? -EDGE : EDGE) / 2);
    }
    const found = dragged ? findDrop(dragged, x, event.clientY) : findTitleDrop(x, event.clientY);
    event.dataTransfer.dropEffect = found ? 'copy' : 'none';
    showGuide(found?.guide ?? null);
    place();
    showDrop(found?.place ?? null);
  };

  const clearDrop = useCallback(() => {
    setDrop(null);
    setNewRow(null);
    snappedRef.current = null;
    viewRef.current.guide = null;
    place();
  }, [place]);

  const wantedRow = isTitleDragged ? 'text' : dragged?.some(({ kind }) => kind !== 'music') && getVideoClips(timeline).length > 0 ? 'layer' : null;
  const bringsSong = dragged?.some(({ kind }) => kind === 'music') === true;
  useEffect(() => {
    // Chrome stops a drag when the page changes right as it begins
    const timer = window.setTimeout(
      () => {
        setOfferedRow(wantedRow);
        setIsSongComing(bringsSong);
      },
      wantedRow || bringsSong ? 60 : 0,
    );
    return () => window.clearTimeout(timer);
  }, [bringsSong, wantedRow]);

  // It can also end anywhere else on the screen
  useEffect(() => {
    if (!dragged && !isTitleDragged) {
      clearDrop();
    }
  }, [clearDrop, dragged, isTitleDragged]);

  const handleDrop = (event: DragEvent<HTMLElement>) => {
    if (!dragged && !isTitleDragged) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (drop && isTitleDragged) {
      onDropTitle({ start: drop.clip.start, trackId: drop.trackId });
    } else if (drop) {
      onDropMedia(drop.next, drop.clip.start, drop.ids);
    }
    clearDrop();
  };

  const toggleTrack = (track: Track, key: 'isMuted' | 'isLocked') => {
    onChange((current) => updateTrack(current, track.id, { [key]: !track[key] }));
    if (key === 'isLocked') {
      onSelect(null);
    }
  };

  const muteButton = (track: Track, className: string) => {
    const isSeen = track.kind === 'text' || track.kind === 'layer' || track.kind === 'effect';
    const label = isSeen ? t(track.isMuted ? 'Show' : 'Hide') : t(track.isMuted ? 'Turn sound on' : 'Turn sound off');
    const Icon = isSeen ? (track.isMuted ? EyeOff : Eye) : track.isMuted ? VolumeX : Volume2;
    return (
      <button
        type="button"
        aria-pressed={track.isMuted === true}
        aria-label={`${t(TRACK_NAMES[track.kind])}: ${label}`}
        title={label}
        onClick={() => toggleTrack(track, 'isMuted')}
        className={cn(className, track.isMuted && 'text-red-600 dark:text-red-400')}
      >
        <Icon className="h-4 w-4" />
      </button>
    );
  };

  /** How much further down a row is while the empty one is over it. */
  const pushedDown = ({ id }: Track): number => (emptyRow && topIndex <= tracks.findIndex((track) => track.id === id) ? heights[emptyRow] + TRACK_GAP : 0);

  const sideButtonClass =
    'flex h-9 w-8 shrink-0 [@media(pointer:coarse)]:w-9 items-center justify-center rounded text-slate-600 hover:text-slate-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:text-slate-400 dark:hover:text-white';

  return (
    <section
      aria-label={t('Timeline')}
      onDragOver={handleDragOver}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          clearDrop();
        }
      }}
      onDrop={handleDrop}
      className={cn('flex overflow-y-auto overflow-x-hidden bg-slate-100 [scrollbar-width:none] dark:bg-[#0f120f]', height === null && (isLow ? 'max-h-[6.75rem]' : 'max-h-[42dvh]'), isUpright && height !== null ? 'min-h-[4.5rem] shrink' : 'shrink-0')}
      // Upright, the tools under it can need more room, and then it gives some of its own
      style={height === null ? undefined : { height: isUpright ? height : `clamp(4.5rem, ${height}px, max(4.5rem, 100dvh - ${isLow ? 9 : 17}rem))` }}
    >
      {!isCompact && (
        <div className={cn('z-20 shrink-0 self-start border-r border-slate-200 bg-white pb-2 dark:border-slate-800 dark:bg-slate-950', hasNames ? (isSimple ? 'w-32' : 'w-40') : isSimple && !timeline.tracks.some(({ isLocked }) => isLocked) ? 'w-[4.25rem]' : 'w-[6.5rem]')}>
          <div style={{ height: RULER_HEIGHT }} />
          {captionSpace > 0 && (
            <div className={cn('flex items-center pr-1', hasNames ? 'pl-3' : 'pl-2')} title={hasNames ? undefined : t('Captions')} style={{ height: heights.text, marginBottom: TRACK_GAP }}>
              <Captions className={cn('h-4 w-4 shrink-0 text-slate-500 dark:text-slate-400', hasNames ? 'mr-2' : 'mr-1')} aria-hidden />
              <span className={hasNames ? 'min-w-0 flex-1 truncate text-[13px] font-semibold' : 'sr-only'}>{t('Captions')}</span>
            </div>
          )}
          {rows.map((track) => {
            const Icon = TRACK_ICONS[track.kind];
            const lockLabel = t(track.isLocked ? 'Unlock' : 'Lock');
            return (
              <div key={track.id} className={cn('flex items-center pr-1', hasNames ? 'pl-3' : 'pl-2')} title={hasNames ? undefined : t(TRACK_NAMES[track.kind])} style={{ height: heights[track.kind], marginBottom: TRACK_GAP }}>
                <Icon className={cn('h-4 w-4 shrink-0 text-slate-500 dark:text-slate-400', hasNames ? 'mr-2' : 'mr-1')} aria-hidden />
                <span className={hasNames ? 'min-w-0 flex-1 truncate text-[13px] font-semibold' : 'sr-only'}>{t(TRACK_NAMES[track.kind])}</span>
                {track.id !== NEW_ROW && muteButton(track, sideButtonClass)}
                {track.id !== NEW_ROW && (!isSimple || track.isLocked) && (
                  <button
                    type="button"
                    aria-pressed={track.isLocked === true}
                    aria-label={`${t(TRACK_NAMES[track.kind])}: ${lockLabel}`}
                    title={lockLabel}
                    onClick={() => toggleTrack(track, 'isLocked')}
                    className={cn(sideButtonClass, track.isLocked && 'text-red-600 dark:text-red-400')}
                  >
                    {track.isLocked ? <Lock className="h-4 w-4" /> : <LockOpen className="h-4 w-4" />}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
      <div
        ref={areaRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onContextMenu={handleContextMenu}
        onDoubleClick={({ clientX, clientY, shiftKey, metaKey, ctrlKey }) => {
          if (shiftKey || metaKey || ctrlKey) {
            return;
          }
          const caption = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>('[data-caption]')?.dataset.caption;
          if (caption) {
            onOpenCaption(caption);
            return;
          }
          // The first click holds on to the pointer, so the clip isn't the target
          const clipId = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>('[data-clip]')?.dataset.clip;
          if (clipId) {
            onOpen(clipId);
          }
        }}
        onKeyDown={(event) => {
          const clipId = event.target instanceof HTMLElement ? event.target.dataset.clip : undefined;
          if (event.key === 'Enter' && clipId) {
            onSelect(clipId);
          }
          const caption = event.target instanceof HTMLElement ? event.target.dataset.caption : undefined;
          if (event.key === 'Enter' && caption) {
            onSelectCaption(caption);
          }
        }}
        className={cn('relative min-w-0 flex-1 touch-pan-y select-none self-start overflow-hidden pb-2', height !== null && 'min-h-full')}
      >
        <canvas
          ref={rulerRef}
          aria-hidden
          className="block w-full cursor-ew-resize text-slate-500 dark:text-slate-400"
          style={{ height: RULER_HEIGHT }}
        />
        {emptyRow && !isOverEmptyRow && (
          <p
            className="pointer-events-none absolute left-8 z-[30] flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300"
            style={{ top: RULER_HEIGHT + captionSpace + sumBy(tracks.slice(0, topIndex), ({ kind }) => heights[kind] + TRACK_GAP), height: heights[emptyRow] }}
          >
            <Plus className="h-4 w-4 shrink-0" aria-hidden />
            {t('Drop here for a new track')}
          </p>
        )}
        <div ref={contentRef} data-lifted={liftedId ? true : undefined} className="relative will-change-transform" style={{ width: toSeconds(length) * zoom }}>
          {captionSpace > 0 && (
            <div data-row="captions" className="relative" style={{ height: heights.text, marginBottom: TRACK_GAP }}>
              {captionLines
                .filter(({ id, start, end }) => id === captionId || (toSeconds(end) * zoom > visibleFrom - PIECE_WIDTH && toSeconds(start) * zoom < visibleFrom + width + PIECE_WIDTH * 2))
                .map((line) => (
                  <CaptionBlock key={line.id} line={line} pixelsPerSecond={zoom} isSelected={line.id === captionId} isLifted={line.id === liftedId} isStill={isStill || isZooming} />
                ))}
            </div>
          )}
          {rows.map((track) => (
            <div key={track.id} data-row={track.kind} className={cn('relative', track.isMuted && track.kind !== 'video' && 'opacity-40')} style={{ height: heights[track.kind], marginBottom: TRACK_GAP }}>
              {isCompact &&
                track.id !== NEW_ROW &&
                muteButton(
                  track,
                  'absolute right-full top-1/2 mr-2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-md bg-white text-slate-600 shadow dark:bg-slate-900 dark:text-slate-300',
                )}
              {getTrackClips(timeline, track.id).map((clip) => (
                <TimelineClip
                  key={clip.id}
                  clip={clip}
                  media={byId[clip.mediaId]}
                  isMissing={!isLoading && !clip.text && !isEffectBlock(clip) && isFileMissing(clip.mediaId)}
                  isDrawing={isLoading || drawingIds.has(clip.mediaId)}
                  pixelsPerSecond={zoom}
                  height={heights[track.kind]}
                  isSelected={selectedIds.includes(clip.id)}
                  isOneOfMany={selectedIds.length > 1}
                  isLocked={track.isLocked === true}
                  canChangeRow={(track.kind === 'text' || track.kind === 'layer') && !track.isLocked && isEqual(selectedIds, [clip.id])}
                  dragLeft={drag?.id === clip.id ? drag.left : null}
                  dragTop={drag?.id === clip.id && drag.top !== undefined ? drag.top - pushedDown(track) : 0}
                  isLifted={liftedId === clip.id || (liftedId !== null && selectedIds.length > 1 && selectedIds.includes(liftedId) && selectedIds.includes(clip.id))}
                  isStill={isStill || isZooming}
                  visibleFrom={visibleFrom - PIECE_WIDTH}
                  visibleTo={visibleFrom + width + PIECE_WIDTH * 2}
                />
              ))}
              {track.id === NEW_ROW && (
                <span aria-hidden className="pointer-events-none absolute inset-y-0 -left-4 w-[200vw] rounded-[5px] bg-sky-500/10" />
              )}
              {drop && (drop.clip.trackId === track.id || (track.id === NEW_ROW && isOverEmptyRow)) && (
                <span
                  aria-hidden
                  className={cn('pointer-events-none absolute inset-y-0 z-[31] rounded-[5px]', track.kind === 'video' ? '-ml-[3px] w-1.5 bg-sky-600 dark:bg-sky-300' : 'border-2 border-dashed border-sky-600 bg-sky-500/20 dark:border-sky-300')}
                  style={{ left: toSeconds(drop.clip.start) * zoom, ...(track.kind !== 'video' && { width: toSeconds(getDropEnd(drop) - drop.clip.start) * zoom }) }}
                />
              )}
              {track.kind === 'video' && comingClips > 0 && (
                <div aria-hidden className="pointer-events-none absolute inset-y-0 left-full z-[16] flex motion-safe:animate-pulse">
                  {times(comingClips, (index) => (
                    <span key={index} className="h-full shrink-0 px-px" style={{ width: COMING_LENGTH * zoom }}>
                      <span className="block h-full rounded-[5px] bg-slate-300 dark:bg-slate-700" />
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}
          {/* Music past the end of the video isn't in the result */}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-y-0 left-full z-[15] w-[200vw] bg-slate-100/80 dark:bg-[#0f120f]/80"
          />
        </div>
        {(offers.song || offers.title) && (
          <div className="flex flex-col">
            {offers.song && offerButton('Add a song', onAddSong)}
            {offers.title && offerButton('Add text', onAddTitle)}
          </div>
        )}
        <div
          ref={guideRef}
          hidden
          aria-hidden
          data-edge-line
          className="pointer-events-none absolute bottom-0 left-0 z-30 border-l-2 border-dashed border-slate-700 data-[stuck]:border-sky-600 dark:border-slate-200 dark:data-[stuck]:border-sky-300"
          style={{ top: RULER_HEIGHT - 4 }}
        />
        <span
          ref={edgeTimeRef}
          hidden
          aria-hidden
          data-edge-time
          className="pointer-events-none absolute left-0 top-0.5 z-[45] whitespace-nowrap rounded-full bg-slate-900 px-2.5 text-xs font-semibold leading-[22px] tabular-nums text-white dark:bg-slate-100 dark:text-slate-900"
        />
        <div ref={headRef} aria-hidden className="pointer-events-none absolute inset-y-0 left-0 z-40 w-0">
          <span className="absolute inset-y-0 -left-px w-0.5 bg-red-500 dark:bg-red-400" />
          <span className="absolute -left-1.5 top-1.5 h-3 w-3 rounded-b-md rounded-t-[3px] bg-red-500 dark:bg-red-400" />
        </div>
      </div>
      {keyTime &&
        createPortal(
          <span
            aria-hidden
            data-key-time
            className="pointer-events-none fixed z-[60] -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-md bg-slate-900 px-2 py-1 text-sm font-semibold tabular-nums text-white shadow-md dark:bg-slate-100 dark:text-slate-900"
            style={{ left: keyTime.x, top: keyTime.y - 6 }}
          >
            {formatClock(keyTime.time)}
          </span>,
          document.body,
        )}
      {keySpot && spotClip && <KeyMenu key={`${keySpot.x}-${keySpot.y}`} clip={spotClip} spot={keySpot} onChange={(change) => onChange((current) => updateClip(current, spotClip.id, change))} onClose={() => setKeySpot(null)} />}
    </section>
  );
};

export default Timeline;
