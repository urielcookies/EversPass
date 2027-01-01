import { useStore } from '@nanostores/react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { union } from 'lodash-es';
import { ArrowDownAZ, ArrowDownWideNarrow, ArrowUpDown, Blend, CalendarDays, Ellipsis, Copy, Crop, Crosshair, Droplets, Drum, Ear, GalleryHorizontal, Gauge, Layers, ListMusic, Mic, MonitorPlay, Moon, Move, Music, Pencil, Rewind, RotateCcw, Route, Scissors, SendToBack, SlidersHorizontal, Snowflake, Sparkles, SquareSplitHorizontal, Trash2, Type, Unlink, WandSparkles, Volume2, VolumeX, Zap, ZoomIn, RectangleVertical } from 'lucide-react';
import EditorDialog from '@/components/Editor/EditorDialog';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { noteStep } from '@/lib/report/lastSteps';
import { addSwap, changeThingStep, isSameThing, showBefore } from '@/lib/videoEditor/colorSteps';
import { getInsideSwap } from '@/lib/videoEditor/colorSwap';
import { getCamera } from '@/lib/videoEditor/looks';
import { isBehindThroughout } from '@/lib/videoEditor/behind';
import type { LastView } from '@/lib/videoEditor/lastView';
import type { Player } from '@/lib/videoEditor/player';
import { getLayerSize, getTitlePlace } from '@/lib/videoEditor/layerBox';
import { getUsedFonts } from '@/lib/videoEditor/textStyle';
import { loadTitleFonts } from '@/lib/videoEditor/titles';
import { getBeatMarks } from '@/lib/videoEditor/beatCuts';
import { getSongPieces } from '@/lib/videoEditor/songCuts';
import { makeBeatRamp } from '@/lib/videoEditor/speedRamp';
import { UNDER_VOICE } from '@/lib/videoEditor/levels';
import { canSoundAt } from '@/lib/videoEditor/stretch';
import { findUsedStyle, VIDEO_STYLES, type StyledVideo } from '@/lib/videoEditor/styles';
import { changeAt, followPath, holdAt, makeMove } from '@/lib/videoEditor/moves';
import { $hiddenTools } from '@/lib/videoEditor/toolChoice';
import { addTitle, changeClip, changesSound, createId, getLength, getSpan, getSpeed, getTrack, getVideoClipAt, getVideoClips, isEffectBlock, NO_END, resetClip, setMoment, setRamp, setReversed, setSpeed, sortClips, takeOutSound, trimEnd, updateClip, updateTrack, VIDEO_TRACK_ID, type ClipOrder, setShape } from '@/lib/videoEditor/timeline';
import type { OpenMedia } from '@/lib/videoEditor/media';
import { OFFERED_SHAPES, SHAPE_RATIOS, toSeconds, toTicks, type Clip, type Media, type MoveId, type Place, type RampPoint, type Shape, type StepArea, type Timeline, type TitleText } from '@/lib/videoEditor/types';
import { Chips, Slider, toPercent, TRAY_ROW, type Tool } from './controls';
import Inspector, { getShownParts, VALUE_PAGES, type ValuePart } from './Inspector';
import ShortenDialog from './ShortenDialog';
import SongPartDialog from './SongPartDialog';
import StyleDialog from './StyleDialog';
import TemplateRow from './TemplateRow';
import TextStage from './TextStage';
import TitleWriter from './TitleWriter';
import { ToolList, type HintedTool, type ToolPage, type ToolTray } from './ToolTabs';
import type { CaptionLine } from '@/lib/videoEditor/captions';
import { useCaptionTools } from './useCaptionTools';
import { $colorPick } from './ColorChange';
import { $chosenStep } from './ColorSteps';
import { $firstTap } from './BehindTool';
import type { PartTap } from './PartTool';
import { useColorTools, type ColorPart } from './useColorTools';
import { useWorkMenu } from './useWorkMenu';
import type { WorkGroup } from './WorkPanel';
import { AtRedLine, MoveChips } from './MoveTools';
import { PAN_ZOOM, setEveryTransition, TransitionChips } from './MotionChips';
import PlaceTray from './PlaceTray';
import { RampChips } from './SpeedCurve';
import { useShownPart } from './useShownPart';
import { useSpeeds } from './useSpeeds';
import { useAlignTool } from './useAlignTool';
import { useEffectTool } from './useEffectTool';
import { useSilenceTool } from './useSilenceTool';
import { useImproveTools } from './useImproveTools';
import { useTitleTools } from './useTitleTools';
import { useZoomFrames } from './useZoomFrames';
import type { ChangeTimeline } from './useTimelineHistory';

/** The track is null for a new one above the others, and missing where any with room will do. */
export interface TitleSpot {
  start: number;
  trackId?: string | null;
}

interface EditToolsOptions {
  projectId: string;
  timeline: Timeline;
  name: string;
  isPro: boolean;
  /** There's room for the list of files next to the video. */
  hasList: boolean;
  /** The tab and what was open there the last time. */
  start: Pick<LastView, 'page' | 'tray'> | null;
  /** The keyboard would cover a window, so titles are written right on the video. */
  writesOnVideo: boolean;
  /** There's room to show every value of what's selected next to the video. */
  hasValues: boolean;
  /** And even more room, for the color wheels and curves. */
  isRoomy: boolean;
  byId: Record<string, Media | undefined>;
  selected: Clip | undefined;
  player: Player | null;
  getOpen: (id: string) => OpenMedia | undefined;
  improve: (id: string, made: Pick<Media, 'motion' | 'cleanSound'>) => Promise<void>;
  onWorkingChange: (isWorking: boolean) => void;
  change: ChangeTimeline;
  endStep: () => void;
  undo: () => void;
  onSelect: (id: string | null) => void;
  onMessage: (message: string) => void;
  onResult: () => void;
  /** How many clips are selected. With more than one, none of them is the selected one. */
  selectedCount: number;
  selectedIds: string[];
  /** The selected sentence of the captions. */
  captionLine: CaptionLine | undefined;
  onSelectCaption: (id: string | null) => void;
  onAddSong: () => void;
  /** Another song instead of the one there is. */
  onChangeSong: () => void;
  onRecord: () => void;
  /** Puts a title behind a person or a thing. Missing where this device can't do it. */
  onBehind?: () => void;
  /** Someone taps a person or a thing in a clip, to change only its colors or to keep it in place. Missing like the one above. */
  onObject?: (clip: Clip, purpose: ObjectPurpose, stepId?: string) => void;
  /** Those two still have to download their files, and there is no internet. */
  isFollowingAway: boolean;
  onAddLayer: () => void;
  /** Missing where nothing can be dragged to the timeline. */
  onDragTitle?: (isDragging: boolean) => void;
  onSplit: () => void;
  onFreeze: () => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onQuickPick: () => void;
  onTapCuts: () => void;
  hasVideos: boolean;
  isPlaying: boolean;
  /** Files are still being read or added. */
  getTime: () => number;
  subscribeTime: (onTime: (time: number) => void) => () => void;
  isBusy: boolean;
  isComparing: boolean;
  onCompare: (isComparing: boolean) => void;
  getCanvas: () => HTMLCanvasElement | null;
}

export type ObjectPurpose = 'color' | 'keep';

/** What a tool opens where only the most important choices show. */
type RowTray = 'length' | 'move' | 'under' | 'place' | 'speed' | 'zoom' | 'blend' | 'fades' | 'volume' | 'shape';

