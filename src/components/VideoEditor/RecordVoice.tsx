import { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { cn } from '@/lib/utils';
import type { Player } from '@/lib/videoEditor/player';
import { toSeconds, toTicks } from '@/lib/videoEditor/types';
import { RecorderError, VoiceRecorder, type RecorderProblem } from '@/lib/videoEditor/voiceRecorder';
import { formatTime } from './formatTime';

interface RecordVoiceProps {
  player: Player | null;
  /** How long the video is, in ticks. */
  length: number;
  isPlaying: boolean;
  subscribeTime: (onTime: (time: number) => void) => () => void;
  onCancel: () => void;
  /** Start is where it goes on the timeline, and skip is how much of the recording came before that. In ticks. */
  onFinish: (sound: Blob, start: number, skip: number) => void;
}

type Step = 'ready' | 'asking' | 'counting' | 'recording';

const COUNT_FROM = 3;
/** Shorter than this was a tap by accident, in milliseconds. */
const SHORTEST_MS = 300;

const PROBLEMS: Record<RecorderProblem, string> = {
  blocked: 'The microphone is blocked. Allow it for this page in your browser, then try again.',
  missing: 'No microphone was found. Connect one, then try again.',
  busy: "The microphone didn't start. Close other apps that use it, then try again.",
  browser: "This browser can't record. Use a newer one, or add a recording with Add audio.",
};

const wait = (ms: number): Promise<void> => new Promise((resolve) => window.setTimeout(resolve, ms));

/** Records someone's voice while the video plays without its sound. */
const RecordVoice = ({ player, length, isPlaying, subscribeTime, onCancel, onFinish }: RecordVoiceProps) => {
  const { t } = usePageText();
  const [step, setStep] = useState<Step>('ready');
  const [count, setCount] = useState(COUNT_FROM);
  const [problem, setProblem] = useState<RecorderProblem | null>(null);
  const recorderRef = useRef<VoiceRecorder | null>(null);
  const isClosedRef = useRef(false);
  /** When the recording and the video began, by the page's clock. */
  const takeRef = useRef<{ startedAt: number; playedAt: number | null } | null>(null);
  const levelRef = useRef<HTMLSpanElement>(null);
  const clockRef = useRef<HTMLSpanElement>(null);
  const [start] = useState(() => {
    const time = player?.getTime() ?? 0;
    // At the end there is nothing left to talk over
    return time >= length - toTicks(0.1) ? 0 : time;
  });

  useEffect(() => {
    isClosedRef.current = false;
    return () => {
      isClosedRef.current = true;
      recorderRef.current?.close();
      recorderRef.current = null;
    };
  }, []);

  const finish = useCallback(() => {
    const [recorder, take] = [recorderRef.current, takeRef.current];
    if (!recorder || !take) {
      return;
    }
    recorderRef.current = null;
    takeRef.current = null;
    player?.pause();
    const { sound, before } = recorder.finish(take.playedAt ?? take.startedAt);
    recorder.close();
    if (performance.now() - take.startedAt < SHORTEST_MS) {
      setStep('ready');
      return;
    }
    onFinish(sound, start, toTicks(before));
  }, [onFinish, player, start]);

  const record = async () => {
    setProblem(null);
    setStep('asking');
    try {
      const recorder = await VoiceRecorder.open();
      if (isClosedRef.current) {
        recorder.close();
        return;
      }
      recorderRef.current = recorder;
      player?.seek(start);
      setStep('counting');
      for (let left = COUNT_FROM; left > 0; left -= 1) {
        setCount(left);
        await wait(800);
        if (isClosedRef.current) {
          return;
        }
      }
      recorder.start();
      takeRef.current = { startedAt: performance.now(), playedAt: null };
      setStep('recording');
      void player?.play();
    } catch (error) {
      recorderRef.current?.close();
      recorderRef.current = null;
      setProblem(error instanceof RecorderError ? error.problem : 'busy');
      setStep('ready');
    }
  };

  // The video takes a moment to begin, and the voice has to fit what was on the screen
  useEffect(
    () =>
      subscribeTime((time) => {
        const take = takeRef.current;
        if (take && take.playedAt === null && time > start) {
          take.playedAt = performance.now() - toSeconds(time - start) * 1000;
        }
      }),
    [start, subscribeTime],
  );

  // Also stops at the end of the video, and when the page goes to the background
  const wasPlayingRef = useRef(false);
  useEffect(() => {
    if (wasPlayingRef.current && !isPlaying && step === 'recording') {
      finish();
    }
    wasPlayingRef.current = isPlaying;
  }, [finish, isPlaying, step]);

  useEffect(() => {
    if (step !== 'recording' && step !== 'counting') {
      return;
    }
    let frame = 0;
    const show = () => {
      const recorder = recorderRef.current;
      if (recorder && levelRef.current) {
        levelRef.current.style.transform = `scaleX(${Math.sqrt(recorder.getLevel())})`;
      }
      if (takeRef.current && clockRef.current) {
        clockRef.current.textContent = formatTime(toTicks((performance.now() - takeRef.current.startedAt) / 1000), true);
      }
      frame = requestAnimationFrame(show);
    };
    show();
    return () => cancelAnimationFrame(frame);
  }, [step]);

  const isRecording = step === 'recording';
  const press = () => {
    if (isRecording) {
      finish();
    } else if (step === 'ready') {
      void record();
    }
  };
  const actionsRef = useRef({ press, onCancel });
  actionsRef.current = { press, onCancel };
  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      const action = event.key === ' ' ? actionsRef.current.press : event.key === 'Escape' ? actionsRef.current.onCancel : null;
      if (action) {
        event.preventDefault();
        if (!event.repeat) {
          action();
        }
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, []);

  const status =
    step === 'asking'
      ? t('Allow the microphone')
      : step === 'counting'
        ? t('Get ready')
        : isRecording
          ? t('Recording')
          : length > 0
            ? t('It begins at {time}. The video plays without sound while you talk.', { time: formatTime(start, true) })
            : t('Press the button and talk.');

  return (
    <section aria-label={t('Record your voice')} className="shrink-0 space-y-3 border-t border-slate-200 px-4 pb-4 pt-3 dark:border-slate-800 [[data-sideways]_&]:w-[21rem] [[data-sideways]_&]:overflow-y-auto [[data-sideways]_&]:border-l [[data-sideways]_&]:border-t-0">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="font-bold leading-tight [font-stretch:112%]">{t('Record your voice')}</h2>
          <p role="status" className="text-sm text-slate-600 dark:text-slate-400">
            {status}
          </p>
        </div>
        <Button variant="ghost" className="h-11 px-3.5" onClick={onCancel}>
          {t('Cancel')}
        </Button>
      </div>
      <div aria-hidden className="h-1.5 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
        <span ref={levelRef} className="block h-full origin-left scale-x-0 bg-sky-600 dark:bg-sky-300" />
      </div>
      <button
        type="button"
        disabled={step === 'asking' || step === 'counting'}
        onClick={press}
        className={cn(
          'flex h-20 w-full items-center justify-center gap-2.5 rounded-lg text-lg font-bold text-white transition-colors [font-stretch:112%] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-950',
          isRecording ? 'bg-red-600 hover:bg-red-700' : 'bg-sky-600 hover:bg-sky-700 disabled:bg-slate-500 disabled:hover:bg-slate-500',
        )}
      >
        {step === 'counting' ? (
          <span className="text-3xl tabular-nums">{count}</span>
        ) : isRecording ? (
          <>
            <Square className="h-5 w-5 fill-current" aria-hidden />
            {t('Stop')}
            <span ref={clockRef} className="font-medium tabular-nums opacity-90 [font-stretch:100%]" />
          </>
        ) : (
          <>
            <Mic className="h-6 w-6" aria-hidden />
            {t('Record')}
          </>
        )}
      </button>
      {problem && (
        <p role="alert" className="text-sm font-medium text-red-700 dark:text-red-300">
          {t(PROBLEMS[problem])}
        </p>
      )}
    </section>
  );
};

export default RecordVoice;
