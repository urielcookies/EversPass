import { useState } from 'react';
import { ScissorsLineDashed } from 'lucide-react';
import { usePageText } from '@/i18n/usePageText';
import { noteStep } from '@/lib/report/lastSteps';
import type { OpenMedia } from '@/lib/videoEditor/media';
import type { Player } from '@/lib/videoEditor/player';
import { getPartsLength, getSoundFiles, hasOwnSound } from '@/lib/videoEditor/silences';
import { getTrack, getVideoClips, VIDEO_TRACK_ID } from '@/lib/videoEditor/timeline';
import type { Clip, Media, Timeline } from '@/lib/videoEditor/types';
import type { Tool } from './controls';
import { formatDuration } from './formatTime';
import SilenceDialog from './SilenceDialog';
import type { ChangeTimeline } from './useTimelineHistory';

interface SilenceToolOptions {
  timeline: Timeline;
  selected: Clip | undefined;
  byId: Record<string, Media | undefined>;
  player: Player | null;
  getOpen: (mediaId: string) => OpenMedia | undefined;
  change: ChangeTimeline;
  onSelect: (id: string | null) => void;
  onMessage: (message: string) => void;
}

/** Takes the quiet parts out of a video. */
export const useSilenceTool = ({ timeline, selected, byId, player, getOpen, change, onSelect, onMessage }: SilenceToolOptions) => {
  const { t } = usePageText();
  const [isOpen, setIsOpen] = useState(false);
  const silenceTool: Tool = {
    label: 'Cut silences',
    icon: ScissorsLineDashed,
    isDisabled: getVideoClips(timeline).length === 0,
    onClick: () => {
      if (getTrack(timeline, VIDEO_TRACK_ID)?.isLocked) {
        onMessage('That track is locked.');
        return;
      }
      if (!hasOwnSound(timeline, byId) && getSoundFiles(timeline, byId).length === 0) {
        onMessage('There is nothing to listen to in this video.');
        return;
      }
      player?.pause();
      setIsOpen(true);
    },
  };
  const silenceDialog = isOpen && (
    <SilenceDialog
      timeline={timeline}
      byId={byId}
      getOpen={getOpen}
      clip={selected?.trackId === VIDEO_TRACK_ID && byId[selected.mediaId]?.hasSound ? selected : undefined}
      startFile={selected?.mediaId}
      onCut={(next, parts) => {
        noteStep('cut silences');
        setIsOpen(false);
        // What was selected can be in several pieces now
        onSelect(null);
        change(() => next);
        onMessage(t('The quiet parts are gone, and the video is {time} shorter. Undo puts them back.', { time: formatDuration(getPartsLength(parts)) }));
      }}
      onClose={() => setIsOpen(false)}
    />
  );
  return { silenceTool, silenceDialog };
};