/** What a tool opens in the pro mode, with every value it has. */
const VALUE_TRAYS = {
  length: { title: 'Freeze', part: 'freeze' },
  move: { title: 'Movement', part: 'movement' },
  moment: { title: 'Other moment', part: 'moment' },
  place: { title: 'Position', part: 'position' },
  exact: { title: 'Place', part: 'place' },
  speed: { title: 'Speed', part: 'speed' },
  zoom: { title: 'Zoom', part: 'zoom' },
  blend: { title: 'Transition from the clip before', part: 'transition' },
  effect: { title: 'Effects', part: 'effect' },
  fades: { title: 'Opacity and fades', part: 'fades' },
  volume: { title: 'Sound', part: 'sound' },
  keep: { title: 'Keep in place', part: 'keep' },
  crop: { title: 'Crop', part: 'crop' },
  blur: { title: 'Blur', part: 'blur' },
  steps: { title: 'Color steps', part: 'steps' },
  graph: { title: 'Light graph', part: 'graph' },
  copy: { title: 'Copy color', part: 'copy' },
  preview: { title: 'Preview plays', part: 'preview' },
} as const satisfies Record<string, { title: string; part: ValuePart }>;
type ValueTray = keyof typeof VALUE_TRAYS;
type Tray = RowTray | ValueTray;
const TRAYS: Tray[] = [...(Object.keys(VALUE_TRAYS) as ValueTray[]), 'under', 'shape'];
/** They have no values next to the video, so they always open here. */
const isAlwaysHere = (name: Tray): name is 'under' | 'shape' => name === 'under' || name === 'shape';
const SHAPE_NAMES: Record<Shape, string> = { landscape: 'Landscape', portrait: 'Portrait', square: 'Square' };
const TOOL_PAGES: ToolPage[] = ['media', 'edit', 'color'];
type ZoomKind = 'none' | 'closer' | 'away' | 'quick' | 'left' | 'right';

const ZOOMS: Record<ZoomKind, Clip['zoom']> = {
  none: undefined,
  closer: { from: 1, to: 1.12 },
  away: { from: 1.12, to: 1 },
  quick: { from: 1.18, to: 1, over: toTicks(0.35) },
  left: { from: PAN_ZOOM, to: PAN_ZOOM, across: -1 },
  right: { from: PAN_ZOOM, to: PAN_ZOOM, across: 1 },
};
const SORT_TOOLS: (Omit<HintedTool, 'onClick'> & { order: ClipOrder })[] = [
  { order: 'date', label: 'By date filmed', icon: CalendarDays, hint: 'Oldest first' },
  { order: 'name', label: 'By name', icon: ArrowDownAZ, hint: 'Like the numbers of your camera' },
  { order: 'reversed', label: 'Reversed', icon: ArrowUpDown, hint: 'Last clip first' },
];
const FREEZE_SECONDS = [0.5, 1, 2, 3, 5, 8];
const ZOOM_NAMES: Record<ZoomKind, string> = { none: 'None', closer: 'Slowly closer', away: 'Slowly away', quick: 'Quick', left: 'To the left', right: 'To the right' };
const getZoomKind = (zoom: Clip['zoom']): ZoomKind => (zoom?.across ? (zoom.across > 0 ? 'right' : 'left') : !zoom || zoom.from === zoom.to ? 'none' : zoom.over ? 'quick' : zoom.to > zoom.from ? 'closer' : 'away');

