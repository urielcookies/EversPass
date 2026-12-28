import { useRef, useState, type ReactNode } from 'react';
import { ArrowDownWideNarrow, AudioLines, Blend, Copy, Drum, Ear, Film, GalleryHorizontal, Gauge, Images, Layers, ListMusic, Mic, Moon, Move, Pencil, Rewind, Route, Scissors, Snowflake, SquareSplitHorizontal, Sticker, Trash2, Type, Unlink, WandSparkles, Volume2, VolumeX, Zap, ZoomIn } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { noteStep } from '@/lib/report/lastSteps';
import type { Player } from '@/lib/videoEditor/player';
import { getLayerSize, getTitlePlace } from '@/lib/videoEditor/layerBox';
import { loadTitleFonts } from '@/lib/videoEditor/titles';
import { getSongPieces } from '@/lib/videoEditor/songCuts';
import { UNDER_VOICE } from '@/lib/videoEditor/levels';
import { canSoundAt } from '@/lib/videoEditor/stretch';
import type { StyledVideo } from '@/lib/videoEditor/styles';
import { changeAt, followPath, makeMove } from '@/lib/videoEditor/moves';
import { addTitle, changeClip, changesSound, getLength, getSpan, getSpeed, getTrack, getVideoClipAt, getVideoClips, NO_END, setMoment, setReversed, setSpeed, takeOutSound, trimEnd, updateClip, updateTrack, VIDEO_TRACK_ID } from '@/lib/videoEditor/timeline';
import type { OpenMedia } from '@/lib/videoEditor/media';
import { SHAPE_RATIOS, toSeconds, toTicks, type Clip, type Media, type MoveId, type StickerLoop, type Timeline, type TitleText } from '@/lib/videoEditor/types';
import { Chips, Slider, toPercent, type Tool } from './controls';
import ShortenDialog from './ShortenDialog';
import SongPartDialog from './SongPartDialog';
import StickerDialog from './StickerDialog';
import StyleDialog from './StyleDialog';
import TitleDialog from './TitleDialog';
import type { ToolTab, ToolTray } from './ToolTabs';
import { useCaptionTools } from './useCaptionTools';
import { useColorTools } from './useColorTools';
import { AtRedLine, LoopChips, MoveChips } from './MoveTools';
import { EffectChips, PAN_ZOOM, setEveryTransition, TransitionChips } from './MotionChips';
import MomentPicker from './MomentPicker';
import PlaceTray from './PlaceTray';
import { useSpeeds } from './useSpeeds';
import { useImproveTools } from './useImproveTools';
import type { ChangeTimeline } from './useTimelineHistory';

interface EditToolsOptions {
  timeline: Timeline;
  name: string;
  isPro: boolean;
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
  onAddClips: () => void;
  /** Opens the list of files, which the pro mode has instead of adding right away. */
  onMedia: () => void;
  onAddAudio: () => void;
  onRecord: () => void;
  onAddLayer: () => void;
  onSplit: () => void;
  onFreeze: () => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onQuickPick: () => void;
  onBeat: () => void;
  hasVideos: boolean;
  isPlaying: boolean;
  /** Files are still being read or added. */
  getTime: () => number;
  subscribeTime: (onTime: (time: number) => void) => () => void;
  isBusy: boolean;
  isComparing: boolean;
  onCompare: (isComparing: boolean) => void;
}

type Tray = 'length' | 'move' | 'moment' | 'under' | 'place' | 'speed' | 'zoom' | 'blend' | 'effect' | 'fades' | 'volume';
type ZoomKind = 'none' | 'closer' | 'away' | 'quick' | 'left' | 'right';

const ZOOMS: Record<ZoomKind, Clip['zoom']> = {
  none: undefined,
  closer: { from: 1, to: 1.12 },
  away: { from: 1.12, to: 1 },
  quick: { from: 1.18, to: 1, over: toTicks(0.35) },
  left: { from: PAN_ZOOM, to: PAN_ZOOM, across: -1 },
  right: { from: PAN_ZOOM, to: PAN_ZOOM, across: 1 },
};
const FREEZE_SECONDS = [0.5, 1, 2, 3, 5, 8];
const ZOOM_NAMES: Record<ZoomKind, string> = { none: 'None', closer: 'Slowly closer', away: 'Slowly away', quick: 'Quick', left: 'To the left', right: 'To the right' };
const getZoomKind = (zoom: Clip['zoom']): ZoomKind => (zoom?.across ? (zoom.across > 0 ? 'right' : 'left') : !zoom || zoom.from === zoom.to ? 'none' : zoom.over ? 'quick' : zoom.to > zoom.from ? 'closer' : 'away');

