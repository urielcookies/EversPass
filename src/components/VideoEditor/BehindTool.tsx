import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { atom } from 'nanostores';
import { Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAwake } from '@/hooks/useAwake';
import { usePageText } from '@/i18n/usePageText';
import { noteError } from '@/lib/report/lastSteps';
import { Follower, forgetDraft, getPartUnder, holdCutout, type Point } from '@/lib/videoEditor/behind';
import type { OpenMedia } from '@/lib/videoEditor/media';
import type { Player } from '@/lib/videoEditor/player';
import { findTapped } from '@/lib/videoEditor/scene';
import { createId, getMediaTime, getVideoClipAt } from '@/lib/videoEditor/timeline';
import { toSeconds, toTicks, type Clip, type Cutout, type Media, type Timeline } from '@/lib/videoEditor/types';
import { Slider } from './controls';
import { describeTime } from './describeTime';
import { formatTime } from './formatTime';

interface BehindToolProps {
  heading: string;
  /** How the video is while someone chooses. */
  timeline: Timeline;
  /** The title that goes behind it, or the clip it is in. It's followed for as long as this shows. */
  title: Clip;
  /** The moment that shows first. */
  start: number;
  byId: Record<string, Media | undefined>;
  getOpen: (id: string) => OpenMedia | undefined;
  player: Player | null;
  /** The preview, where the taps go. */
  frame: HTMLElement | null;
  onCancel: () => void;
  onFinish: (cutout: Cutout) => Promise<void>;
  /** Missing when the title isn't behind anything yet. */
  onRemove?: () => void;
}

/** Where someone tapped before this opened, so they don't have to do it again. */
export const $firstTap = atom<Point | null>(null);

interface Tap {
  /** Where it was in the preview, and in the clip's own picture. */
  shown: Point;
  inPicture: Point;
}

/** How far the slider goes at once, which is about one picture. */
const STEP = toTicks(1 / 30);

type Step = 'loading' | 'looking' | 'tapping' | 'following' | 'failed';

const isStopped = (error: unknown): boolean => error instanceof DOMException && error.name === 'AbortError';