/** The tools for titles, looks, speed, sound and everything else that changes clips, with their dialogs. */
export const useEditTools = (options: EditToolsOptions) => {
  const { timeline, byId, selected, player, getOpen, change, endStep, undo, onSelect, onMessage, onResult } = options;
  const { t } = usePageText();
  /** A new title waits for its fonts, and the video can change until then. */
  const timelineRef = useRef(timeline);
  timelineRef.current = timeline;
  const [tab, setTab] = useState<ToolPage>(() => TOOL_PAGES.find((name) => name === options.start?.page) ?? (options.hasValues || options.hasList ? 'media' : 'edit'));
  const [tray, setTray] = useState<Tray | null>(() => TRAYS.find((name) => name === options.start?.tray) ?? null);
  const [isStyling, setIsStyling] = useState(false);
  const [isWriting, setIsWriting] = useState<'new' | 'edit' | null>(null);
  /** Where someone let go of a new title. Otherwise it goes to the red line. */
  const titleSpotRef = useRef<TitleSpot | null>(null);
  /** Where the red line was when someone began to write. */
  const writtenAtRef = useRef<number | null>(null);
  const [isShortening, setIsShortening] = useState(false);
  /** The rest of the tools, in the simple mode. */
  const [isMoreOpen, setIsMoreOpen] = useState(false);
  const [isSorting, setIsSorting] = useState(false);
  /** The clip that goes along a path which is drawn right now. */
  const [pathId, setPathId] = useState<string | null>(null);
  const [isPickingPart, setIsPickingPart] = useState(false);

  const isEmpty = getVideoClips(timeline).length === 0;
  const effects = useEffectTool({ timeline, selected, player, isPlaying: options.isPlaying, subscribeTime: options.subscribeTime, change, endStep, onSelect });
  const kindOf = (clip: Clip | undefined) => clip && (clip.isSound ? 'sound' : byId[clip.mediaId]?.kind);
  const isHeardOnly = (clip: Clip) => kindOf(clip) === 'music' || kindOf(clip) === 'sound';
  /** What a tool changes: the selected clip, or the one that shows. */
  const getTarget = (): Clip | undefined => (selected && !selected.text && !effects.block && !isHeardOnly(selected) ? selected : getVideoClipAt(timeline, player?.getTime() ?? 0));
  const target = selected && !selected.text && !effects.block && !isHeardOnly(selected) ? selected : undefined;
  /** Clips, voices and the sound that was taken out of a clip, but not songs. */
  const voice = kindOf(selected) === 'sound' ? selected : target;
  const getVoice = (): Clip | undefined => voice ?? getTarget();
  const speeds = useSpeeds(timeline, target, getOpen);
  const beatRamp =
    target?.ramp &&
    makeBeatRamp(
      { offset: target.offset, span: getSpan(target) },
      getBeatMarks(timeline, byId).map(({ time }) => time - target.start).filter((time) => time > 0),
      target.isReversed,
    );
  const chooseRamp = (clip: Clip, ramp: RampPoint[] | null) => {
    change((current) => (ramp ? setRamp(current, clip.id, ramp) : setSpeed(current, clip.id, 1)));
    if (ramp && clip.isHeard) {
      onMessage('While its speed changes, a clip has no sound of its own.');
    }
  };
  const matchRamp = () => target && beatRamp && change((current) => setRamp(current, target.id, beatRamp));
  const songClip = selected && kindOf(selected) === 'music' ? selected : timeline.clips.find((clip) => kindOf(clip) === 'music');
  const song = songClip && byId[songClip.mediaId];
  const videoTrack = getTrack(timeline, VIDEO_TRACK_ID);
  const captions = useCaptionTools({ timeline, name: options.name, byId, getOpen, player, isPro: options.isPro, isPlaying: options.isPlaying, subscribeTime: options.subscribeTime, change, endStep, undo, onMessage, selected: selected?.trackId === VIDEO_TRACK_ID ? selected : undefined, line: options.captionLine, onSelectLine: options.onSelectCaption });
  const color = useColorTools({
    projectId: options.projectId,
    startTray: options.start?.tray,
    timeline,
    byId,
    target,
    getShown: () => getVideoClipAt(timeline, player?.getTime() ?? 0),
    getTime: options.getTime,
    change,
    endStep,
    onMessage,
    isPro: options.isPro,
    isBusy: options.isBusy,
    isComparing: options.isComparing,
    onCompare: options.onCompare,
    onObject: options.onObject && ((clip, stepId) => chooseObject(clip, 'color', undefined, stepId)),
    isFollowingAway: options.isFollowingAway,
    onCopy: () => showColor('copy'),
  });

  /** With where someone tapped already, or they are asked to tap. */
  const chooseObject = (clip: Clip, purpose: ObjectPurpose, tap?: PartTap, stepId?: string) => {
    $firstTap.set(tap ?? null);
    options.onObject?.(clip, purpose, stepId);
  };
  /** The title has to be selected before it can go behind something. */
  const [behindId, setBehindId] = useState<string | null>(null);
  const { onBehind } = options;
  useEffect(() => {
    if (behindId && selected?.id === behindId) {
      setBehindId(null);
      onBehind?.();
    }
  }, [behindId, onBehind, selected?.id]);

  const titles = useTitleTools({ projectId: options.projectId, timeline, selected, byId, getOpen, player, isPro: options.isPro, isPlaying: options.isPlaying, subscribeTime: options.subscribeTime, change, endStep, undo, onSelect, onMessage, onWrite: () => openWriter('new') });

  const improve = useImproveTools({ timeline, byId, getOpen, target, voice, getVoice, player, keep: options.improve, onWorkingChange: options.onWorkingChange, change, endStep, onSelect, onMessage });

  const { silenceTool, silenceDialog } = useSilenceTool({ timeline, selected, byId, player, getOpen, change, onSelect, onMessage });
  const { alignTool, alignDialog } = useAlignTool({ timeline, selectedIds: options.selectedIds, byId, getOpen, player, change, onWorkingChange: options.onWorkingChange, onMessage });

  const page = tab === 'media' && !options.hasList ? 'edit' : tab;
  /** Titles and songs have no colors, so there would be nothing to show. */
  const hasWideColor = options.hasValues && options.isRoomy && page === 'color' && getVideoClips(timeline).length > 0;
  const hasValues = options.hasValues && (hasWideColor || (page === 'color' ? target : selected) !== undefined);
  const shownPart = useShownPart(hasValues && page !== 'media' ? `${page} ${selected?.id} ${selected?.isFrozen}` : null, options.start?.tray);
  const isPart = (part: ValuePart) => shownPart.part === part;

  /** What belongs to the whole video and not to one clip. */
  const isWholeTray = (name: Tray) => isAlwaysHere(name) || name === 'preview' || (name === 'fades' && !selected);
  /** On a computer the values are there already, so the tool only shows where. */
  const showTray = (next: Tray) => {
    if (!options.hasValues || isAlwaysHere(next) || isWholeTray(next)) {
      setTray(next);
      return;
    }
    // A clip that is silent at its speed can get its sound back there
    const parts = next === 'volume' ? ['sound', 'speed'] : getParts(next);
    // A clip that was just selected gets its values first
    window.setTimeout(() => shownPart.show(parts), 60);
  };

  const openTray = (next: Tray) => {
    const isWhole = isWholeTray(next);
    const isAnything = next === 'volume' || next === 'move' || next === 'exact' || next === 'blur' || next === 'fades' || effects.block !== undefined;
    const clip = isWhole ? undefined : isAnything ? selected : getTarget();
    if (!isWhole && !clip) {
      onMessage('Move the red line over a clip first.');
      return;
    }
    if (next === 'blend' && clip && getVideoClips(timeline)[0]?.id === clip.id) {
      // Nothing comes before the first clip, so people mean the cut after it
      const second = getVideoClips(timeline)[1];
      if (second) {
        onSelect(second.id);
        player?.seek(second.start);
        showTray(next);
        return;
      }
    }
    if (next === 'moment' && kindOf(clip) === 'picture') {
      onMessage('A photo has only one moment.');
      return;
    }
    if (next === 'moment' && clip && !clip.isFrozen && getSpan(clip) >= (byId[clip.mediaId]?.duration ?? 0) - toTicks(0.1)) {
      onMessage('All of this clip shows already. Make it shorter first, then you can choose which moment shows.');
      return;
    }
    if (next === 'speed' && kindOf(clip) === 'picture') {
      onMessage('Photos have no speed. Drag an edge to change how long it stays.');
      return;
    }
    if (next === 'speed' && clip?.isFrozen) {
      onSelect(clip.id);
      showTray('length');
      return;
    }
    if (clip) {
      onSelect(clip.id);
      const time = player?.getTime() ?? 0;
      // Nobody can judge a change on a clip that isn't on the screen
      if (next !== 'volume' && (time < clip.start || time >= clip.start + clip.duration)) {
        player?.seek(clip.start + Math.min(clip.duration / 2, toTicks(0.5)));
      }
    }
    showTray(next);
  };

  const update = (clip: Clip, changes: Parameters<typeof updateClip>[2], group: string | null = null) => change((current) => updateClip(current, clip.id, changes), group);

  /** The preview shows where the clip would begin, while someone looks for the best moment. */
  const chooseMoment = (clip: Clip, offset: number) => {
    const next = setMoment(timeline, clip.id, offset, byId[clip.mediaId]?.duration ?? 0);
    const moved = next.clips.find(({ id }) => id === clip.id);
    change(() => next, `moment-${clip.id}`);
    if (moved) {
      player?.peek(moved, moved.start);
    }
  };
  const finishMoment = () => {
    endStep();
    player?.peek(null);
  };

  /** Plays a cut right after its transition changed, because it can't be judged standing still. */
  const showCut = (clip: Clip) => {
    if (!clip.dissolve || !player) {
      return;
    }
    player.setTimeline(updateClip(timeline, clip.id, { dissolve: clip.dissolve, transition: clip.transition }));
    player.seek(Math.max(0, clip.start - toTicks(0.7)));
    void player.play();
  };

  /** A move can't be judged standing still either. */
  const showMove = (clip: Clip, getChange: (now: Clip) => Partial<Clip> | null) => {
    const next = changeClip(timeline, clip.id, getChange);
    change(() => next);
    player?.setTimeline(next);
    player?.seek(clip.start);
    void player?.play();
  };
  const zoomFrames = useZoomFrames({
    timeline,
    clip: target,
    media: target && byId[target.mediaId],
    player,
    isShown: page === 'edit' && (hasValues || tray === 'zoom'),
    onSave: showMove,
  });
  const editTitle = () => openWriter('edit');
  const startBehind = () => {
    $firstTap.set(null);
    options.onBehind?.();
  };
  const behindTools: HintedTool[] = options.onBehind
    ? [{ label: 'Behind something', icon: SendToBack, hint: selected?.behind && !isBehindThroughout(timeline, selected) ? 'A part is in front again' : 'Someone stays in front', onClick: startBehind, isOn: selected?.behind ? true : undefined, needsInternet: options.isFollowingAway }]
    : [];
  /** Its values only make sense once someone was chosen. */
  const openKeep = (tap?: PartTap) => {
    if (!target) {
      return;
    }
    const mustChoose = !target.keep || tap !== undefined;
    if (!mustChoose || !options.isFollowingAway) {
      showTray('keep');
    }
    if (mustChoose) {
      chooseObject(target, 'keep', tap);
    }
  };
  const chooseMove = ({ id }: Clip, move: MoveId | null) => {
    const clip = timeline.clips.find((current) => current.id === id);
    if (!clip) {
      return;
    }
    if (move === 'path') {
      player?.pause();
      player?.seek(clip.start);
      setPathId(id);
    } else if (move) {
      const width = getLayerSize(clip, byId[clip.mediaId], SHAPE_RATIOS[timeline.shape])?.width ?? 1;
      showMove(clip, (now) => makeMove(now, move, width));
    } else {
      change((current) => updateClip(current, id, { move: undefined, points: undefined }));
    }
  };
  const drawPath = (drawn: { x: number; y: number }[]) => {
    const clip = timeline.clips.find(({ id }) => id === pathId);
    setPathId(null);
    if (clip && followPath(clip, drawn)) {
      showMove(clip, (now) => followPath(now, drawn));
    } else {
      onMessage('That was only a tap. Draw a line to where it goes.');
    }
  };

  /** How it was before someone looked for another part, to go back to. */
  const partBeforeRef = useRef<Timeline | null>(null);
  const openPart = () => {
    partBeforeRef.current = timeline;
    player?.pause();
    setIsPickingPart(true);
  };

  /** The clip's sound gets a place of its own on the timeline, and the clip itself is silent then. */
  const separate = () => {
    const clip = getTarget();
    if (!clip || !byId[clip.mediaId]?.hasSound) {
      onMessage('This clip has no sound.');
      return;
    }
    if (clip.volume === 0) {
      onMessage("This clip's sound is off, or was taken out already.");
      return;
    }
    const result = takeOutSound(timeline, clip.id);
    if (result) {
      change(() => result.timeline);
      onSelect(result.newId);
      onMessage('The sound is on its own track now. Move it, trim it or change it without the picture.');
    }
  };

  const placeTitle = (now: Timeline, text: TitleText) => {
    const spot = titleSpotRef.current;
    const length = getLength(now);
    const start = Math.min(spot?.start ?? writtenAtRef.current ?? player?.getTime() ?? 0, Math.max(0, length - toTicks(1)));
    return addTitle(now, text, start, length > 0 ? Math.min(toTicks(4), Math.max(toTicks(1), length - start)) : undefined, getTitlePlace(text, now.shape), spot?.trackId);
  };
  const openWriter = (what: 'new' | 'edit') => {
    player?.pause();
    writtenAtRef.current = player?.getTime() ?? 0;
    setIsWriting(what);
  };
  /** The preview shows the words while someone writes them, and the video only changes when they're done. */
  const showDraft = (text: TitleText): Place => {
    const now = timelineRef.current;
    const { timeline: draft, newId } = isWriting === 'edit' && selected ? { timeline: updateClip(now, selected.id, { text }), newId: selected.id } : placeTitle(now, text);
    const clip = draft.clips.find(({ id }) => id === newId)!;
    const time = player?.getTime() ?? 0;
    if (time < clip.start || time >= clip.start + clip.duration) {
      player?.seek(clip.start + Math.min(clip.duration / 2, toTicks(1)));
    }
    // One that comes in softly could not be read where it starts
    player?.setTimeline(updateClip(draft, clip.id, { fadeIn: 0, fadeOut: 0 }));
    return holdAt(clip, player?.getTime() ?? clip.start).place ?? getTitlePlace(text, now.shape);
  };
  const closeTitle = () => {
    titleSpotRef.current = null;
    setIsWriting(null);
    player?.setTimeline(timelineRef.current);
    player?.seek(writtenAtRef.current ?? 0);
    writtenAtRef.current = null;
  };
  const writeTitle = async (text: TitleText) => {
    const isChange = isWriting === 'edit';
    setIsWriting(null);
    await loadTitleFonts(text);
    if (isChange && selected) {
      update(selected, { text });
    } else {
      const spot = titleSpotRef.current;
      const result = placeTitle(timelineRef.current, text);
      change(() => result.timeline);
      onSelect(result.newId);
      if (spot) {
        player?.seek(spot.start);
      }
    }
    titleSpotRef.current = null;
    writtenAtRef.current = null;
  };

  const openStyles = () => {
    player?.pause();
    setIsStyling(true);
  };

  const closeTrays = () => {
    setTray(null);
    color.closeTray();
    captions.closeTray();
    titles.close();
    improve.closeTray();
    menu.closeTray();
    options.onCompare(false);
  };

  const applyStyled = ({ timeline: styled, unused }: StyledVideo) => {
    noteStep('used a style');
    setIsStyling(false);
    change(() => styled);
    player?.seek(0);
    onMessage(unused > 0 ? t(isPro ? 'Your video is ready. {count} clips at the end were too many for the song.' : "Your video is ready. {count} clips didn't fit and stay in Media.", { count: unused }) : 'Your video is ready. Press play, and change anything you like.');
    onResult();
  };

  /** Exact values, for the tools that have them. */
  const showClipValues = (parts: readonly ValuePart[]) => (
    <AtRedLine clip={selected} isPlaying={options.isPlaying} getTime={options.getTime} subscribeTime={options.subscribeTime}>
      {(held, time) => (
        <Inspector
          timeline={timeline}
          clip={held}
          time={time}
          getTime={options.getTime}
          onSeek={(to) => player?.seek(to)}
          onMove={chooseMove}
          zoomFrames={zoomFrames}
          media={selected && byId[selected.mediaId]}
          isMain={selected?.trackId === VIDEO_TRACK_ID}
          onChange={change}
          onDone={endStep}
          onEditTitle={editTitle}
          onBehind={options.onBehind && startBehind}
          isFollowingAway={options.isFollowingAway}
          onKeep={options.onObject && ((clip) => chooseObject(clip, 'keep'))}
          color={color}
          improve={improve}
          onSeparate={separate}
          onPickPart={openPart}
          onAddEffect={effects.effectTool.onClick}
          speeds={speeds}
          onBeatRamp={beatRamp ? matchRamp : undefined}
          onMoment={chooseMoment}
          onMomentDone={finishMoment}
          getCanvas={options.getCanvas}
          parts={parts}
          gradeValues={menu.gradeValues}
        />
      )}
    </AtRedLine>
  );
  /** An effect over a part of the video has its own values, and nothing else that a clip has. */
  const showValues = (parts: readonly ValuePart[]) => effects.effectValues ?? showClipValues(parts);

  /** A song in several pieces gets its new point only where the red line is. */
  const changeVolume = (clip: Clip, volume: number): Partial<Clip> => {
    const time = options.getTime();
    const isElsewhere = clip.id !== selected?.id && (time < clip.start || time >= clip.start + clip.duration);
    return clip.keys?.volume && isElsewhere ? {} : changeAt(clip, time, { volume: volume === 1 ? undefined : volume });
  };

  const hearClip = (): boolean => {
    const clip = getVoice();
    if (!clip || !byId[clip.mediaId]?.hasSound) {
      onMessage('This clip has no sound.');
      return false;
    }
    if (clip.ramp) {
      onMessage('While its speed changes, a clip has no sound of its own.');
      return false;
    }
    onSelect(clip.id);
    // A clip whose sound was turned all the way down wouldn't be heard
    update(clip, { isHeard: clip.isHeard ? undefined : true, ...(!clip.isHeard && { hasSpeedSound: getSpeed(clip) === 1 ? undefined : true, volume: clip.volume === 0 ? undefined : clip.volume }) });
    onMessage(clip.isHeard ? 'This clip sounds like the others again.' : 'The song gets quieter while this clip plays.');
    return true;
  };
  /** Turns it on, and shows how loud the song stays. The values beside the video have both already. */
  const openHeard = () => {
    if (options.hasValues || !song) {
      hearClip();
    } else if (voice?.isHeard || hearClip()) {
      openTray('under');
    }
  };

  const { isPro } = options;
  const hiddenTools = useStore($hiddenTools);
  /** Without the ones someone turned off. */
  const withoutHidden = <T extends Tool>(items: T[]): T[] => items.filter(({ label }) => !hiddenTools.includes(label));
  const reset = (clip: Clip) => {
    change((current) => resetClip(current, clip.id));
    onMessage(clip.camera?.id ? 'This clip is back to normal. Its cuts and its base LUT stayed. Undo brings your changes back.' : 'This clip is back to normal. Its cuts stayed. Undo brings your changes back.');
  };
  const splitTool: Tool = { label: 'Split', icon: SquareSplitHorizontal, onClick: options.onSplit, isDisabled: isEmpty };
  const deleteTool: Tool = { label: 'Delete', icon: Trash2, onClick: options.onDelete, isRed: true };
  const duplicateTool: Tool = { label: 'Duplicate', icon: Copy, onClick: options.onDuplicate };
  const volumeTool: Tool = { label: 'Volume', icon: Volume2, onClick: () => openTray('volume'), isShown: isPart('sound') };
  const fadesTool: Tool = { label: 'Fades', icon: Moon, onClick: () => openTray('fades'), isDisabled: isEmpty, isShown: isPart('fades') };
  const shapeTool: HintedTool = { label: 'Shape', icon: RectangleVertical, hint: 'Landscape or portrait', onClick: () => openTray('shape') };
  const hearTool: Tool = { label: 'Hear this clip', icon: Ear, isOn: voice?.isHeard === true, onClick: openHeard };

  const moreTool: HintedTool = { label: 'More', icon: Ellipsis, onClick: () => setIsMoreOpen(true) };
  const usedStyle = findUsedStyle(timeline, VIDEO_STYLES);

  const blockTool: Tool = { label: 'Effect', icon: WandSparkles, onClick: () => openTray('effect'), isShown: isPart('effect') };

  /** The simple mode: a few tools that say what they do, and the rest in More. */
  const getSimpleTools = (): { main: HintedTool[]; more: HintedTool[] } => {
    if (options.selectedCount > 1) {
      return { main: [duplicateTool, deleteTool], more: [] };
    }
    if (captions.line) {
      return { main: captions.lineTools, more: [] };
    }
    if (!selected) {
      return {
        main: [
          { label: 'Style', icon: Sparkles, hint: usedStyle?.name ?? 'Puts your clips together', onClick: openStyles, isDisabled: isEmpty },
          { label: 'Song', icon: Music, hint: song ? song.name.replace(/\.[^.]+$/, '') : 'Add music', onClick: () => (songClip ? onSelect(songClip.id) : options.onAddSong()) },
          { label: 'Title', icon: Type, hint: 'Add words on the video', onClick: () => openWriter('new'), isDisabled: isEmpty, onDrag: options.onDragTitle },
          ...(captions.isShown ? [{ ...captions.tool, hint: 'Write what people say' }] : []),
          { ...moreTool, hint: 'Effects, voice, sort clips', isDisabled: isEmpty },
        ],
        more: [
          shapeTool,
          effects.effectTool,
          { label: 'Voice', icon: Mic, hint: 'Talk while your video plays', onClick: options.onRecord },
          { label: 'Sort clips', icon: ArrowDownWideNarrow, hint: 'By date, by name or reversed', onClick: () => setIsSorting(true), isDisabled: getVideoClips(timeline).length < 2 },
        ],
      };
    }
    if (effects.block) {
      return { main: [{ ...blockTool, hint: 'Another one, stronger or softer' }, { ...duplicateTool, hint: 'Another one like it' }, deleteTool], more: [] };
    }
    if (selected.text) {
      return {
        main: [
          { label: 'Edit words', icon: Pencil, hint: 'Write it on the video', onClick: editTitle },
          ...titles.lookTools,
          { label: 'Movement', icon: Route, hint: 'How it comes in and moves', onClick: () => openTray('move') },
          ...behindTools,
          { ...splitTool, hint: 'Cut it at the red line' },
          { ...duplicateTool, hint: 'Another one like it' },
          deleteTool,
        ],
        more: [],
      };
    }
    if (isHeardOnly(selected)) {
      const isSong = kindOf(selected) === 'music';
      return {
        main: [
          { ...volumeTool, hint: 'Louder or quieter' },
          ...(isSong
            ? [
                { label: 'Choose the part', icon: ListMusic, hint: 'Where the song begins', onClick: openPart },
                { label: 'Make it shorter', icon: Scissors, hint: 'Ends well with your video', onClick: () => setIsShortening(true) },
                { label: 'Change song', icon: Music, hint: 'Another one instead', onClick: options.onChangeSong },
              ]
            : []),
          deleteTool,
        ],
        more: [],
      };
    }
    const isVideo = kindOf(selected) === 'video';
    const hasSound = byId[selected.mediaId]?.hasSound === true && !selected.isFrozen;
    return {
      main: [
        { ...splitTool, hint: 'Cut it at the red line' },
        ...(hasSound ? [{ ...volumeTool, hint: 'Louder or quieter' }] : []),
        ...(isVideo ? [{ label: selected.isFrozen ? 'Length' : 'Speed', icon: Gauge, hint: selected.isFrozen ? 'How long it stays' : 'Slower, faster or backwards', onClick: () => openTray('speed') }] : []),
        deleteTool,
        moreTool,
      ],
      more: [
        ...(captions.isShown && hasSound && selected.trackId === VIDEO_TRACK_ID ? [{ ...captions.tool, hint: 'Write what people say' }] : []),
        { label: 'Position', icon: Move, hint: 'Move or zoom the picture', onClick: () => openTray('place') },
        ...(selected.trackId === VIDEO_TRACK_ID ? [{ label: 'Transition', icon: Blend, hint: 'How it follows the clip before', onClick: () => openTray('blend'), isDisabled: getVideoClips(timeline).length < 2 }] : []),
        { label: 'Reset', icon: RotateCcw, hint: 'Back to how it was filmed', onClick: () => reset(selected), isDisabled: resetClip(timeline, selected.id) === timeline },
      ],
    };
  };
  const allSimple = getSimpleTools();
  const simple = { main: withoutHidden(allSimple.main), more: withoutHidden(allSimple.more) };
  /** Next to the video there's room for all of a clip's tools. */
  const simpleTools = options.hasList && selected ? [...simple.main.filter((tool) => tool !== moreTool && tool !== deleteTool), ...simple.more, ...(simple.main.includes(deleteTool) ? [deleteTool] : [])] : simple.main;

  const isVideo = kindOf(selected) === 'video';
  const hasSound = selected !== undefined && byId[selected.mediaId]?.hasSound === true && !selected.isFrozen;
  const isMain = selected?.trackId === VIDEO_TRACK_ID;
  const steadyTool: Tool = { ...improve.steadyTool, label: 'Stabilize' };
  const sortTool: HintedTool = { label: 'Sort clips', icon: ArrowDownWideNarrow, hint: 'By date, by name or reversed', onClick: () => setIsSorting(true), isDisabled: getVideoClips(timeline).length < 2 };
  const wholeGroups: WorkGroup[] = [
    {
      name: 'Add',
      tools: [
        { label: 'Title', icon: Type, onClick: () => openWriter('new'), isDisabled: isEmpty, onDrag: options.onDragTitle },
        ...(titles.lineTool ? [titles.lineTool] : []),
        { label: 'Song', icon: Music, onClick: options.onAddSong },
        { label: 'Voice', icon: Mic, onClick: options.onRecord },
        ...(captions.isShown ? [captions.tool] : []),
        { label: 'On top', icon: Layers, onClick: options.onAddLayer, isDisabled: isEmpty },
      ],
    },
    {
      name: 'Cut',
      tools: [
        { label: 'Quick Pick', icon: Zap, onClick: options.onQuickPick, isDisabled: !options.hasVideos },
        { label: 'Tap your cuts', icon: Drum, onClick: options.onTapCuts, isDisabled: isEmpty || !song },
        silenceTool,
        sortTool,
        shapeTool,
        { label: 'Preview plays', icon: MonitorPlay, onClick: () => openTray('preview') },
      ],
    },
    { name: 'Effects', tools: [{ label: 'Styles', icon: Sparkles, onClick: openStyles }, { ...effects.effectTool, label: 'Effect', name: 'Effects' }, fadesTool, steadyTool] },
    {
      name: 'Sound',
      tools: [
        ...(songClip
          ? [
              {
                label: 'Song volume',
                icon: Volume2,
                onClick: () => {
                  onSelect(songClip.id);
                  showTray('volume');
                },
              },
            ]
          : []),
        {
          label: videoTrack?.isMuted ? 'Turn clips on' : 'Mute clips',
          name: 'Mute clips',
          icon: VolumeX,
          isOn: videoTrack?.isMuted === true,
          isDisabled: isEmpty,
          onClick: () => change((current) => updateTrack(current, VIDEO_TRACK_ID, { isMuted: !videoTrack?.isMuted })),
        },
      ],
    },
  ];
  /** In the order people work: the cut, the picture and then the sound. The values on the right have the same order. */
  const clipGroups: WorkGroup[] = !target
    ? []
    : [
        {
          name: 'Cut',
          tools: [
            duplicateTool,
            ...(isVideo
              ? [
                  { label: target.isFrozen ? 'Length' : 'Speed', name: 'Speed', icon: Gauge, onClick: () => openTray('speed'), isShown: isPart(target.isFrozen ? 'freeze' : 'speed') },
                  { label: 'Freeze', icon: Snowflake, onClick: options.onFreeze },
                ]
              : []),
            ...(isMain ? [{ label: 'Transition', icon: Blend, onClick: () => openTray('blend'), isDisabled: getVideoClips(timeline).length < 2, isShown: isPart('transition') }] : []),
            ...(isVideo ? [{ label: 'Other moment', icon: GalleryHorizontal, onClick: () => openTray('moment'), isShown: isPart('moment') }] : []),
            { label: 'Reset', icon: RotateCcw, onClick: () => reset(target), isDisabled: resetClip(timeline, target.id) === timeline },
          ],
        },
        {
          name: 'Move',
          tools: [
            { label: 'Position', icon: Move, onClick: () => openTray('place'), isShown: isPart('position') || isPart('place') },
            { label: 'Crop', icon: Crop, onClick: () => openTray('crop'), isShown: isPart('crop') },
            { label: 'Zoom', icon: ZoomIn, onClick: () => openTray('zoom'), isShown: isPart('zoom') },
            { label: 'Movement', icon: Route, onClick: () => openTray('move'), isShown: isPart('movement') },
            ...(isVideo ? [{ ...steadyTool, ...(options.hasValues && { onClick: () => shownPart.show(['steady']) }), isShown: isPart('steady') }] : []),
          ],
        },
        {
          name: 'Effects',
          tools: [
            { ...fadesTool, label: 'Opacity and fades' },
            { label: 'Blur', icon: Droplets, onClick: () => openTray('blur'), isShown: isPart('blur') },
            ...(isMain ? [{ label: 'Effect', name: 'Effects', icon: WandSparkles, onClick: () => openTray('effect'), isShown: isPart('effect') }] : []),
          ],
        },
        ...(hasSound
          ? [{ name: 'Sound', tools: [volumeTool, ...(captions.isShown && isMain ? [captions.tool] : []), improve.voiceTool, hearTool, silenceTool, { label: 'Separate sound', icon: Unlink, onClick: separate }, alignTool] }]
          : []),
      ];

  /** What can be done with titles, songs, sounds and effects. Clips and the whole video have groups. */
  const getEditTools = (): Tool[] => {
    if (options.selectedCount > 1) {
      return [duplicateTool, alignTool, deleteTool];
    }
    if (captions.line) {
      return captions.lineTools;
    }
    if (effects.block) {
      return [blockTool, duplicateTool, deleteTool];
    }
    if (selected?.text) {
      return [
        { label: 'Edit words', icon: Pencil, onClick: editTitle, isShown: isPart('title') },
        ...titles.lookTools,
        ...behindTools,
        { label: 'Place', icon: SlidersHorizontal, onClick: () => openTray('exact'), isShown: isPart('place') },
        { label: 'Blur', icon: Droplets, onClick: () => openTray('blur'), isShown: isPart('blur') },
        { label: 'Movement', icon: Route, onClick: () => openTray('move'), isShown: isPart('movement') },
        ...titles.templateTools,
        splitTool,
        duplicateTool,
        deleteTool,
      ];
    }
    if (selected && isHeardOnly(selected)) {
      const isSong = kindOf(selected) === 'music';
      return [
        splitTool,
        deleteTool,
        duplicateTool,
        ...(isSong
          ? [
              { label: 'Choose the part', icon: ListMusic, onClick: openPart },
              { label: 'Make it shorter', icon: Scissors, onClick: () => setIsShortening(true) },
              { label: 'Tap your cuts', icon: Drum, onClick: options.onTapCuts, isDisabled: isEmpty || !song },
            ]
          : []),
        volumeTool,
        ...(isSong ? [] : [improve.voiceTool, hearTool]),
        alignTool,
        fadesTool,
      ];
    }
    return [];
  };

  /** These are for where the values don't show next to the video. */
  const showColor = (part: ColorPart | 'wheels' | 'curves') => {
    if (part === 'wheels' || part === 'curves' || (hasValues && (target || part === 'graph'))) {
      shownPart.show([part]);
    } else {
      openTray(part);
    }
  };
  /** Someone taps the color first, and nothing is added without one. */
  const changeColor = (tap?: PartTap, isPart = false) => {
    const clip = target ?? getVideoClipAt(timeline, player?.getTime() ?? 0);
    if (!clip) {
      return;
    }
    const camera = getCamera(timeline, clip, byId[clip.mediaId]?.log);
    onSelect(clip.id);
    $colorPick.set({
      timeline: showBefore(timeline, clip.id, null, camera),
      clip,
      at: tap,
      onPick: (from) => {
        const stepId = createId();
        change((current) => addSwap(current, clip.id, stepId, from, camera));
        noteStep('changed the colors');
        $chosenStep.set(stepId);
        if (!isPart) {
          showColor('steps');
        }
      },
    });
  };
  /** A new color for only one thing, from the color it has where someone taps. */
  const pickThingColor = (clip: Clip, only: StepArea, tap?: PartTap) => {
    const camera = getCamera(timeline, clip, byId[clip.mediaId]?.log);
    const old = clip.steps?.find((step) => step.kind === 'swap' && isSameThing(step.only, only));
    const id = createId();
    $colorPick.set({
      timeline: showBefore(timeline, clip.id, old?.id ?? null, camera),
      clip,
      at: tap,
      onPick: (from) => change((current) => changeThingStep(current, clip.id, only, { id, kind: 'swap' }, { swap: { ...getInsideSwap(from), ...(old?.swap?.to && { to: old.swap.to }) } })),
    });
  };
  const changeThing = (tap?: PartTap) => {
    const clip = target ?? getVideoClipAt(timeline, player?.getTime() ?? 0);
    if (clip) {
      if (!options.isFollowingAway && !tap) {
        showColor('steps');
      }
      chooseObject(clip, 'color', tap);
    }
  };
  const selectClip = (): Clip | undefined => {
    const clip = getTarget() ?? getVideoClips(timeline)[0];
    if (!clip) {
      onMessage('Add a clip first.');
      return undefined;
    }
    onSelect(clip.id);
    const time = player?.getTime() ?? 0;
    if (time < clip.start || time >= clip.start + clip.duration) {
      player?.seek(clip.start + Math.min(clip.duration / 2, toTicks(0.5)));
    }
    return clip;
  };
  const menu = useWorkMenu({
    isPro,
    page,
    timeline,
    byId,
    target,
    isOther: options.selectedCount > 1 || captions.line !== undefined || (selected !== undefined && !target),
    hasBar: options.hasValues,
    hasWideColor,
    splitTool,
    deleteTool,
    editGroups: { whole: wholeGroups, clip: clipGroups },
    color,
    getCanvas: options.getCanvas,
    getTime: options.getTime,
    subscribeTime: options.subscribeTime,
    isPlaying: options.isPlaying,
    change,
    endStep,
    onClip: selectClip,
    onSelect,
    onSeek: (time) => player?.seek(time),
    onTab: setTab,
    closeTrays,
    onColorPart: showColor,
    onThing: options.onObject && changeThing,
    onKeep: options.onObject || target?.keep ? openKeep : undefined,
    onColor: changeColor,
    onThingColor: pickThingColor,
    onBehind: options.onBehind && ((title, tap) => {
      $firstTap.set(tap);
      setBehindId(title.id);
      onSelect(title.id);
    }),
    isFollowingAway: options.isFollowingAway,
  });
  const tools: Record<ToolPage, Tool[]> = {
    media: [],
    edit: page !== 'edit' ? [] : isPro ? getEditTools() : simpleTools,
    color: isPro ? [] : color.simpleTools,
  };
  const getSelectedName = (clip: Clip): string => {
    if (clip.text) {
      return 'This title';
    }
    if (isEffectBlock(clip)) {
      return 'This effect';
    }
    return kindOf(clip) === 'music' ? 'This song' : clip.isSound ? 'This sound' : 'This clip';
  };
  // Colors of a title or a song don't exist, so there it's about the whole video
  const heading = page === 'color' ? (target ? 'This clip' : 'Whole video') : options.selectedCount > 1 ? t('{count} clips selected', { count: options.selectedCount }) : captions.line ? 'This caption' : selected ? getSelectedName(selected) : 'Your video';

  const placeTray = (clip: Clip) => (
    <AtRedLine clip={clip} isPlaying={options.isPlaying} getTime={options.getTime} subscribeTime={options.subscribeTime}>
      {(held) => (
        <PlaceTray
          clip={held}
          onChange={(changes, group) => change((current) => changeClip(current, clip.id, (now) => changeAt(now, options.getTime(), changes)), group)}
          onDone={endStep}
          moves={clip.place && <MoveChips isRow clip={clip} onChange={(move) => chooseMove(clip, move)} />}
        />
      )}
    </AtRedLine>
  );

  const rowTrays: Record<RowTray, () => { title: string; content: ReactNode } | null | undefined | false> = {
    shape: () => ({
      title: t('Shape'),
      content: (
        <Chips<Shape>
          isRow
          label={t('Shape')}
          items={union(OFFERED_SHAPES, [timeline.shape]).map((value) => ({ value, name: t(SHAPE_NAMES[value]) }))}
          value={timeline.shape}
          onChange={(shape) => shape !== timeline.shape && change((current) => setShape(current, shape))}
        />
      ),
    }),
    under: () => ({
      title: t('Hear this clip'),
      content: (
        <div className="space-y-3">
          <Chips<string> isRow label={t('Hear this clip')} items={[{ value: 'no', name: t('Like the others') }, { value: 'yes', name: t('Hear this clip') }]} value="yes" onChange={(value) => value === 'no' && hearClip()} />
          <Slider label={t('How loud the song stays')} value={timeline.songUnder ?? UNDER_VOICE} min={0} max={1} step={0.01} usual={UNDER_VOICE} format={toPercent} onChange={(songUnder) => change((current) => ({ ...current, songUnder }), 'song-under')} onDone={endStep} />
        </div>
      ),
    }),
    length: () =>
      target?.isFrozen && {
        title: t('Freeze'),
        content: (
          <Chips<number>
            isRow
            label={t('How long it stays')}
            items={FREEZE_SECONDS.map((value) => ({ value, name: t('{count} s', { count: value }) }))}
            value={toSeconds(target.duration)}
            onChange={(seconds) => change((current) => trimEnd(current, target.id, target.start + toTicks(seconds), NO_END))}
          />
        ),
      },
    place: () => target && { title: t('Position'), content: placeTray(target) },
    move: () =>
      selected?.text && {
        title: t('Movement'),
        content: (
          <div className="flex items-center gap-4 overflow-x-auto [scrollbar-width:none]">
            <div className="shrink-0">
              <MoveChips isRow clip={selected} onChange={(move) => chooseMove(selected, move)} />
            </div>
          </div>
        ),
      },
    speed: () =>
      target && {
        title: t('Speed'),
        content: (
          <div className="space-y-2">
            <div className={TRAY_ROW}>
              <div className="min-w-0 flex-1">
                <Chips<number | null> isRow label={t('Speed')} items={speeds} value={target.ramp ? null : getSpeed(target)} onChange={(value) => value !== null && change((current) => setSpeed(current, target.id, value))} />
              </div>
              <Button variant={target.isReversed ? 'primary-cta' : 'secondary-cta'} className="h-9 shrink-0 px-3" aria-pressed={target.isReversed === true} onClick={() => change((current) => setReversed(current, target.id, !target.isReversed))}>
                <Rewind />
                {t('Backwards')}
              </Button>
              {changesSound(target) && !target.ramp && canSoundAt(getSpeed(target)) && byId[target.mediaId]?.hasSound && (
                <Button variant={target.hasSpeedSound ? 'primary-cta' : 'secondary-cta'} className="h-9 shrink-0 px-3" aria-pressed={target.hasSpeedSound === true} aria-label={t('Keep sound')} title={t('Keep sound')} onClick={() => update(target, { hasSpeedSound: target.hasSpeedSound ? undefined : true })}>
                  {target.hasSpeedSound ? <Volume2 /> : <VolumeX />}
                  <span className="max-sm:hidden">{t('Keep sound')}</span>
                </Button>
              )}
            </div>
            <div className="flex items-center gap-3">
              <p className="shrink-0 text-xs font-semibold text-slate-600 dark:text-slate-400">{t('Speed ramps')}</p>
              <div className="min-w-0 flex-1">
                <RampChips isRow clip={target} onChange={(ramp) => chooseRamp(target, ramp)} />
              </div>
            </div>
          </div>
        ),
      },
    zoom: () =>
      target && {
        title: t('Zoom'),
        content: (
          <Chips<ZoomKind>
            isRow
            label={t('Zoom')}
            items={(Object.keys(ZOOMS) as ZoomKind[]).map((value) => ({ value, name: t(ZOOM_NAMES[value]) }))}
            value={getZoomKind(target.zoom)}
            onChange={(kind) => update(target, { zoom: ZOOMS[kind] })}
          />
        ),
      },
    blend: () =>
      target &&
      target.trackId === VIDEO_TRACK_ID && {
        title: t('Transition from the clip before'),
        content: (
          <div className={TRAY_ROW}>
            <div className="min-w-0 flex-1">
              <TransitionChips
                isRow
                clip={target}
                onChange={(changes) => {
                  update(target, changes);
                  showCut({ ...target, ...changes });
                }}
              />
            </div>
            {target.dissolve !== undefined && getVideoClips(timeline).length > 2 && (
              <Button
                variant="secondary-cta"
                className="h-9 shrink-0 px-3"
                onClick={() => {
                  change((current) => setEveryTransition(current, target));
                  onMessage('Every cut has this transition now. Undo takes it back.');
                }}
              >
                {t('Every cut')}
              </Button>
            )}
          </div>
        ),
      },
    fades: () => ({
      title: t('Fades'),
      content: (
        <Chips<string>
          isRow
          label={t('Fades')}
          items={[
            { value: 'none', name: t('None') },
            { value: 'in', name: t('At the start') },
            { value: 'out', name: t('At the end') },
            { value: 'both', name: t('Both') },
          ]}
          value={timeline.fadeIn ? (timeline.fadeOut ? 'both' : 'in') : timeline.fadeOut ? 'out' : 'none'}
          onChange={(value) =>
            change((current) => ({ ...current, fadeIn: value === 'in' || value === 'both' ? toTicks(1) : undefined, fadeOut: value === 'out' || value === 'both' ? toTicks(1.5) : undefined }))
          }
        />
      ),
    }),
    volume: () => {
      if (!selected || selected.text) {
        return null;
      }
      // A song that was made shorter is several pieces, which people hear as one
      const ids = kindOf(selected) === 'music' ? getSongPieces(timeline, selected.id).map(({ id }) => id) : [selected.id];
      return {
        title: t('Volume'),
        content: (
          <Slider
            label={byId[selected.mediaId]?.name.replace(/\.[^.]+$/, '') ?? t('Volume')}
            value={holdAt(selected, player?.getTime() ?? 0).volume ?? 1}
            min={0}
            max={4}
            step={0.01}
            usual={1}
            format={toPercent}
            onChange={(volume) => change((current) => ids.reduce((result, id) => changeClip(result, id, (now) => changeVolume(now, volume)), current), 'volume')}
            onDone={endStep}
          />
        ),
      };
    },
  };

  /** Another clip can be selected while something is open that it doesn't have. */
  const canShow = (name: Tray): boolean => {
    if (effects.block) {
      return name === 'effect';
    }
    const isVideo = target !== undefined && kindOf(target) === 'video';
    switch (name) {
      case 'under':
        return voice?.isHeard === true;
      case 'preview':
      case 'fades':
      case 'shape':
        return true;
      case 'move':
        return selected !== undefined && !isHeardOnly(selected);
      case 'exact':
        return selected?.text !== undefined;
      case 'volume':
        return selected !== undefined && !selected.text;
      case 'length':
        return target?.isFrozen === true;
      case 'speed':
        return isVideo && !target.isFrozen;
      case 'moment':
        return isVideo;
      case 'keep':
        return target?.trackId === VIDEO_TRACK_ID && target.keep !== undefined;
      case 'blend':
      case 'effect':
        return target?.trackId === VIDEO_TRACK_ID;
      default:
        return target !== undefined;
    }
  };
  const isRowTray = (name: Tray): name is RowTray => name in rowTrays;
  const getParts = (name: ValueTray): ValuePart[] => {
    return name === 'place' ? ['position', 'place'] : [VALUE_TRAYS[name].part];
  };
  const getOpened = () => {
    if (!tray || !canShow(tray) || (hasValues && !isAlwaysHere(tray))) {
      return null;
    }
    // A clip that is silent at its speed has no other values for its sound
    const isSilent = tray === 'volume' && selected && changesSound(selected) && !selected.hasSpeedSound;
    if (isRowTray(tray) && (!isPro || isSilent || isAlwaysHere(tray))) {
      return rowTrays[tray]();
    }
    const isWholeFade = tray === 'fades' && !selected;
    const ready = ((tray === 'zoom' && !zoomFrames.isOpen) || isWholeFade) && rowTrays[tray]();
    const hasNoOpacity = tray === 'fades' && (!selected || isHeardOnly(selected));
    return {
      title: t(hasNoOpacity ? 'Fades' : VALUE_TRAYS[tray].title),
      content: (
        <div data-tool-values>
          {ready && ready.content}
          {showValues(isWholeFade ? ['video-fades'] : getParts(tray))}
        </div>
      ),
    };
  };
  const opened = getOpened();
  const activeTray: ToolTray | null = opened ? { ...opened, onClose: () => setTray(null) } : page === 'color' ? (color.tray ?? menu.tray) : page === 'edit' ? (captions.tray ?? (improve.tray && { ...improve.tray, title: t('Stabilize') })) : null;

  const written = isWriting === 'edit' ? (selected?.text ?? null) : null;
  const templateRow = isWriting === 'new' && (
    <TemplateRow
      projectId={options.projectId}
      onUse={(template) => {
        const spot = titleSpotRef.current;
        closeTitle();
        void titles.useTemplate(template, spot);
      }}
    />
  );
  const dialogs = (
    <>
      {color.dialogs}
      {captions.dialogs}
      {improve.dialogs}
      {alignDialog}
      {silenceDialog}
      {effects.effectDialog}
      {titles.dialogs}
      {isWriting &&
        (options.writesOnVideo ? (
          <TitleWriter text={written} picture={options.getCanvas()} onSave={(text) => void writeTitle(text)} onClose={closeTitle}>
            {templateRow}
          </TitleWriter>
        ) : (
          <TextStage text={written} ratio={SHAPE_RATIOS[timeline.shape]} usedFonts={getUsedFonts(timeline)} getCanvas={options.getCanvas} onDraft={showDraft} onSave={(text) => void writeTitle(text)} onClose={closeTitle}>
            {templateRow}
          </TextStage>
        ))}
      {isMoreOpen && simple.more.length > 0 && (
        <EditorDialog title={t(selected ? 'More for this clip' : 'More')} description={t(selected ? 'What fewer videos need.' : 'More to put on your video.')} onClose={() => setIsMoreOpen(false)}>
          <ToolList
            tools={simple.more.map((tool) => ({
              ...tool,
              onClick: () => {
                setIsMoreOpen(false);
                tool.onClick();
              },
            }))}
          />
        </EditorDialog>
      )}
      {isSorting && (
        <EditorDialog title={t('Sort clips')} description={t('Your cuts stay the way they are.')} onClose={() => setIsSorting(false)}>
          <ToolList
            tools={SORT_TOOLS.map(({ order, ...tool }) => ({
              ...tool,
              onClick: () => {
                setIsSorting(false);
                change((current) => sortClips(current, order, byId));
                endStep();
              },
            }))}
          />
        </EditorDialog>
      )}
      {isStyling && (
        <StyleDialog
          timeline={timeline}
          byId={byId}
          isSimple={!isPro}
          isListening={timeline.clips.some((clip) => kindOf(clip) === 'music' && !byId[clip.mediaId]?.beats)}
          onApply={applyStyled}
          onClose={() => setIsStyling(false)}
        />
      )}
      {isShortening && songClip && song && getOpen(song.id) && (
        <ShortenDialog
          timeline={timeline}
          songId={songClip.id}
          song={song}
          open={getOpen(song.id)!}
          onTry={(next) => change(() => next, 'shorten')}
          onListen={(time) => {
            player?.seek(Math.max(0, time - toTicks(3)));
            void player?.play();
          }}
          onDone={() => {
            player?.pause();
            endStep();
            setIsShortening(false);
            onSelect(null);
          }}
          onCancel={(isTried) => {
            player?.pause();
            endStep();
            setIsShortening(false);
            // Only when something was tried
            if (isTried) {
              undo();
            }
          }}
        />
      )}
      {isPickingPart && songClip && song && (
        <SongPartDialog
          timeline={timeline}
          songClip={songClip}
          song={song}
          isPlaying={options.isPlaying}
          onTry={(next) => change(() => next, 'song-part')}
          onListen={(next) => {
            // It would stop again when the change gets there by itself
            player?.setTimeline(next);
            player?.seek(songClip.start);
            void player?.play();
          }}
          onPause={() => player?.pause()}
          onDone={() => {
            player?.pause();
            endStep();
            setIsPickingPart(false);
          }}
          onCancel={() => {
            player?.pause();
            endStep();
            setIsPickingPart(false);
            if (partBeforeRef.current && partBeforeRef.current !== timeline) {
              undo();
            }
          }}
        />
      )}
    </>
  );

  return {
    page,
    setTab: (next: ToolPage) => {
      closeTrays();
      setTab(next);
    },
    heading,
    /** Back to what can be added, when something is selected. */
    onClear: options.selectedCount > 0 || captions.line
      ? () => {
          closeTrays();
          onSelect(null);
        }
      : null,
    tools: withoutHidden(tools[page]),
    /** Also the ones that are turned off or in More. */
    allTools: menu.allTools ?? (page === 'edit' && !isPro ? [...allSimple.main, ...allSimple.more] : tools[page]),
    tray: activeTray,
    /** The groups of tools in the pro mode, instead of the row of tools. */
    menu: activeTray ? null : menu.panel,
    /** What is open, to open it again the next time. */
    trayName: hasValues && (target || !color.trayName) ? (shownPart.part ?? undefined) : opened ? (tray ?? undefined) : page === 'color' ? color.trayName : undefined,
    dialogs,
    captions,
    onValuesScroll: shownPart.onScroll,
    isPart: menu.isPart,
    showPart: (part: ValuePart) => {
      // What was tapped has its values in the menu already
      if (part !== 'steps' || !menu.isPart) {
        shownPart.show([part]);
      }
    },
    chooseMoment,
    finishMoment,
    hasWideColor,
    values: !hasValues ? null : hasWideColor && !target ? menu.wholeValues : showValues(getShownParts(VALUE_PAGES[page === 'color' ? 'color' : 'edit'], selected, hiddenTools).filter((part) => part !== 'keep' || selected?.keep || menu.isPart)),
    openLength: () => {
      setTab('edit');
      showTray('length');
    },
    editTitle,
    addTitle: () => openWriter('new'),
    addTitleAt: (spot: TitleSpot) => {
      player?.pause();
      titleSpotRef.current = spot;
      openWriter('new');
    },
    /** Lies over the preview while someone chooses the frames of a zoom, or a part of the picture. */
    zoomFrames: zoomFrames.onVideo ?? (activeTray ? null : menu.overlay),
    /** What to do with a path, while someone should draw one. */
    onPath: pathId ? drawPath : null,
    cancelPath: () => setPathId(null),
    color,
  };
};
