import { useState, type ReactNode } from 'react';
import { AudioLines, Copy, Drum, Ear, Film, Gauge, Layers, Moon, Pencil, Scissors, SquareSplitHorizontal, Trash2, Type, Volume2, VolumeX, Blend, ZoomIn, Zap } from 'lucide-react';
import { usePageText } from '@/i18n/usePageText';
import { noteStep } from '@/lib/report/lastSteps';
import type { Player } from '@/lib/videoEditor/player';
import { getTitlePlace } from '@/lib/videoEditor/layerBox';
import { loadTitleFonts } from '@/lib/videoEditor/titles';
import { getSongPieces } from '@/lib/videoEditor/songCuts';
import type { StyledVideo } from '@/lib/videoEditor/styles';
import { addTitle, getLength, getSpeed, getTrack, getVideoClipAt, getVideoClips, setSpeed, SPEEDS, updateClip, updateTrack, VIDEO_TRACK_ID } from '@/lib/videoEditor/timeline';
import type { OpenMedia } from '@/lib/videoEditor/media';
import { toSeconds, toTicks, type Clip, type Media, type Timeline, type TitleText } from '@/lib/videoEditor/types';
import { Chips, Slider, toPercent, type Tool } from './controls';
import ShortenDialog from './ShortenDialog';
import StyleDialog from './StyleDialog';
import TitleDialog from './TitleDialog';
import type { ToolTab, ToolTray } from './ToolTabs';
import { useCaptionTools } from './useCaptionTools';
import { useColorTools } from './useColorTools';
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
  onAddAudio: () => void;
  onAddLayer: () => void;
  onSplit: () => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onQuickPick: () => void;
  onBeat: () => void;
  hasVideos: boolean;
  /** Files are still being read or added. */
  isBusy: boolean;
  isComparing: boolean;
  onCompare: (isComparing: boolean) => void;
}

type Tray = 'speed' | 'zoom' | 'blend' | 'fades' | 'volume';
type ZoomKind = 'none' | 'closer' | 'away' | 'quick';

const ZOOMS: Record<ZoomKind, Clip['zoom']> = {
  none: undefined,
  closer: { from: 1, to: 1.12 },
  away: { from: 1.12, to: 1 },
  quick: { from: 1.18, to: 1, over: toTicks(0.35) },
};
const ZOOM_NAMES: Record<ZoomKind, string> = { none: 'None', closer: 'Slowly closer', away: 'Slowly away', quick: 'Quick' };
const getZoomKind = (zoom: Clip['zoom']): ZoomKind => (!zoom || zoom.from === zoom.to ? 'none' : zoom.over ? 'quick' : zoom.to > zoom.from ? 'closer' : 'away');

