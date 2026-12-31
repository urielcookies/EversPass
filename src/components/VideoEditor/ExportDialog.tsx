import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '@nanostores/react';
import { union } from 'lodash-es';
import { Check, Download, FileDown, Images, Share2, SlidersHorizontal } from 'lucide-react';
import EditorDialog from '@/components/Editor/EditorDialog';
import SendToSession from '@/components/Editor/SendToSession';
import ReportLink from '@/components/Report/ReportLink';
import { Button } from '@/components/ui/button';
import { useAwake } from '@/hooks/useAwake';
import { usePageText } from '@/i18n/usePageText';
import { downloadBlob } from '@/lib/editor/download';
import {
  $exportSettings,
  changeExportSettings,
  estimateBytes,
  findBestSettings,
  findResolutions,
  FRAME_RATES,
  getExportSize,
  QUALITIES,
  readSpeed,
  RESOLUTIONS,
  type ExportSettings,
  type Quality,
  type Resolution,
} from '@/lib/videoEditor/exportSettings';
import { canSaveAac, exportVideo, type ExportProgress } from '@/lib/videoEditor/exportVideo';
import { findFrameRate } from '@/lib/videoEditor/frameRates';
import type { OpenMedia } from '@/lib/videoEditor/media';
import { noteError, noteStep } from '@/lib/report/lastSteps';
import { isComputer } from '@/lib/videoEditor/limits';
import { getFreeSpace, isStorageFull } from '@/lib/videoEditor/storage';
import { getLength } from '@/lib/videoEditor/timeline';
import { OFFERED_SHAPES, toSeconds, type Media, type Shape, type Timeline } from '@/lib/videoEditor/types';
import { getEditedAlbum } from '@/lib/albumEdit';
import { useOffline } from '@/hooks/useOffline';
import { mustStopOffline } from '@/lib/offline';
import { cn } from '@/lib/utils';
import { describeTime } from './describeTime';
import { formatBytes } from './formatBytes';
import { formatTime } from './formatTime';
import { useSendVideo } from './useSendVideo';
import { celebrate } from './videoMotion';

interface ExportDialogProps {
  projectId: string;
  name: string;
  timeline: Timeline;
  byId: Record<string, Media | undefined>;
  getMedia: (id: string) => OpenMedia | undefined;
  /** Picks good settings by itself, unless someone wants to choose. */
  isSimple: boolean;
  onShape: (shape: Shape) => void;
  /** To go on with it on another device. */
  onSaveProject: () => void;
  onClose: () => void;
}

type Step = { is: 'choosing'; problem?: string } | { is: 'exporting' } | { is: 'done'; file: File; address: string };

const RESOLUTION_NAMES: Record<Resolution, string> = { 720: '720p', 1080: '1080p', 1440: '2K', 2160: '4K' };
const SHAPE_NAMES: Record<Shape, string> = { landscape: 'Landscape', portrait: 'Portrait', square: 'Square' };
const QUALITY_NAMES: Record<Quality, string> = { small: 'Smaller file', balanced: 'Balanced', best: 'Best' };

/** Seconds. Phones can run out of battery on the way. */
const LONG_EXPORT = 300;

const getFileName = (name: string): string => `${name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'video'}.mp4`;

interface ChoicesProps<T extends string | number> {
  label: string;
  items: readonly T[];
  value: T;
  getName: (item: T) => string;
  isDisabled?: (item: T) => boolean;
  onChange: (item: T) => void;
}

const Choices = <T extends string | number>({ label, items, value, getName, isDisabled, onChange }: ChoicesProps<T>) => (
  <fieldset>
    <legend className="mb-1.5 text-sm text-slate-600 dark:text-slate-400">{label}</legend>
    <div className="flex flex-wrap gap-1.5">
      {items.map((item) => (
        <button
          key={item}
          type="button"
          aria-pressed={item === value}
          disabled={isDisabled?.(item)}
          onClick={() => onChange(item)}
          className={cn(
            'h-10 rounded-md border px-3.5 text-sm font-semibold transition-colors disabled:cursor-default disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500',
            item === value
              ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-950'
              : 'border-slate-200 bg-slate-50 hover:border-slate-400 dark:border-slate-700 dark:bg-slate-950 dark:hover:border-slate-500',
          )}
        >
          {getName(item)}
        </button>
      ))}
    </div>
  </fieldset>
);