/** The tools for titles, looks, speed, sound and everything else that changes clips, with their dialogs. */
export const useEditTools = (options: EditToolsOptions) => {
  const { timeline, byId, selected, player, getOpen, change, endStep, undo, onSelect, onMessage, onResult } = options;
  const { t } = usePageText();
  const [tab, setTab] = useState<ToolTab>('cut');
  const [tray, setTray] = useState<Tray | null>(null);
  const [isStyling, setIsStyling] = useState(false);
  const [isWriting, setIsWriting] = useState<'new' | 'edit' | null>(null);
  const [isSticking, setIsSticking] = useState<'new' | 'edit' | null>(null);
  const [isShortening, setIsShortening] = useState(false);
  /** The clip that goes along a path which is drawn right now. */
  const [pathId, setPathId] = useState<string | null>(null);
  const [isPickingPart, setIsPickingPart] = useState(false);

  const isEmpty = getVideoClips(timeline).length === 0;
  const kindOf = (clip: Clip | undefined) => clip && (clip.isSound ? 'sound' : byId[clip.mediaId]?.kind);
  const isHeardOnly = (clip: Clip) => kindOf(clip) === 'music' || kindOf(clip) === 'sound';
  /** What a tool changes: the selected clip, or the one that shows. */
  const getTarget = (): Clip | undefined => (selected && !selected.text && !isHeardOnly(selected) ? selected : getVideoClipAt(timeline, player?.getTime() ?? 0));
  const target = selected && !selected.text && !isHeardOnly(selected) ? selected : undefined;
  /** Clips, voices and the sound that was taken out of a clip, but not songs. */
  const voice = kindOf(selected) === 'sound' ? selected : target;
  const getVoice = (): Clip | undefined => voice ?? getTarget();
  const speeds = useSpeeds(timeline, target, getOpen);
  const songClip = selected && kindOf(selected) === 'music' ? selected : timeline.clips.find((clip) => kindOf(clip) === 'music');
  const song = songClip && byId[songClip.mediaId];
  const videoTrack = getTrack(timeline, VIDEO_TRACK_ID);
  const captions = useCaptionTools({ timeline, name: options.name, byId, getOpen, player, isPro: options.isPro, change, endStep, onMessage });
  const color = useColorTools({
    timeline,
    byId,
    target,
    getShown: () => getVideoClipAt(timeline, player?.getTime() ?? 0),
    change,
    endStep,
    onMessage,
    isPro: options.isPro,
    isBusy: options.isBusy,
    isComparing: options.isComparing,
    onCompare: options.onCompare,
  });

  const improve = useImproveTools({ timeline, byId, getOpen, target, voice, getVoice, player, keep: options.improve, onWorkingChange: options.onWorkingChange, change, endStep, onSelect, onMessage });

  const openTray = (next: Tray) => {
    const clip = next === 'volume' ? (selected && !selected.text ? selected : (songClip ?? getTarget())) : getTarget();
    if (next !== 'fades' && next !== 'under' && !clip) {
      onMessage('Move the red line over a clip first.');
      return;
    }
    if (next === 'blend' && clip && getVideoClips(timeline)[0]?.id === clip.id) {
      // Nothing comes before the first clip, so people mean the cut after it
      const second = getVideoClips(timeline)[1];
      if (second) {
        onSelect(second.id);
        player?.seek(second.start);
        setTray(next);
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
      setTray('length');
      return;
    }
    if (clip && next !== 'fades' && next !== 'under') {
      onSelect(clip.id);
      const time = player?.getTime() ?? 0;
      // Nobody can judge a change on a clip that isn't on the screen
      if (next !== 'volume' && (time < clip.start || time >= clip.start + clip.duration)) {
        player?.seek(clip.start + Math.min(clip.duration / 2, toTicks(0.5)));
      }
    }
    setTray(next);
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
  const editTitle = () => (selected?.text?.sticker ? setIsSticking('edit') : setIsWriting('edit'));
  const setLoop = ({ id }: Clip, loop: StickerLoop | null) => {
    const clip = timeline.clips.find((current) => current.id === id);
    if (clip?.text) {
      const { text } = clip;
      showMove(clip, () => ({ text: { ...text, loop: loop ?? undefined } }));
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

  const writeTitle = async (text: TitleText) => {
    const isChange = isWriting === 'edit' || isSticking === 'edit';
    setIsWriting(null);
    setIsSticking(null);
    if (!text.sticker) {
      await loadTitleFonts(text.design);
    }
    if (isChange && selected) {
      update(selected, { text });
    } else {
      const length = getLength(timeline);
      const start = Math.min(player?.getTime() ?? 0, Math.max(0, length - toTicks(1)));
      const result = addTitle(timeline, text, start, length > 0 ? Math.min(toTicks(4), Math.max(toTicks(1), length - start)) : undefined, getTitlePlace(text, timeline.shape));
      change(() => result.timeline);
      onSelect(result.newId);
    }
  };

  const applyStyled = ({ timeline: styled, unused }: StyledVideo) => {
    noteStep('used a style');
    setIsStyling(false);
    change(() => styled);
    player?.seek(0);
    onMessage(unused > 0 ? t('Your video is ready. {count} clips at the end were too many for the song.', { count: unused }) : 'Your video is ready. Press play, and change anything you like.');
    onResult();
  };

  const mediaTool: Tool = { label: 'Media', icon: Images, onClick: options.onMedia };
  const tools: Record<ToolTab, Tool[]> = {
    cut: [
      options.isPro ? mediaTool : { label: 'Add clips', icon: Film, onClick: options.onAddClips },
      { label: 'Split', icon: SquareSplitHorizontal, onClick: options.onSplit, isDisabled: isEmpty },
      { label: 'Freeze', icon: Snowflake, onClick: options.onFreeze, isDisabled: isEmpty },
      { label: 'Delete', icon: Trash2, onClick: options.onDelete, isDisabled: !selected, isRed: true },
      { label: 'Quick Pick', icon: Zap, onClick: options.onQuickPick, isDisabled: !options.hasVideos },
      { label: 'Beat', icon: Drum, onClick: options.onBeat, isDisabled: isEmpty },
      { label: 'Position', icon: Move, onClick: () => openTray('place'), isDisabled: isEmpty },
      { label: 'Other moment', icon: GalleryHorizontal, onClick: () => openTray('moment'), isDisabled: isEmpty },
      { label: 'Speed', icon: Gauge, onClick: () => openTray('speed'), isDisabled: isEmpty },
      improve.steadyTool,
      { label: 'Zoom', icon: ZoomIn, onClick: () => openTray('zoom'), isDisabled: isEmpty },
      { label: 'Transition', icon: Blend, onClick: () => openTray('blend'), isDisabled: getVideoClips(timeline).length < 2 },
      { label: 'Effects', icon: WandSparkles, onClick: () => openTray('effect'), isDisabled: isEmpty },
      { label: 'Fades', icon: Moon, onClick: () => openTray('fades'), isDisabled: isEmpty },
      { label: 'On top', icon: Layers, onClick: options.onAddLayer, isDisabled: isEmpty },
      { label: 'Duplicate', icon: Copy, onClick: options.onDuplicate, isDisabled: !selected },
    ],
    text: [
      { label: 'Add a title', icon: Type, onClick: () => setIsWriting('new'), isDisabled: isEmpty },
      { label: 'Stickers', icon: Sticker, onClick: () => setIsSticking('new'), isDisabled: isEmpty },
      ...(captions.isShown ? [captions.tool] : []),
      { label: 'Edit', icon: Pencil, onClick: editTitle, isDisabled: !selected?.text },
      { label: 'Movement', icon: Route, onClick: () => setTray('move'), isDisabled: !selected?.text },
      { label: 'Duplicate', icon: Copy, onClick: options.onDuplicate, isDisabled: !selected?.text },
      { label: 'Delete', icon: Trash2, onClick: options.onDelete, isDisabled: !selected?.text, isRed: true },
    ],
    look: color.tools,
    adjust: [],
    sound: [
      options.isPro ? mediaTool : { label: 'Add audio', icon: AudioLines, onClick: options.onAddAudio },
      { label: 'Record your voice', icon: Mic, onClick: options.onRecord },
      { label: 'Volume', icon: Volume2, onClick: () => openTray('volume'), isDisabled: timeline.clips.length === 0 },
      {
        label: 'Hear this clip',
        icon: Ear,
        isOn: voice?.isHeard === true,
        isDisabled: isEmpty,
        onClick: () => {
          const clip = getVoice();
          if (!clip || !byId[clip.mediaId]?.hasSound) {
            onMessage('This clip has no sound.');
            return;
          }
          onSelect(clip.id);
          // A clip whose sound was turned all the way down wouldn't be heard
          update(clip, { isHeard: clip.isHeard ? undefined : true, ...(!clip.isHeard && { hasSpeedSound: getSpeed(clip) === 1 ? undefined : true, volume: clip.volume === 0 ? undefined : clip.volume }) });
          onMessage(clip.isHeard ? 'This clip sounds like the others again.' : 'The song gets quieter while this clip plays.');
        },
      },
      ...(song && timeline.clips.some(({ isHeard }) => isHeard) ? [{ label: 'Song under it', icon: ArrowDownWideNarrow, onClick: () => openTray('under') }] : []),
      improve.voiceTool,
      { label: 'Separate sound', icon: Unlink, onClick: separate, isDisabled: isEmpty },
      { label: 'Choose the part', icon: ListMusic, onClick: openPart, isDisabled: !song },
      { label: 'Make it shorter', icon: Scissors, onClick: () => setIsShortening(true), isDisabled: !song },
      {
        label: videoTrack?.isMuted ? 'Turn clips on' : 'Mute clips',
        icon: VolumeX,
        isOn: videoTrack?.isMuted === true,
        isDisabled: isEmpty,
        onClick: () => change((current) => updateTrack(current, VIDEO_TRACK_ID, { isMuted: !videoTrack?.isMuted })),
      },
      { label: 'Delete', icon: Trash2, onClick: options.onDelete, isDisabled: !selected || !isHeardOnly(selected), isRed: true },
    ],
  };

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

  const trays: Record<Tray, () => { title: string; content: ReactNode } | null | undefined | false> = {
    under: () => ({
      title: t('Song under it'),
      content: <Slider label={t('How loud the song stays')} value={timeline.songUnder ?? UNDER_VOICE} min={0} max={1} step={0.01} usual={UNDER_VOICE} format={toPercent} onChange={(songUnder) => change((current) => ({ ...current, songUnder }), 'song-under')} onDone={endStep} />,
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
    moment: () => {
      const file = target && byId[target.mediaId];
      return (
        target &&
        file && {
          title: t('Other moment'),
          content: <MomentPicker clip={target} media={file} onChange={(offset) => chooseMoment(target, offset)} onDone={finishMoment} />,
        }
      );
    },
    place: () => target && { title: t('Position'), content: placeTray(target) },
    move: () =>
      selected?.text && {
        title: t('Movement'),
        content: (
          <div className="flex items-center gap-4 overflow-x-auto [scrollbar-width:none]">
            {selected.text.sticker && (
              <div className="shrink-0">
                <LoopChips isRow clip={selected} onChange={(loop) => setLoop(selected, loop)} />
              </div>
            )}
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
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <Chips<number> isRow label={t('Speed')} items={speeds} value={getSpeed(target)} onChange={(value) => change((current) => setSpeed(current, target.id, value))} />
            </div>
            <Button variant={target.isReversed ? 'primary-cta' : 'secondary-cta'} className="h-9 shrink-0 px-3" aria-pressed={target.isReversed === true} onClick={() => change((current) => setReversed(current, target.id, !target.isReversed))}>
              <Rewind />
              {t('Backwards')}
            </Button>
            {changesSound(target) && canSoundAt(getSpeed(target)) && byId[target.mediaId]?.hasSound && (
              <Button variant={target.hasSpeedSound ? 'primary-cta' : 'secondary-cta'} className="h-9 shrink-0 px-3" aria-pressed={target.hasSpeedSound === true} aria-label={t('Keep sound')} title={t('Keep sound')} onClick={() => update(target, { hasSpeedSound: target.hasSpeedSound ? undefined : true })}>
                {target.hasSpeedSound ? <Volume2 /> : <VolumeX />}
                <span className="max-sm:hidden">{t('Keep sound')}</span>
              </Button>
            )}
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
          <div className="flex items-center gap-2">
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
    effect: () =>
      target &&
      target.trackId === VIDEO_TRACK_ID && {
        title: t('Effects'),
        content: (
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <EffectChips isRow clip={target} onChange={(changes) => update(target, changes)} />
            </div>
            {target.effect && (
              <input
                type="range"
                aria-label={t('Strength')}
                min={0.05}
                max={1}
                step={0.01}
                value={target.effect.strength}
                onChange={(event) => target.effect && update(target, { effect: { ...target.effect, strength: Number(event.target.value) } }, `effect-${target.id}`)}
                onPointerUp={endStep}
                onKeyUp={endStep}
                className="h-9 w-24 shrink-0 cursor-pointer accent-sky-600 dark:accent-sky-300 sm:w-40"
              />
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
            value={selected.volume ?? 1}
            min={0}
            max={2}
            step={0.01}
            usual={1}
            format={toPercent}
            onChange={(volume) => change((current) => ids.reduce((result, id) => updateClip(result, id, { volume: volume === 1 ? undefined : volume }), current), 'volume')}
            onDone={endStep}
          />
        ),
      };
    },
  };

  const opened = tray && trays[tray]();
  const activeTray: ToolTray | null = opened ? { ...opened, onClose: () => setTray(null) } : tab === 'look' ? color.tray : tab === 'text' ? captions.tray : tab === 'cut' ? improve.tray : null;

  const dialogs = (
    <>
      {color.dialogs}
      {captions.dialogs}
      {improve.dialogs}
      {isSticking && <StickerDialog text={isSticking === 'edit' ? (selected?.text ?? null) : null} onChoose={(text) => void writeTitle(text)} onClose={() => setIsSticking(null)} />}
      {isWriting && <TitleDialog text={isWriting === 'edit' ? (selected?.text ?? null) : null} onSave={(text) => void writeTitle(text)} onClose={() => setIsWriting(null)} />}
      {isStyling && (
        <StyleDialog
          timeline={timeline}
          byId={byId}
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
          onCancel={() => {
            player?.pause();
            endStep();
            setIsShortening(false);
            // Only when something was tried
            if (getSongPieces(timeline, songClip.id).some(({ tail }) => tail)) {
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
    tab,
    setTab: (next: ToolTab) => {
      setTray(null);
      color.closeTray();
      captions.closeTray();
      improve.closeTray();
      options.onCompare(false);
      if (next === 'adjust' && !selected) {
        onSelect(getTarget()?.id ?? null);
      }
      if (next === 'adjust' && selected && ((player?.getTime() ?? 0) < selected.start || (player?.getTime() ?? 0) >= selected.start + selected.duration)) {
        player?.seek(selected.start + Math.min(selected.duration / 2, toTicks(0.5)));
      }
      setTab(next);
    },
    tools: tools[tab],
    tray: activeTray,
    dialogs,
    openStyles: () => {
      player?.pause();
      setIsStyling(true);
    },
    openTitle: () => setIsWriting('new'),
    openLength: () => {
      setTab('cut');
      setTray('length');
    },
    openStickers: () => setIsSticking('new'),
    editTitle,
    setLoop,
    openShorten: () => setIsShortening(true),
    openPart,
    separate,
    speeds,
    chooseMove,
    /** What to do with a path, while someone should draw one. */
    onPath: pathId ? drawPath : null,
    cancelPath: () => setPathId(null),
    chooseMoment,
    finishMoment,
    hasSong: song !== undefined,
    color,
    captions,
    improve,
  };
};