/** Someone taps a person or a thing, and it's followed through the video. */
const BehindTool = ({ heading, timeline, title, start, byId, getOpen, player, frame, onCancel, onFinish, onRemove }: BehindToolProps) => {
  const { t } = usePageText();
  const [step, setStep] = useState<Step>('loading');
  const [done, setDone] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const [moment, setMoment] = useState(start);
  /** The moment whose picture was looked at. It follows when someone lets go of the slider. */
  const [settled, setSettled] = useState(start);
  const momentRef = useRef(start);
  const [taps, setTaps] = useState<Tap[]>([]);
  const [isChoosing, setIsChoosing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const followerRef = useRef<Follower | null>(null);
  const stopRef = useRef<AbortController | null>(null);
  useAwake(step === 'loading' || step === 'following');

  const showDraft = useCallback(
    (cutout: Cutout | null) => {
      forgetDraft();
      if (cutout) {
        holdCutout(cutout);
      }
      player?.redraw();
    },
    [player],
  );
  useEffect(() => forgetDraft, []);

  const [isLoaded, setIsLoaded] = useState(false);
  useEffect(() => {
    const follower = new Follower(setDone);
    followerRef.current = follower;
    setIsLoaded(false);
    setStep('loading');
    setDone(0);
    follower.load().then(
      () => setIsLoaded(true),
      (error: unknown) => {
        if (!isStopped(error)) {
          noteError(error);
          setStep('failed');
        }
      },
    );
    return () => {
      stopRef.current?.abort();
      follower.close();
      followerRef.current = null;
    };
  }, [attempt]);

  const clip = getVideoClipAt(timeline, settled);
  const mediaId = clip?.mediaId;
  useEffect(() => {
    const follower = followerRef.current;
    if (!isLoaded || !follower) {
      return;
    }
    const open = clip && getOpen(clip.mediaId);
    if (!clip || !open) {
      setProblem('There is no clip at this moment. Choose another one.');
      setStep('tapping');
      return;
    }
    let isCurrent = true;
    setProblem(null);
    setStep('looking');
    follower.see(open, clip.mediaId, toSeconds(getMediaTime(clip, settled))).then(
      () => isCurrent && setStep('tapping'),
      (error: unknown) => {
        if (isCurrent && !isStopped(error)) {
          noteError(error);
          setStep('failed');
        }
      },
    );
    return () => {
      isCurrent = false;
    };
    // The clip only changes together with the moment
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [getOpen, isLoaded, settled]);

  const choose = async (next: Tap[]) => {
    setTaps(next);
    if (next.length === 0) {
      showDraft(null);
      return;
    }
    setIsChoosing(true);
    try {
      const draft = await followerRef.current?.choose(next.map(({ inPicture }) => inPicture));
      showDraft(draft ?? null);
    } catch (error) {
      if (!isStopped(error)) {
        noteError(error);
        setStep('failed');
      }
    } finally {
      setIsChoosing(false);
    }
  };

  const canTap = step === 'tapping' && !isChoosing && mediaId !== undefined && problem === null;
  const tapAt = (shown: Point) => {
    const media = clip && byId[clip.mediaId];
    if (!canTap || !media) {
      return;
    }
    const inPicture = findTapped(timeline, clip, media, getOpen(clip.mediaId), settled, shown);
    // Black bars beside a picture aren't part of it
    if (Math.min(inPicture.x, inPicture.y) >= 0 && Math.max(inPicture.x, inPicture.y) <= 1) {
      void choose([...taps, { shown, inPicture }]);
    }
  };
  const tap = (event: PointerEvent<HTMLElement>) => {
    const { left, top, width, height } = event.currentTarget.getBoundingClientRect();
    tapAt({ x: (event.clientX - left) / width, y: (event.clientY - top) / height });
  };
  const firstTapRef = useRef($firstTap.get());
  useEffect(() => $firstTap.set(null), []);
  useEffect(() => {
    if (canTap && firstTapRef.current) {
      tapAt(firstTapRef.current);
      firstTapRef.current = null;
    }
    // Once, as soon as the picture was looked at
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canTap]);

  const finish = async () => {
    const follower = followerRef.current;
    if (!clip || !follower) {
      return;
    }
    const stop = new AbortController();
    stopRef.current = stop;
    setDone(0);
    setSecondsLeft(null);
    setStep('following');
    const startedAt = performance.now();
    try {
      const cutout = await follower.follow(createId(), {
        ...getPartUnder(timeline, title, clip),
        signal: stop.signal,
        onProgress: (part) => {
          setDone(part);
          const spent = (performance.now() - startedAt) / 1000;
          setSecondsLeft(spent > 2 && part > 0 ? (spent / part) * (1 - part) : null);
        },
      });
      stop.signal.throwIfAborted();
      await onFinish(cutout);
    } catch (error) {
      if (stop.signal.aborted) {
        setStep('tapping');
      } else if (!isStopped(error)) {
        noteError(error);
        setStep('failed');
      }
    }
  };

  const cancelRef = useRef(onCancel);
  cancelRef.current = step === 'following' ? () => stopRef.current?.abort() : onCancel;
  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        cancelRef.current();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, []);

  const percent = Math.floor(done * 100);
  const isWorking = step === 'loading' || step === 'following';
  const status = {
    loading: t('Getting ready. The first time it downloads about 65 MB, so Wi-Fi is best.'),
    looking: t('Looking at the picture'),
    tapping: problem ? t(problem) : taps.length === 0 ? t('Tap the person or the thing in the video.') : t('Is a part missing? Tap it too. When all of it is blue, press Done.'),
    following: secondsLeft === null ? t('Following it through the video') : t('{time} left', { time: describeTime(t, secondsLeft) }),
    failed: t("That didn't work. Try again."),
  }[step];
  const end = title.start + title.duration - 1;

  return (
    <section
      aria-label={t(heading)}
      data-behind-tool={step}
      className="shrink-0 space-y-3 border-t border-slate-200 px-4 pb-4 pt-3 dark:border-slate-800 [[data-sideways]_&]:w-[21rem] [[data-sideways]_&]:overflow-y-auto [[data-sideways]_&]:border-l [[data-sideways]_&]:border-t-0"
    >
      {frame &&
        createPortal(
          <div onPointerDown={tap} className={`absolute inset-0 z-10 touch-none ${canTap ? 'cursor-crosshair' : ''}`}>
            {taps.map(({ shown }, index) => (
              <span
                key={index}
                aria-hidden
                className="pointer-events-none absolute h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-sky-600 shadow"
                style={{ left: `${shown.x * 100}%`, top: `${shown.y * 100}%` }}
              />
            ))}
          </div>,
          frame,
        )}
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="font-bold leading-tight [font-stretch:112%]">{t(heading)}</h2>
          <p role="status" className="min-h-10 text-sm text-slate-600 dark:text-slate-400">
            {status}
          </p>
        </div>
        <Button variant="ghost" className="h-11 px-3.5" onClick={() => cancelRef.current()}>
          {t(step === 'following' ? 'Stop' : 'Cancel')}
        </Button>
      </div>
      {isWorking && (
        <div className="flex items-center gap-3">
          <div role="progressbar" aria-label={status} aria-valuenow={percent} className="h-2 flex-1 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
            <div className="h-full origin-left bg-sky-600 transition-transform duration-300 dark:bg-sky-300" style={{ transform: `scaleX(${done})` }} />
          </div>
          <span className="w-10 text-right text-sm font-semibold tabular-nums">{percent}%</span>
        </div>
      )}
      {(step === 'tapping' || step === 'looking') && (
        <>
          <Slider
            isMoment
            label={t('Moment where you see all of it')}
            value={moment}
            min={title.start}
            max={end}
            step={STEP}
            usual={start}
            format={(time) => formatTime(time, true)}
            onChange={(time) => {
              momentRef.current = time;
              setMoment(time);
              if (taps.length > 0) {
                setTaps([]);
                forgetDraft();
              }
              player?.seek(time);
            }}
            onDone={() => setSettled(momentRef.current)}
          />
          <div className="flex gap-2">
            <Button variant="secondary-cta" className="h-11 flex-1" disabled={taps.length === 0 || isChoosing} onClick={() => void choose(taps.slice(0, -1))}>
              <Undo2 />
              {t('Undo tap')}
            </Button>
            <Button className="h-11 flex-1" disabled={taps.length === 0 || !canTap} onClick={() => void finish()}>
              {t('Done')}
            </Button>
          </div>
          {onRemove && (
            <Button variant="ghost" className="h-11 w-full" onClick={onRemove}>
              {t('Put it in front again')}
            </Button>
          )}
        </>
      )}
      {step === 'failed' && (
        <Button
          className="h-11 w-full"
          onClick={() => {
            setTaps([]);
            forgetDraft();
            setAttempt((current) => current + 1);
          }}
        >
          {t('Try again')}
        </Button>
      )}
    </section>
  );
};

export default BehindTool;
