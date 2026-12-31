import { useMemo, useState } from 'react';
import { range } from 'lodash-es';
import EditorDialog from '@/components/Editor/EditorDialog';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { cn } from '@/lib/utils';
import { cutParts, findSilences, getLoudness, getPartsLength, getSoundFiles, hasOwnSound, isHeardReady, type QuietLevel, type SoundSource, type TimePart } from '@/lib/videoEditor/silences';
import { getEnd, getLength } from '@/lib/videoEditor/timeline';
import { PEAKS_PER_SECOND, toSeconds, type Clip, type Media, type Timeline } from '@/lib/videoEditor/types';
import { Chips } from './controls';
import { formatTime } from './formatTime';

interface SilenceDialogProps {
  timeline: Timeline;
  byId: Record<string, Media | undefined>;
  /** The selected clip of the video, to change only that one. */
  clip: Clip | undefined;
  /** The selected song or recording. */
  startFile: string | undefined;
  onCut: (next: Timeline, parts: TimePart[]) => void;
  onClose: () => void;
}

const LEVELS: { value: QuietLevel; name: string }[] = [
  { value: 'silence', name: 'Only silence' },
  { value: 'usual', name: 'Usual' },
  { value: 'soft', name: 'Soft sounds too' },
];
const LENGTHS = [0.5, 1, 2];
/** Long videos can be scrolled, so short parts still show. In pixels. */
const PER_SECOND = 8;
const [LEAST_WIDTH, MOST_WIDTH] = [360, 12_000];
const HEIGHT = 72;
const BAR = 3;

const VIDEO = 'video';