/** The tools for titles, looks, speed, sound and everything else that changes clips, with their dialogs. */
export const useEditTools = (options: EditToolsOptions) => {
  const { timeline, byId, selected, player, getOpen, change, endStep, undo, onSelect, onMessage, onResult } = options;
  const { t } = usePageText();
  const [tab, setTab] = useState<ToolTab>('cut');
  const [tray, setTray] = useState<Tray | null>(null);
  const [isStyling, setIsStyling] = useState(false);
  const [isWriting, setIsWriting] = useState<'new' | 'edit' | null>(null);
  const [isShortening, setIsShortening] = useState(false);

  const isEmpty = getVideoClips(timeline).length === 0;
  const kindOf = (clip: Clip | undefined) => clip && byId[clip.mediaId]?.kind;
  /** What a tool changes: the selected clip, or the one that shows. */
  const getTarget = (): Clip | undefined => (selected && !selected.text && kindOf(selected) !== 'music' ? selected : getVideoClipAt(timeline, player?.getTime() ?? 0));
  const target = selected && !selected.text && kindOf(selected) !== 'music' ? selected : undefined;
  const songClip = selected && kindOf(selected) === 'music' ? selected : timeline.clips.find((clip) => kindOf(clip) === 'music');
  const song = songClip && byId[songClip.mediaId];
  const videoTrack = getTrack(timeline, VIDEO_TRACK_ID);
  const captions = useCaptionTools({ timeline, name: options.name, byId, getOpen, player, isPro: options.isPro, change, endStep, onMessage });
  const color = useColorTools({
    timeline,
    byId,
    getOpen,
    target,
    getShown: () => getVideoClipAt(timeline, player?.getTime() ?? 0),
    change,
    endStep,
    onMessage,
    isBusy: options.isBusy,
    isComparing: options.isComparing,
    onCompare: options.onCompare,
  });

  const improve = useImproveTools({ timeline, byId, getOpen, target, getTarget, player, keep: options.improve, onWorkingChange: options.onWorkingChange, change, endStep, onSelect, onMessage });

  const openTray = (next: Tray) => {
    const clip = next === 'volume' ? (selected && !selected.text ? selected : (songClip ?? getTarget())) : getTarget();
    if (next !== 'fades' && !clip) {
      onMessage('Move the red line over a clip first.');
      return;
    }
    if (next === 'speed' && kindOf(clip) === 'picture') {
      onMessage('Photos have no speed. Drag an edge to change how long it stays.');
      return;
    }
    if (clip && next !== 'fades') {
      onSelect(clip.id);
    }
    setTray(next);
  };

  const update = (clip: Clip, changes: Parameters<typeof updateClip>[2], group: string | null = null) => change((current) => updateClip(current, clip.id, changes), group);

  const writeTitle = async (text: TitleText) => {
    setIsWriting(null);
    await loadTitleFonts(text.design);
    if (isWriting === 'edit' && selected) {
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

  const tools: Record<ToolTab, Tool[]> = {
    cut: [
      { label: 'Add clips', icon: Film, onClick: options.onAddClips },
      { label: 'Split', icon: SquareSplitHorizontal, onClick: options.onSplit, isDisabled: isEmpty },
      { label: 'Delete', icon: Trash2, onClick: options.onDelete, isDisabled: !selected, isRed: true },
      { label: 'Quick Pick', icon: Zap, onClick: options.onQuickPick, isDisabled: !options.hasVideos },
      { label: 'Beat', icon: Drum, onClick: options.onBeat, isDisabled: isEmpty },
      { label: 'Speed', icon: Gauge, onClick: () => openTray('speed'), isDisabled: isEmpty },
      improve.steadyTool,
      { label: 'Zoom', icon: ZoomIn, onClick: () => openTray('zoom'), isDisabled: isEmpty },
      { label: 'Blend', icon: Blend, onClick: () => openTray('blend'), isDisabled: isEmpty },
      { label: 'Fades', icon: Moon, onClick: () => openTray('fades'), isDisabled: isEmpty },
      { label: 'On top', icon: Layers, onClick: options.onAddLayer, isDisabled: isEmpty },
      { label: 'Duplicate', icon: Copy, onClick: options.onDuplicate, isDisabled: !selected },
    ],
    text: [
      { label: 'Add a title', icon: Type, onClick: () => setIsWriting('new'), isDisabled: isEmpty },
      ...(captions.isShown ? [captions.tool] : []),
      { label: 'Edit', icon: Pencil, onClick: () => setIsWriting('edit'), isDisabled: !selected?.text },
      { label: 'Duplicate', icon: Copy, onClick: options.onDuplicate, isDisabled: !selected?.text },
      { label: 'Delete', icon: Trash2, onClick: options.onDelete, isDisabled: !selected?.text, isRed: true },
    ],
    look: color.tools,
    adjust: [],
    sound: [
      { label: 'Add audio', icon: AudioLines, onClick: options.onAddAudio },
      { label: 'Volume', icon: Volume2, onClick: () => openTray('volume'), isDisabled: timeline.clips.length === 0 },
      {
        label: 'Hear this clip',
        icon: Ear,
        isOn: target?.isHeard === true,
        isDisabled: isEmpty,
        onClick: () => {
          const clip = getTarget();
          if (!clip || !byId[clip.mediaId]?.hasSound) {
            onMessage('This clip has no sound.');
            return;
          }
          onSelect(clip.id);
          update(clip, { isHeard: clip.isHeard ? undefined : true });
          onMessage(clip.isHeard ? 'This clip sounds like the others again.' : 'The song gets quieter while this clip plays.');
        },
      },
      improve.voiceTool,
      { label: 'Make it shorter', icon: Scissors, onClick: () => setIsShortening(true), isDisabled: !song },
      {
        label: videoTrack?.isMuted ? 'Turn clips on' : 'Mute clips',
        icon: VolumeX,
        isOn: videoTrack?.isMuted === true,
        isDisabled: isEmpty,
        onClick: () => change((current) => updateTrack(current, VIDEO_TRACK_ID, { isMuted: !videoTrack?.isMuted })),
      },
      { label: 'Delete', icon: Trash2, onClick: options.onDelete, isDisabled: kindOf(selected) !== 'music', isRed: true },
    ],
  };

  const trays: Record<Tray, () => { title: string; content: ReactNode } | null | undefined> = {
    speed: () =>
      target && {
        title: t('Speed'),
        content: <Chips<number> isRow label={t('Speed')} items={SPEEDS.map((value) => ({ value, name: `${value}x` }))} value={getSpeed(target)} onChange={(value) => change((current) => setSpeed(current, target.id, value))} />,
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
      target && {
        title: t('Blend with the clip before'),
        content: (
          <Chips<number>
            isRow
            label={t('Blend with the clip before')}
            items={[
              { value: 0, name: t('Hard cut') },
              { value: 0.3, name: t('Short') },
              { value: 0.6, name: t('Soft') },
              { value: 1, name: t('Long') },
            ]}
            value={Math.round(toSeconds(target.dissolve ?? 0) * 10) / 10}
            onChange={(seconds) => update(target, { dissolve: toTicks(seconds) || undefined })}
          />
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
    editTitle: () => setIsWriting('edit'),
    openShorten: () => setIsShortening(true),
    hasSong: song !== undefined,
    color,
    captions,
    improve,
  };
};
