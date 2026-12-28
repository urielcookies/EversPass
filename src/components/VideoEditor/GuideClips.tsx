import { useEffect, useRef, useState } from 'react';
import { sumBy } from 'lodash-es';
import { Equal, Minus, Plus, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { getShortest } from '@/lib/videoEditor/styles';
import { getVideoClips, type VideoPart } from '@/lib/videoEditor/timeline';
import { toSeconds, type Clip, type Media, type Timeline } from '@/lib/videoEditor/types';
import { cn } from '@/lib/utils';
import ClipPicture from './ClipPicture';
import ClipPartFrame from './ClipPartFrame';

interface GuideClipsProps {
  /** Every clip there is, also the ones the video doesn't use. */
  sources: VideoPart[];
  /** The video as it would be now. */
  timeline: Timeline;
  byId: Record<string, Media | undefined>;
  /** All of every clip plays, so there's no part to choose. */
  isWhole: boolean;
  onPause: () => void;
  /** Someone wants to see it. */
  onShow: (clip: Clip) => void;
  onMoment: (clip: Clip, offset: number) => void;
  onMomentDone: (clip: Clip) => void;
  onUse: (mediaId: string, isUsed: boolean) => void;
  /** The time from one possible cut to the next. */
  beat: number;
  onLength: (clip: Clip, duration: number) => void;
  /** They all play as long as each other. */
  isEven: boolean;
  onEven: () => void;
  /** Back to the lengths of the style, or null when it still has those. */
  onReset: (() => void) | null;
  /** The clip that was just added. */
  newId: string | null;
  isAdding: boolean;
  onAdd: () => void;
}

const SIZE = 60;
/** So close that the picture is of one moment. */
const CLOSE_UP = 10_000;
const HOLD_DELAY = 400;
const HOLD_STEP = 120;

/** Which clips are in the video, and which part of each one. */
const GuideClips = ({ sources, timeline, byId, isWhole, onPause, onShow, onMoment, onMomentDone, onUse, beat, onLength, isEven, onEven, onReset, newId, isAdding, onAdd }: GuideClipsProps) => {
  const { t } = usePageText();
  const used = getVideoClips(timeline);
  const findUsed = (mediaId: string) => used.find((clip) => clip.mediaId === mediaId);
  const [chosenId, setChosenId] = useState(used[0]?.mediaId);
  const chosen = chosenId ? findUsed(chosenId) : undefined;
  const media = chosenId ? byId[chosenId] : undefined;
  const rowRef = useRef<HTMLDivElement>(null);
  const seenIdRef = useRef(newId);
  useEffect(() => {
    if (newId && newId !== seenIdRef.current) {
      seenIdRef.current = newId;
      setChosenId(newId);
      rowRef.current?.querySelector(`[data-media="${CSS.escape(newId)}"]`)?.scrollIntoView({ block: 'nearest', inline: 'center' });
    }
  }, [newId]);
  const isVideo = media?.kind === 'video' && !chosen?.isFrozen;

  // Other clips get longer or shorter too, so it can begin somewhere else than before
  const start = chosen?.start;
  const showRef = useRef(onShow);
  showRef.current = onShow;
  const chosenRef = useRef(chosen);
  chosenRef.current = chosen;
  useEffect(() => {
    if (chosenRef.current) {
      showRef.current(chosenRef.current);
    }
  }, [chosenId, start]);
  // After two fingers it plays, from where it begins by then
  const [pinches, setPinches] = useState(0);
  const playRef = useRef(onMomentDone);
  playRef.current = onMomentDone;
  useEffect(() => {
    if (pinches > 0 && chosenRef.current) {
      playRef.current(chosenRef.current);
    }
  }, [pinches]);

  const getRoom = ({ mediaId, duration, isFrozen }: Clip) =>
    byId[mediaId]?.kind === 'picture' || isFrozen ? Infinity : Math.max(0, (sources.find((part) => part.mediaId === mediaId)?.duration ?? duration) - duration);
  const others = used.filter(({ mediaId }) => mediaId !== chosenId);
  /** How many beats longer or shorter it can get, with what the others can give and take. */
  const countBeats = (time: number) => Math.max(0, Math.floor(time / beat + 0.01));
  const mostLonger = chosen ? countBeats(Math.min(getRoom(chosen), sumBy(others, ({ duration }) => duration - getShortest(duration, beat)))) : 0;
  const mostShorter = chosen ? countBeats(Math.min(chosen.duration - beat * 0.75, sumBy(others, getRoom))) : 0;
  /** Says whether there was room for another beat. */
  const takeStep = (isLonger: boolean): boolean => {
    if (!chosen || !(isLonger ? mostLonger : mostShorter)) {
      return false;
    }
    onLength(chosen, chosen.duration + (isLonger ? beat : -beat));
    return true;
  };
  const stepRef = useRef(takeStep);
  stepRef.current = takeStep;
  const stopRef = useRef<(() => void) | null>(null);
  const wasHeldRef = useRef(false);
  useEffect(() => () => stopRef.current?.(), []);
  /** It keeps going until someone lets go. The button can be off by then, so the window listens. */
  const hold = (isLonger: boolean) => {
    stopRef.current?.();
    wasHeldRef.current = false;
    let timer = 0;
    const again = () => {
      wasHeldRef.current = true;
      if (stepRef.current(isLonger)) {
        timer = window.setTimeout(again, HOLD_STEP);
      }
    };
    const stop = () => {
      window.clearTimeout(timer);
      ['pointerup', 'pointercancel', 'blur'].forEach((name) => window.removeEventListener(name, stop));
      stopRef.current = null;
    };
    timer = window.setTimeout(again, HOLD_DELAY);
    ['pointerup', 'pointercancel', 'blur'].forEach((name) => window.addEventListener(name, stop));
    stopRef.current = stop;
  };
  const stepButton = (isLonger: boolean) => (
    <button
      type="button"
      aria-label={t(isLonger ? 'Longer' : 'Shorter')}
      disabled={(isLonger ? mostLonger : mostShorter) === 0}
      onPointerDown={(event) => event.button === 0 && hold(isLonger)}
      onContextMenu={(event) => event.preventDefault()}
      onClick={(event) => {
        // Holding already did it, but a key never holds
        if (!wasHeldRef.current || event.detail === 0) {
          takeStep(isLonger);
        }
      }}
      className="flex h-full w-12 touch-manipulation select-none items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500 disabled:pointer-events-none disabled:opacity-35"
    >
      {isLonger ? <Plus className="h-4 w-4" aria-hidden /> : <Minus className="h-4 w-4" aria-hidden />}
    </button>
  );

  return (
    <>
      <div ref={rowRef} role="group" aria-label={t('Clips')} className="-mx-4 flex gap-2 overflow-x-auto px-4 py-1 [scrollbar-width:none] [[data-guide-wide]_&]:flex-wrap">
        <button type="button" disabled={isAdding} onClick={onAdd} className="group/clip shrink-0 text-center focus-visible:outline-none disabled:opacity-35">
          <span
            className="flex items-center justify-center rounded-md border border-dashed border-slate-400 text-slate-700 group-hover/clip:border-slate-600 group-focus-visible/clip:ring-2 group-focus-visible/clip:ring-sky-500 dark:border-slate-600 dark:text-slate-200 dark:group-hover/clip:border-slate-400"
            style={{ width: SIZE, height: SIZE }}
          >
            <Plus className="h-6 w-6" aria-hidden />
          </span>
          <span className="mt-1.5 block text-xs text-slate-600 dark:text-slate-400">{t('Add')}</span>
        </button>
        {sources.map(({ mediaId, offset }, index) => {
          const file = byId[mediaId];
          const clip = findUsed(mediaId);
          // The whole square is one picture, or a narrow one would show twice
          const shape = file?.width && file.height ? file.width / file.height : 1;
          const [width, height] = [Math.ceil(SIZE * Math.max(1, shape)), Math.ceil(SIZE / Math.min(1, shape))];
          return (
            <button
              key={`${mediaId}-${index}`}
              type="button"
              data-media={mediaId}
              aria-pressed={mediaId === chosenId}
              aria-label={file?.name}
              onClick={() => setChosenId(mediaId)}
              className="group/clip shrink-0 text-center focus-visible:outline-none"
            >
              <span
                className={cn(
                  'relative block overflow-hidden rounded-md bg-slate-200 ring-slate-950 ring-offset-2 ring-offset-white group-focus-visible/clip:ring-2 group-aria-pressed/clip:ring-2 dark:bg-slate-800 dark:ring-white dark:ring-offset-slate-950',
                  !clip && 'opacity-35',
                )}
                style={{ width: SIZE, height: SIZE }}
              >
                {file && (
                  <span className="absolute" style={{ left: (SIZE - width) / 2, top: (SIZE - height) / 2, width, height }}>
                    <ClipPicture media={file} offset={toSeconds(clip?.offset ?? offset)} pixelsPerSecond={CLOSE_UP} way={0} width={width} height={height} from={0} to={width} />
                  </span>
                )}
              </span>
              <span className="mt-1.5 block text-xs tabular-nums text-slate-600 dark:text-slate-400">{clip ? `${toSeconds(clip.duration).toFixed(1)}s` : t('Not used')}</span>
            </button>
          );
        })}
      </div>
      {chosen && media && isVideo && !isWhole && (
        <ClipPartFrame
          key={chosen.mediaId}
          clip={chosen}
          media={media}
          step={beat}
          shortest={chosen.duration - mostShorter * beat}
          longest={chosen.duration + mostLonger * beat}
          onPause={onPause}
          onMoment={(offset) => onMoment(chosen, offset)}
          onMomentDone={() => onMomentDone(chosen)}
          onLength={(duration, offset) => {
            onMoment(chosen, offset);
            onLength(chosen, duration);
            setPinches((count) => count + 1);
          }}
        />
      )}
      {chosenId && media && (
        <div className="flex gap-2">
          {chosen && !isWhole && (
            <div role="group" aria-label={t('How long it plays')} className="flex h-11 flex-1 items-center justify-between rounded-md border border-slate-300 dark:border-slate-700">
              {stepButton(false)}
              <span className="text-sm font-semibold tabular-nums">{toSeconds(chosen.duration).toFixed(1)}s</span>
              {stepButton(true)}
            </div>
          )}
          <Button variant="secondary-cta" className="h-11 flex-1" disabled={chosen !== undefined && used.length < 2} onClick={() => onUse(chosenId, chosen === undefined)}>
            {t(chosen ? 'Leave out' : 'Use this clip')}
          </Button>
        </div>
      )}
      {!isWhole && used.length > 1 && (
        <div className="flex gap-2">
          <Button variant="secondary-cta" className="h-11 flex-1" aria-pressed={isEven} disabled={isEven} onClick={onEven}>
            <Equal />
            {t('Same length')}
          </Button>
          <Button variant="secondary-cta" className="h-11 flex-1" disabled={!onReset} onClick={() => onReset?.()}>
            <RotateCcw />
            {t('Reset')}
          </Button>
        </div>
      )}
    </>
  );
};

export default GuideClips;
