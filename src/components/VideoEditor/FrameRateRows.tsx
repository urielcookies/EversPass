import { useEffect, useState } from 'react';
import { usePageText } from '@/i18n/usePageText';
import { findClipsRate, findFilmedRates, VIDEO_RATES } from '@/lib/videoEditor/frameRates';
import type { OpenMedia } from '@/lib/videoEditor/media';
import type { Timeline, VideoRate } from '@/lib/videoEditor/types';
import { Chips } from './controls';

interface FrameRateRowsProps {
  timeline: Timeline;
  getMedia: (id: string) => OpenMedia | undefined;
  onChange: (rate: VideoRate | undefined) => void;
}

/** What most of the clips were filmed at, which is what the video gets when nobody chose. */
export const useClipsRate = (timeline: Timeline, getMedia: (id: string) => OpenMedia | undefined): number => {
  const [rate, setRate] = useState(30);
  useEffect(() => {
    let isGone = false;
    void findClipsRate(timeline, getMedia).then((found) => !isGone && setRate(Math.round(found)));
    return () => {
      isGone = true;
    };
  }, [getMedia, timeline]);
  return rate;
};

/** Says how many pictures a second the video has, and lets people choose. */
const FrameRateRows = ({ timeline, getMedia, onChange }: FrameRateRowsProps) => {
  const { t } = usePageText();
  const clipsRate = useClipsRate(timeline, getMedia);
  const [filmed, setFilmed] = useState<number[]>([]);
  useEffect(() => {
    let isGone = false;
    void findFilmedRates(timeline, getMedia).then((rates) => !isGone && setFilmed(rates));
    return () => {
      isGone = true;
    };
  }, [getMedia, timeline]);
  return (
    <section aria-label={t('Frames per second')} className="mb-3 px-2">
      <h3 className="pb-1 text-xs font-semibold text-slate-600 dark:text-slate-400">{t('Frames per second')}</h3>
      <div className="space-y-2 py-1">
        <Chips<VideoRate | 'auto'>
          label={t('Frames per second')}
          items={[
            { value: 'auto', name: t('Automatic ({rate})', { rate: clipsRate }) },
            ...VIDEO_RATES.map((rate) => ({ value: rate, name: String(rate) })),
          ]}
          value={timeline.frameRate ?? 'auto'}
          onChange={(rate) => onChange(rate === 'auto' ? undefined : rate)}
        />
        <p className="text-[13px] leading-tight text-slate-600 dark:text-slate-400">
          {filmed.length > 0 && `${t('Your clips were filmed at: {rates}.', { rates: filmed.join(', ') })} `}
          {t('To play 60 or 120 in slow motion, choose 24 or 30 here. Speed then shows which one is smooth.')}
        </p>
      </div>
    </section>
  );
};

export default FrameRateRows;
