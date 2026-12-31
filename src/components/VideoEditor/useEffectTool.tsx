import { useEffect, useRef, useState } from 'react';
import { WandSparkles } from 'lucide-react';
import { noteStep } from '@/lib/report/lastSteps';
import { USUAL_STRENGTH } from '@/lib/videoEditor/effects';
import type { Player } from '@/lib/videoEditor/player';
import { addEffect, getEnd, getVideoClips, isEffectBlock, updateClip } from '@/lib/videoEditor/timeline';
import type { Clip, EffectId, Timeline } from '@/lib/videoEditor/types';
import { EffectDialog, EffectValues } from './EffectBlock';
import type { HintedTool } from './ToolTabs';
import type { ChangeTimeline } from './useTimelineHistory';

interface EffectToolOptions {
  timeline: Timeline;
  selected: Clip | undefined;
  player: Player | null;
  isPlaying: boolean;
  subscribeTime: (onTime: (time: number) => void) => () => void;
  change: ChangeTimeline;
  endStep: () => void;
  onSelect: (id: string | null) => void;
}

/** Effects that only cover a part of the video, as blocks on the timeline. */
export const useEffectTool = ({ timeline, selected, player, isPlaying, subscribeTime, change, endStep, onSelect }: EffectToolOptions) => {
  const [isOpen, setIsOpen] = useState(false);
  const stopWatchingRef = useRef<(() => void) | null>(null);
  const stopWatching = () => {
    stopWatchingRef.current?.();
    stopWatchingRef.current = null;
  };
  // Someone who stops the video, or plays on from another place, wants to go on from there
  useEffect(() => (isPlaying ? undefined : stopWatching()), [isPlaying]);
  useEffect(() => stopWatching, []);

  /** Nobody can judge an effect standing still, so it plays once and goes back to where it began. */
  const playOnce = (next: Timeline, id: string) => {
    const block = next.clips.find((clip) => clip.id === id);
    if (!player || !block) {
      return;
    }
    stopWatching();
    player.setTimeline(next);
    player.seek(block.start);
    void player.play();
    stopWatchingRef.current = subscribeTime((time) => {
      if (time >= getEnd(block)) {
        stopWatching();
        player.seek(block.start);
      }
    });
  };

  const add = (id: EffectId) => {
    const result = addEffect(timeline, { id, strength: USUAL_STRENGTH }, player?.getTime() ?? 0);
    noteStep('added an effect');
    setIsOpen(false);
    change(() => result.timeline);
    onSelect(result.newId);
    playOnce(result.timeline, result.newId);
  };

  const block = selected && isEffectBlock(selected) ? selected : undefined;
  const effectTool: HintedTool = {
    label: 'Effects',
    icon: WandSparkles,
    hint: 'Shake, glitch or old film',
    isDisabled: getVideoClips(timeline).length === 0,
    onClick: () => {
      player?.pause();
      setIsOpen(true);
    },
  };

  return {
    block,
    effectTool,
    effectDialog: isOpen && <EffectDialog onChoose={add} onClose={() => setIsOpen(false)} />,
    effectValues: block?.effect ? (
      <EffectValues
        effect={block.effect}
        onChoose={(id) => {
          const next = updateClip(timeline, block.id, { effect: { id, strength: block.effect?.strength ?? USUAL_STRENGTH } });
          change(() => next);
          playOnce(next, block.id);
        }}
        onStrength={(strength) => change((current) => updateClip(current, block.id, { effect: block.effect && { ...block.effect, strength } }), `effect-${block.id}`)}
        onDone={endStep}
      />
    ) : null,
  };
};
