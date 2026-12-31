import { useEffect, useRef } from 'react';
import type { Timeline } from '@/lib/videoEditor/types';
import type { ChangeTimeline } from './useTimelineHistory';

interface OneStepOptions {
  timeline: Timeline;
  change: ChangeTimeline;
  endStep: () => void;
  undo: () => void;
}

/** Everything someone tries in a panel is one step, and Cancel takes all of it back. */
export const useOneStep = ({ timeline, change, endStep, undo }: OneStepOptions) => {
  const startRef = useRef<Timeline | null>(null);
  /** The videos that came from here, to know if anything else changed in between. */
  const madeRef = useRef(new WeakSet<Timeline>());
  const isAloneRef = useRef(true);

  useEffect(() => {
    if (startRef.current && timeline !== startRef.current && !madeRef.current.has(timeline)) {
      isAloneRef.current = false;
    }
  }, [timeline]);

  const finish = () => {
    startRef.current = null;
    endStep();
  };
  return {
    begin: () => {
      endStep();
      startRef.current = timeline;
      isAloneRef.current = true;
    },
    changeStep: (update: (current: Timeline) => Timeline, group: string) =>
      change((current) => {
        const next = update(current);
        madeRef.current.add(next);
        return next;
      }, group),
    /** Whether nothing else changed since the start. */
    isAlone: () => isAloneRef.current,
    /** Restore is for when something else changed too, which has to stay. */
    cancel: (restore: () => void) => {
      if (startRef.current && timeline !== startRef.current) {
        if (isAloneRef.current) {
          undo();
        } else {
          restore();
        }
      }
      finish();
    },
    finish,
  };
};
