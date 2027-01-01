import { useEffect, useState } from 'react';
import { sortBy } from 'lodash-es';
import { usePageText } from '@/i18n/usePageText';
import { findFileRate, findFrameRate } from '@/lib/videoEditor/frameRates';
import type { OpenMedia } from '@/lib/videoEditor/media';
import { SPEEDS } from '@/lib/videoEditor/timeline';
import type { Clip, Timeline } from '@/lib/videoEditor/types';

/** The speeds to choose from. The one where every filmed picture shows exactly once says so, because slow motion looks best there. */
export const useSpeeds = (timeline: Timeline, clip: Clip | undefined, getOpen: (id: string) => OpenMedia | undefined): { value: number; name: string }[] => {
  const { t } = usePageText();
  const [best, setBest] = useState<{ mediaId: string; speed: number } | null>(null);
  const media = clip && getOpen(clip.mediaId);
  const mediaId = clip?.mediaId;

  useEffect(() => {
    if (!mediaId || !media?.video) {
      return;
    }
    let isGone = false;
    void Promise.all([findFileRate(media), findFrameRate(timeline, getOpen)]).then(([filmed, video]) => {
      if (!isGone) {
        setBest({ mediaId, speed: Math.round((video / filmed) * 100) / 100 });
      }
    });
    return () => {
      isGone = true;
    };
    // Other changes to the video hardly ever change its rate
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mediaId, media?.video, timeline.clips.length, timeline.frameRate]);

  const speed = best && best.mediaId === mediaId && best.speed < 0.9 && best.speed >= 0.1 ? best.speed : null;
  const values = speed === null || SPEEDS.some((value) => value === speed) ? [...SPEEDS] : sortBy([...SPEEDS, speed]);
  return values.map((value) => ({ value, name: value === speed ? t('{speed}x smooth slow motion', { speed: value }) : `${value}x` }));
};
