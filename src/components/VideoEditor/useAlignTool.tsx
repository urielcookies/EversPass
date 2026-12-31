import { useState } from 'react';
import { sortBy } from 'lodash-es';
import { AudioLines } from 'lucide-react';
import { canAlign } from '@/lib/videoEditor/alignClips';
import type { OpenMedia } from '@/lib/videoEditor/media';
import type { Player } from '@/lib/videoEditor/player';
import type { Media, Timeline } from '@/lib/videoEditor/types';
import AlignDialog from './AlignDialog';
import type { Tool } from './controls';
import type { ChangeTimeline } from './useTimelineHistory';

interface AlignToolOptions {
  timeline: Timeline;
  selectedIds: string[];
  byId: Record<string, Media | undefined>;
  getOpen: (id: string) => OpenMedia | undefined;
  player: Player | null;
  change: ChangeTimeline;
  onWorkingChange: (isWorking: boolean) => void;
  onMessage: (message: string) => void;
}

/** Lines up clips and recordings of the same moment. */
export const useAlignTool = ({ timeline, selectedIds, byId, getOpen, player, change, onWorkingChange, onMessage }: AlignToolOptions) => {
  const [isOpen, setIsOpen] = useState(false);
  const clips = sortBy(
    timeline.clips.filter((clip) => canAlign(clip, byId)),
    'start',
  );
  const alignTool: Tool = {
    label: 'Auto align',
    icon: AudioLines,
    onClick: () => {
      if (clips.length < 2) {
        onMessage('Add another recording of the same moment first, like one from a microphone or a second phone.');
        return;
      }
      player?.pause();
      setIsOpen(true);
    },
  };
  const alignDialog = isOpen && <AlignDialog timeline={timeline} clips={clips} selectedIds={selectedIds} byId={byId} getOpen={getOpen} onChange={change} onWorkingChange={onWorkingChange} onClose={() => setIsOpen(false)} />;
  return { alignTool, alignDialog };
};
