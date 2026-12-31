import { useEffect, useState, type ReactNode } from 'react';
import { ArrowLeftRight, Scan } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { getFramePair, getFrameTime, makeFrameMove, showWhole, type FramePair, type FrameSide } from '@/lib/videoEditor/frameMove';
import { LARGEST_VIEW } from '@/lib/videoEditor/framing';
import { hasMovePoints } from '@/lib/videoEditor/moves';
import type { Player } from '@/lib/videoEditor/player';
import { VIDEO_TRACK_ID } from '@/lib/videoEditor/timeline';
import { SHAPE_RATIOS, type Clip, type Media, type Timeline } from '@/lib/videoEditor/types';
import { Chips, Slider, toPercent } from './controls';
import ZoomFrames, { FRAME_NAMES } from './ZoomFrames';

interface ZoomFramesOptions {
  timeline: Timeline;
  clip: Clip | undefined;
  media: Media | undefined;
  player: Player | null;
  /** Whether the zoom tool of the selected clip is open. */
  isShown: boolean;
  /** Changes the clip and plays it. */
  onSave: (clip: Clip, getChange: (now: Clip) => Partial<Clip>) => void;
}

/** Its last button would be below the edge of the panel. */
const showAll = (panel: HTMLElement | null) => panel?.scrollIntoView({ block: 'nearest' });

/** What shows while the frames are open: the picture of the clip as a whole. */
const WholePicture = ({ timeline, clip, side, player, children }: { timeline: Timeline; clip: Clip; side: FrameSide; player: Player | null; children: ReactNode }) => {
  useEffect(() => {
    player?.peek(showWhole(clip), getFrameTime(timeline, clip, side));
  }, [clip, player, side, timeline]);
  useEffect(() => () => player?.peek(null), [player]);
  return children;
};

/** A zoom from one part of the picture to another. */
export const useZoomFrames = ({ timeline, clip, media, player, isShown, onSave }: ZoomFramesOptions) => {
  const { t } = usePageText();
  const [draft, setDraft] = useState<{ id: string; side: FrameSide; pair: FramePair } | null>(null);
  const isOpen = draft !== null && isShown && clip?.id === draft.id;
  const isGone = draft !== null && !isOpen;
  useEffect(() => {
    if (isGone) {
      setDraft(null);
    }
  }, [isGone]);

  // What stays in place already decides where the picture is
  if (!clip || !media || clip.trackId !== VIDEO_TRACK_ID || clip.keep || !(media.width > 0 && media.height > 0)) {
    return { isOpen: false, panel: null, onVideo: null };
  }
  const [picture, ratio] = [media.width / media.height, SHAPE_RATIOS[timeline.shape]];
  const close = () => setDraft(null);
  const open = () => {
    player?.pause();
    setDraft({ id: clip.id, side: 'end', pair: getFramePair(clip, picture, ratio) });
  };
  if (!isOpen) {
    return {
      isOpen,
      onVideo: null,
      panel: (
        <Button variant="secondary-cta" className="h-10 w-full" onClick={open}>
          <Scan />
          {t('From one frame to another')}
        </Button>
      ),
    };
  }

  const { side, pair } = draft;
  const setSide = (next: FrameSide) => setDraft((current) => current && { ...current, side: next });
  const setView = (name: FrameSide, view: FramePair[FrameSide]) => setDraft((current) => current && { ...current, pair: { ...current.pair, [name]: view } });
  const save = () => {
    close();
    onSave(clip, (now) => makeFrameMove(now, pair, picture, ratio));
  };
  return {
    isOpen,
    onVideo: (
      <WholePicture timeline={timeline} clip={clip} side={side} player={player}>
        <ZoomFrames pair={pair} side={side} fit={clip.fit} picture={picture} ratio={ratio} onSide={setSide} onChange={setView} onCancel={close} />
      </WholePicture>
    ),
    panel: (
      <div ref={showAll} data-frames-panel className="scroll-my-3 space-y-3">
        <p className="text-xs text-slate-600 dark:text-slate-400">{t('Drag the two frames on the video. The clip moves softly from one to the other.')}</p>
        <div className="flex items-center justify-between gap-2">
          <Chips<FrameSide> label={t('Frame')} items={(['start', 'end'] as const).map((value) => ({ value, name: t(FRAME_NAMES[value]) }))} value={side} onChange={setSide} />
          <Button variant="ghost" className="h-9 px-2.5" onClick={() => setDraft({ ...draft, pair: { start: pair.end, end: pair.start } })}>
            <ArrowLeftRight />
            {t('Swap')}
          </Button>
        </div>
        <Slider label={t('Zoom')} value={pair[side].size} min={1} max={LARGEST_VIEW} step={0.01} usual={1} format={toPercent} onChange={(size) => setView(side, { ...pair[side], size })} onDone={() => undefined} />
        {(clip.zoom || hasMovePoints(clip)) && <p className="text-xs text-slate-600 dark:text-slate-400">{t('This replaces the zoom and movement this clip has now.')}</p>}
        <div className="grid grid-cols-2 gap-1.5">
          <Button variant="secondary-cta" className="h-10" onClick={close}>
            {t('Cancel')}
          </Button>
          <Button variant="primary-cta" className="h-10" onClick={save}>
            {t('Done')}
          </Button>
        </div>
      </div>
    ),
  };
};