/** Finds the quiet parts of a video, shows them, and takes them out. */
const SilenceDialog = ({ timeline, byId, clip, startFile, onCut, onClose }: SilenceDialogProps) => {
  const { t } = usePageText();
  const files = useMemo(() => getSoundFiles(timeline, byId), [byId, timeline]);
  const hasOwn = hasOwnSound(timeline, byId);
  const [heard, setHeard] = useState(() => (startFile && files.includes(startFile) ? startFile : hasOwn || files.length === 0 ? VIDEO : files[0]));
  const [isOnlyClip, setIsOnlyClip] = useState(clip !== undefined);
  const [level, setLevel] = useState<QuietLevel>('usual');
  const [longerThan, setLongerThan] = useState(1);
  /** The parts that someone wants to keep, by where they begin. */
  const [kept, setKept] = useState<number[]>([]);

  const source = useMemo<SoundSource>(() => (heard === VIDEO ? VIDEO : { mediaId: heard }), [heard]);
  const shown = clip && isOnlyClip ? { from: clip.start, to: getEnd(clip) } : { from: 0, to: getLength(timeline) };
  const { from: shownFrom, to: shownTo } = shown;
  const isReady = isHeardReady(timeline, source, byId);
  const found = useMemo(
    () => findSilences(timeline, byId, { source, within: { from: shownFrom, to: shownTo }, level, longerThan }),
    [byId, level, longerThan, shownFrom, shownTo, source, timeline],
  );
  const parts = found.filter(({ from }) => !kept.includes(from));

  const seconds = toSeconds(shownTo - shownFrom);
  const width = Math.min(MOST_WIDTH, Math.max(LEAST_WIDTH, Math.round(seconds * PER_SECOND)));
  const toPart = (time: number): number => ((time - shownFrom) / (shownTo - shownFrom)) * 100;
  const bars = useMemo(() => {
    const loudness = getLoudness(timeline, source, byId);
    const toPeak = (place: number): number => Math.floor(toSeconds(shownFrom + ((shownTo - shownFrom) * place) / width) * PEAKS_PER_SECOND);
    return range(0, width, BAR)
      .map((x) => {
        const [from, to] = [toPeak(x), toPeak(x + BAR)];
        const loudest = loudness.slice(from, Math.max(to, from + 1)).reduce((most, value) => Math.max(most, value), 0);
        const height = Math.max(1, (loudest / 255) ** 0.6 * (HEIGHT - 8));
        return `M${x} ${HEIGHT}h${BAR - 1}v${-height.toFixed(1)}h${1 - BAR}z`;
      })
      .join('');
  }, [byId, shownFrom, shownTo, source, timeline, width]);

  const choose = (change: () => void) => {
    setKept([]);
    change();
  };

  return (
    <EditorDialog title={t('Cut silences')} description={t('Takes out the parts where nobody talks. Titles and what is on top move along.')} onClose={onClose}>
      {isReady ? (
        <>
          <div className="overflow-x-auto rounded-md bg-slate-100 dark:bg-slate-950 [scrollbar-width:thin]">
            <div className="relative" style={{ minWidth: width, height: HEIGHT }}>
              <svg aria-hidden viewBox={`0 0 ${width} ${HEIGHT}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full text-slate-500 dark:text-slate-400">
                <path d={bars} fill="currentColor" />
              </svg>
              {found.map(({ from, to }) => {
                const isKept = kept.includes(from);
                return (
                  <button
                    key={from}
                    type="button"
                    aria-pressed={!isKept}
                    aria-label={t('Quiet from {from} to {to}', { from: formatTime(from, true), to: formatTime(to, true) })}
                    onClick={() => setKept(isKept ? kept.filter((start) => start !== from) : [...kept, from])}
                    className={cn(
                      'absolute inset-y-0 rounded-sm border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500',
                      isKept ? 'border-dashed border-slate-500' : 'border-red-600 bg-red-600/35 dark:border-red-400 dark:bg-red-400/35',
                    )}
                    style={{ left: `${toPart(from)}%`, width: `${toPart(to) - toPart(from)}%`, minWidth: 4 }}
                  />
                );
              })}
            </div>
          </div>
          <p role="status" className="text-sm">
            {found.length === 0
              ? t('There is nothing quiet to cut here. Try a shorter time, or soft sounds too.')
              : `${t('Red goes away. Tap a part to keep it.')} ${t('Cuts: {count}. The video goes from {before} to {after}.', {
                  count: parts.length,
                  before: formatTime(getLength(timeline), true),
                  after: formatTime(getLength(timeline) - getPartsLength(parts), true),
                })}`}
          </p>
        </>
      ) : (
        <p role="status" className="text-sm">
          {t('These clips are still getting ready. Try again in a moment.')}
        </p>
      )}
      {files.length > 0 && (hasOwn || files.length > 1) && (
        <div>
          <p className="mb-2 text-sm font-semibold">{t('Listen to')}</p>
          <Chips<string>
            label={t('Listen to')}
            items={[...(hasOwn ? [{ value: VIDEO, name: t('The video') }] : []), ...files.map((id) => ({ value: id, name: byId[id]?.name.replace(/\.[^.]+$/, '') ?? '' }))]}
            value={heard}
            onChange={(next) => choose(() => setHeard(next))}
          />
        </div>
      )}
      {clip && (
        <Chips<string>
          label={t('Where')}
          items={[
            { value: 'clip', name: t('This clip') },
            { value: 'all', name: t('Whole video') },
          ]}
          value={isOnlyClip ? 'clip' : 'all'}
          onChange={(next) => choose(() => setIsOnlyClip(next === 'clip'))}
        />
      )}
      <div>
        <p className="mb-2 text-sm font-semibold">{t('Longer than')}</p>
        <Chips<number> label={t('Longer than')} items={LENGTHS.map((value) => ({ value, name: t('{count} s', { count: value }) }))} value={longerThan} onChange={(next) => choose(() => setLongerThan(next))} />
      </div>
      <div>
        <p className="mb-2 text-sm font-semibold">{t('What is quiet')}</p>
        <Chips<QuietLevel> label={t('What is quiet')} items={LEVELS.map(({ value, name }) => ({ value, name: t(name) }))} value={level} onChange={(next) => choose(() => setLevel(next))} />
      </div>
      <Button variant="primary-cta" className="h-11 w-full" disabled={!isReady || parts.length === 0} onClick={() => onCut(cutParts(timeline, parts, source, byId), parts)}>
        {t('Cut them')}
      </Button>
    </EditorDialog>
  );
};

export default SilenceDialog;
