import { useCallback, useEffect, useRef, useState } from 'react';
import { sumBy } from 'lodash-es';
import { openMedia, type OpenMedia, type Turns } from '@/lib/videoEditor/media';
import { closeSoftDecoder, makeSoftCopy } from '@/lib/videoEditor/softDecoder';
import { toSeconds, type Media } from '@/lib/videoEditor/types';

export interface CopyProgress {
  isWorking: boolean;
  /** Clips. */
  done: number;
  total: number;
  /** From 0 to 1, by how long the clips are. */
  share: number;
  secondsLeft: number | null;
}

interface SoftCopiesOptions {
  getMedia: () => Media[];
  getOpen: (id: string) => OpenMedia | undefined;
  turns: Turns;
  onReady: (id: string, copy: Blob, opened: OpenMedia) => Promise<void>;
}

/** Phones can run out of memory for a moment, so what failed gets another try. */
const MOST_TRIES = 2;
/** Seconds of video it takes to know how fast this device is. */
const ENOUGH_TO_KNOW = 3;

/** Makes the copies of clips this device can't read, one after another. */
export const useSoftCopies = ({ getMedia, getOpen, turns, onReady }: SoftCopiesOptions) => {
  const [progress, setProgress] = useState<CopyProgress | null>(null);
  const workRef = useRef<AbortController | null>(null);
  const doneRef = useRef({ clips: 0, seconds: 0 });

  /** Also call it when there are new clips. */
  const start = useCallback(async () => {
    if (workRef.current) {
      return;
    }
    const work = new AbortController();
    workRef.current = work;
    const { signal } = work;
    const tries = new Map<string, number>();
    const findWaiting = () => getMedia().filter(({ id, isUnreadable }) => isUnreadable && getOpen(id)?.original && !getOpen(id)?.video);
    const findNext = () => findWaiting().find(({ id }) => (tries.get(id) ?? 0) < MOST_TRIES);
    let [spentMs, made] = [0, 0];
    const report = (seconds: number, isWorking = true) => {
      const waiting = findWaiting();
      const { clips, seconds: finished } = doneRef.current;
      const left = Math.max(0, toSeconds(sumBy(waiting, 'duration')) - seconds);
      const known = made + seconds;
      setProgress(
        waiting.length === 0
          ? null
          : {
              isWorking,
              done: clips,
              total: clips + waiting.length,
              share: (finished + seconds) / (finished + seconds + left),
              secondsLeft: known > ENOUGH_TO_KNOW ? (spentMs / 1000 / known) * left : null,
            },
      );
    };

    for (let item = findNext(); item && !signal.aborted; item = findNext()) {
      const { id } = item;
      const file = getOpen(id)!.original!.file;
      const seconds = toSeconds(item.duration);
      let since = performance.now();
      report(0);
      try {
        await turns.wait();
        since = performance.now();
        const copy = await makeSoftCopy(file, {
          signal,
          onProgress: async (at) => {
            spentMs += performance.now() - since;
            report(Math.min(at, seconds));
            await turns.wait();
            since = performance.now();
          },
        });
        spentMs += performance.now() - since;
        const opened = await openMedia(copy);
        if (signal.aborted) {
          opened.input.dispose();
          break;
        }
        made += seconds;
        doneRef.current = { clips: doneRef.current.clips + 1, seconds: doneRef.current.seconds + seconds };
        await onReady(id, copy, opened);
      } catch {
        tries.set(id, (tries.get(id) ?? 0) + 1);
      }
    }
    if (workRef.current === work) {
      workRef.current = null;
      closeSoftDecoder();
      report(0, false);
      if (findWaiting().length === 0) {
        doneRef.current = { clips: 0, seconds: 0 };
      }
    }
  }, [getMedia, getOpen, onReady, turns]);

  const stop = useCallback(() => workRef.current?.abort(), []);

  useEffect(
    () => () => {
      workRef.current?.abort();
      workRef.current = null;
    },
    [],
  );

  return { progress, start, stop };
};