const ExportDialog = ({ projectId, name, timeline, byId, getMedia, isSimple, onShape, onSaveProject, onClose }: ExportDialogProps) => {
  const { t } = usePageText();
  const saved = useStore($exportSettings);
  /** What someone chose here in the simple mode. It doesn't change what the other one remembers. */
  const [chosen, setChosen] = useState<ExportSettings | null>(null);
  const [step, setStep] = useState<Step>({ is: 'choosing' });
  const [progress, setProgress] = useState<ExportProgress>({ done: 0, secondsLeft: null });
  const [canMake, setCanMake] = useState<Resolution[] | null>(null);
  const [clipRate, setClipRate] = useState(30);
  const [freeSpace, setFreeSpace] = useState<number | null>(null);
  const stopRef = useRef<AbortController | null>(null);

  /** The short side of the sharpest clip. */
  const sharpest = useMemo(
    () => Math.max(0, ...timeline.clips.map(({ mediaId }) => Math.min(byId[mediaId]?.width ?? 0, byId[mediaId]?.height ?? 0))),
    [byId, timeline.clips],
  );
  const settings = isSimple ? (chosen ?? findBestSettings(canMake ?? RESOLUTIONS, sharpest)) : saved;
  const hasChoices = !isSimple || chosen !== null || canMake?.length === 0;
  const changeSettings = (change: Partial<ExportSettings>) => {
    if (isSimple) {
      setChosen({ ...settings, ...change });
    } else {
      changeExportSettings(change);
    }
  };

  const length = getLength(timeline);
  const rate = settings.frameRate === 'match' ? clipRate : settings.frameRate;
  const { width, height } = getExportSize(timeline.shape, settings.resolution);
  /** Our own decoder reads some clips, which takes much longer than any export before. */
  const isSlow = timeline.clips.some(({ mediaId }) => byId[mediaId]?.isUnreadable);
  const speed = isSlow ? null : readSpeed(settings.resolution);
  /** How long it takes here, as far as anyone knows. */
  const seconds = speed === null ? null : (toSeconds(length) * rate) / speed;
  const size = estimateBytes(settings, rate, length);
  const isExporting = step.is === 'exporting';

  useEffect(() => {
    void findResolutions(timeline.shape).then((found) => {
      setCanMake(found);
      const largest = found.at(-1);
      if (largest && !found.includes($exportSettings.get().resolution)) {
        changeExportSettings({ resolution: largest });
      }
    });
    void findFrameRate(timeline, getMedia).then(setClipRate);
    void getFreeSpace().then(setFreeSpace);
  }, [getMedia, timeline]);

  useEffect(() => () => stopRef.current?.abort(), []);

  // Some browsers have to download a sound encoder, so it starts while the size is still being chosen
  const hasSound = timeline.clips.some(({ mediaId }) => getMedia(mediaId)?.audio);
  useEffect(() => {
    if (hasSound) {
      void canSaveAac();
    }
  }, [hasSound]);

  const resultRef = useRef<HTMLVideoElement>(null);
  const isDone = step.is === 'done';
  const isAway = useOffline();
  const [album] = useState(() => getEditedAlbum(projectId));
  const { sending, choose, send, sendBack, stop: stopSending, reset } = useSendVideo();
  const isBusy = isExporting || sending.is === 'sending';
  useLayoutEffect(() => {
    if (isDone && resultRef.current) {
      return celebrate(resultRef.current);
    }
  }, [isDone]);

  const address = step.is === 'done' ? step.address : null;
  useEffect(() => () => void (address && URL.revokeObjectURL(address)), [address]);

  // The phone's back button closes the project, and nobody would see the export anymore
  useEffect(() => () => stopRef.current?.abort(), []);

  useAwake(isBusy);
  useEffect(() => {
    if (!isBusy) {
      return;
    }
    const handleBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [isBusy]);

  const albumUrl = album && sending.is === 'sent' ? album.url : null;
  useEffect(() => {
    if (albumUrl) {
      window.location.assign(albumUrl);
    }
  }, [albumUrl]);

  const start = async () => {
    const stop = new AbortController();
    stopRef.current = stop;
    setProgress({ done: 0, secondsLeft: null });
    setStep({ is: 'exporting' });
    noteStep('started an export');
    try {
      const file = await exportVideo({
        timeline,
        getMedia,
        settings,
        name: getFileName(name),
        signal: stop.signal,
        onProgress: setProgress,
      });
      noteStep('finished an export');
      setStep({ is: 'done', file, address: URL.createObjectURL(file) });
    } catch (error) {
      if (stop.signal.aborted) {
        noteStep('stopped an export');
        setStep({ is: 'choosing' });
        return;
      }
      noteError(error);
      noteStep('something failed');
      // The message says to choose another size
      changeSettings({});
      const isSmallest = settings.resolution === canMake?.[0];
      setStep({
        is: 'choosing',
        problem: isStorageFull(error)
          ? "This device doesn't have enough free space for this video. Free some up, or choose a smaller size."
          : isSmallest
            ? "This device couldn't finish the video. Close other apps and try again, or make it on a computer."
            : "The video couldn't be finished. Try again, or choose a smaller size.",
      });
    }
  };

  const share = async (file: File) => {
    try {
      await navigator.share({ files: [file] });
    } catch {
      // They closed the share menu
    }
  };

  if (step.is === 'done') {
    if (sending.is === 'choosing') {
      return <SendToSession count={1} videoBytes={step.file.size} onSend={(choice) => void send(step.file, choice)} onClose={reset} />;
    }
    if (sending.is === 'sending') {
      const percent = Math.floor(sending.done * 100);
      return (
        <EditorDialog title={t('Sending your video')} description={t('It goes to {name}. Keep this page open until it finishes.', { name: sending.name })} onClose={onClose} canClose={false}>
          <p className="display text-6xl tabular-nums" role="status">
            {percent}%
          </p>
          <div role="progressbar" aria-label={t('Sending your video')} aria-valuenow={percent} className="h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
            <div className="h-full origin-left bg-sky-600 transition-transform duration-300 dark:bg-sky-300" style={{ transform: `scaleX(${sending.done})` }} />
          </div>
          {sending.done >= 1 && <p className="text-sm text-slate-600 dark:text-slate-400">{t('Almost done. The album is saving it.')}</p>}
          <Button variant="ghost" className="h-11 w-full" onClick={stopSending}>
            {t('Stop')}
          </Button>
        </EditorDialog>
      );
    }
    const canShare = navigator.canShare?.({ files: [step.file] }) === true;
    return (
      <EditorDialog title={t('Your video is ready')} description={`${width} × ${height}, ${formatTime(length)}, ${formatBytes(step.file.size)}`} onClose={onClose}>
        <video ref={resultRef} src={step.address} controls playsInline style={{ aspectRatio: width / height }} className="max-h-[46dvh] w-full rounded-md bg-black" />
        <div className="flex gap-2">
          {canShare && (
            <Button variant="secondary-cta" className="h-12 flex-1" onClick={() => void share(step.file)}>
              <Share2 />
              {t('Share')}
            </Button>
          )}
          <Button variant="primary-cta" className="h-12 flex-1" onClick={() => downloadBlob(step.file, step.file.name)}>
            <Download />
            {t('Download')}
          </Button>
        </div>
        {sending.is === 'sent' ? (
          <p role="status" className="flex items-center justify-between gap-3 rounded-md bg-slate-100 py-1 pl-3 pr-1 text-sm dark:bg-slate-800">
            <span className="min-w-0 truncate">{t("It's in {name} now.", { name: sending.name })}</span>
            <a href={sending.url} target="_blank" rel="noreferrer" className="flex h-10 shrink-0 items-center rounded px-3 font-semibold text-sky-700 dark:text-sky-300">
              {t('Open the album')}
            </a>
          </p>
        ) : (
          <>
            {sending.is === 'failed' && (
              <p role="alert" className="rounded-md bg-amber-100 px-3 py-2.5 text-sm text-amber-900">
                {t(sending.reason)} <ReportLink area="video" className="underline" />
              </p>
            )}
            <Button variant="secondary-cta" aria-disabled={isAway || undefined} className={cn('h-11 w-full', isAway && 'opacity-50')} onClick={() => !mustStopOffline(t('Sending to an album needs internet.')) && (album ? void sendBack(step.file, album) : choose())}>
              <Images />
              {album ? t('Save to {name}', { name: album.name }) : t('Send to album')}
            </Button>
          </>
        )}
      </EditorDialog>
    );
  }

  if (isExporting) {
    const percent = Math.floor(progress.done * 100);
    return (
      <EditorDialog
        title={t('Making your video')}
        description={t('Keep this page open until it finishes. Phones can stop it if you switch apps.')}
        onClose={onClose}
        canClose={false}
      >
        <div className="flex items-end justify-between gap-4">
          <p className="display text-6xl tabular-nums">{percent}%</p>
          <p className="pb-1 text-right text-sm tabular-nums text-slate-600 dark:text-slate-400" role="status">
            {progress.secondsLeft === null ? t('Getting started') : t('{time} left', { time: describeTime(t, progress.secondsLeft) })}
          </p>
        </div>
        <div
          role="progressbar"
          aria-label={t('Making your video')}
          aria-valuenow={percent}
          className="h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800"
        >
          <div className="h-full origin-left bg-sky-600 transition-transform duration-300 dark:bg-sky-300" style={{ transform: `scaleX(${progress.done})` }} />
        </div>
        <Button variant="ghost" className="h-11 w-full" onClick={() => stopRef.current?.abort()}>
          {t('Stop')}
        </Button>
      </EditorDialog>
    );
  }

  return (
    <EditorDialog title={t('Export your video')} description={t('It saves as an MP4, which plays almost everywhere. Then you can download it, share it, or send it to one of your albums.')} onClose={onClose}>
      {step.problem && (
        <p role="alert" className="rounded-md bg-amber-100 px-3 py-2.5 text-sm text-amber-900">
          {t(step.problem)}{' '}
          <ReportLink area="video" kind="export" className="underline" />
        </p>
      )}
      <Choices label={t('Video shape')} items={union(OFFERED_SHAPES, [timeline.shape])} value={timeline.shape} getName={(item) => t(SHAPE_NAMES[item])} onChange={onShape} />
      {hasChoices && (
        <>
          <Choices
            label={t('Resolution')}
            items={RESOLUTIONS}
            value={settings.resolution}
            getName={(item) => RESOLUTION_NAMES[item]}
            isDisabled={(item) => canMake !== null && !canMake.includes(item)}
            onChange={(resolution) => changeSettings({ resolution })}
          />
          {canMake !== null && canMake.length < RESOLUTIONS.length && (
            <p className="!mt-2 text-sm text-slate-600 dark:text-slate-400">
              {canMake.length > 0
                ? t("This device can't make the larger sizes. You can on a computer.")
                : t("This browser can't make videos. Update it, or open EversPass in Chrome.")}
            </p>
          )}
          {sharpest > 0 && settings.resolution > sharpest && (
            <p className="!mt-2 text-sm text-slate-600 dark:text-slate-400">
              {t("Your clips are smaller than this, so the file gets bigger but it won't look sharper.")}
            </p>
          )}
          <Choices
            label={t('Frames per second')}
            items={FRAME_RATES}
            value={settings.frameRate}
            getName={(item) => (item === 'match' ? t('Like your clips ({rate})', { rate: Math.round(clipRate) }) : String(item))}
            onChange={(frameRate) => changeSettings({ frameRate })}
          />
          <Choices
            label={t('Quality')}
            items={QUALITIES}
            value={settings.quality}
            getName={(item) => t(QUALITY_NAMES[item])}
            onChange={(quality) => changeSettings({ quality })}
          />
        </>
      )}
      <div className="flex items-baseline justify-between gap-4 border-t border-slate-200 pt-4 dark:border-slate-700">
        <p className="text-sm tabular-nums text-slate-600 dark:text-slate-400">
          {width} × {height}, {formatTime(length)}
          {seconds !== null && <span className="block">{t('{time} on this device', { time: describeTime(t, seconds) })}</span>}
        </p>
        <p className="shrink-0 text-xl font-bold tabular-nums [font-stretch:112%]">
          {t('About {size}', { size: formatBytes(size) })}
        </p>
      </div>
      {freeSpace !== null && freeSpace < size && (
        <p role="status" className="rounded-md bg-amber-100 px-3 py-2.5 text-sm text-amber-900">
          {t("This device has room for about {free}, so this video may not fit. Free some up, or choose a smaller size.", { free: formatBytes(freeSpace) })}
        </p>
      )}
      {(isSlow || (!isComputer && seconds !== null && seconds > LONG_EXPORT)) && (
        <p className="text-sm text-slate-600 dark:text-slate-400">{t('This one takes a while. Plug your device in and keep this page open.')}</p>
      )}
      <Button variant="primary-cta" className="h-12 w-full text-base" disabled={canMake?.length === 0 || (isSimple && canMake === null)} onClick={() => void start()}>
        <Check />
        {t('Make video')}
      </Button>
      {!hasChoices && (
        <Button variant="ghost" className="h-11 w-full" onClick={() => changeSettings({})}>
          <SlidersHorizontal />
          {t('More options')}
        </Button>
      )}
      <Button variant="ghost" className={cn('h-11 w-full', !hasChoices && '!mt-1')} onClick={onSaveProject}>
        <FileDown />
        {t('Save the project as a file')}
      </Button>
    </EditorDialog>
  );
};

export default ExportDialog;
