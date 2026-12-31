import { useEffect, useRef, useState } from 'react';
import { uniq, uniqBy, without } from 'lodash-es';
import { Check } from 'lucide-react';
import EditorDialog from '@/components/Editor/EditorDialog';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { cn } from '@/lib/utils';
import { noteError, noteStep } from '@/lib/report/lastSteps';
import { alignClip, findPlace, getAnchor, getDoubled, muteClips, suggestClips } from '@/lib/videoEditor/alignClips';
import { getHeardPart, hearFile, type HeardFile } from '@/lib/videoEditor/hearFile';
import type { OpenMedia } from '@/lib/videoEditor/media';
import { getTrack } from '@/lib/videoEditor/timeline';
import { toSeconds, type Clip, type Media, type Timeline } from '@/lib/videoEditor/types';
import ClipPicture from './ClipPicture';
import { formatDuration, formatTime } from './formatTime';
import type { ChangeTimeline } from './useTimelineHistory';

interface AlignDialogProps {
  timeline: Timeline;
  /** Every clip whose sound can be compared. */
  clips: Clip[];
  selectedIds: string[];
  byId: Record<string, Media | undefined>;
  getOpen: (id: string) => OpenMedia | undefined;
  onChange: ChangeTimeline;
  onWorkingChange: (isWorking: boolean) => void;
  onClose: () => void;
}

interface Result {
  /** The clips that fit together now, with the one that stayed. */
  ids: string[];
  /** The one that should be heard. */
  keptId: string;
  /** Files where nobody could say where they fit. */
  unsure: string[];
  /** Files that fit to a part that isn't in the video. */
  outside: string[];
}

const [PICTURE_WIDTH, PICTURE_HEIGHT] = [88, 48];
const PROBLEM = 'rounded-md bg-amber-100 px-3 py-2.5 text-sm text-amber-900';

const getName = (media: Media | undefined): string => media?.name.replace(/\.[^.]+$/, '') ?? '';

/** Puts recordings of the same moment where their sound fits together. */
const AlignDialog = ({ timeline, clips, selectedIds, byId, getOpen, onChange, onWorkingChange, onClose }: AlignDialogProps) => {
  const { t } = usePageText();
  const [chosenIds, setChosenIds] = useState(() => suggestClips(clips, selectedIds));
  const [done, setDone] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const stopRef = useRef<AbortController | null>(null);
  useEffect(() => () => stopRef.current?.abort(), []);

  const chosen = clips.filter(({ id }) => chosenIds.includes(id));
  const anchor = getAnchor(chosen);
  const isSoundOnly = ({ trackId }: Clip) => getTrack(timeline, trackId)?.kind === 'music';

  const align = async () => {
    const moving = chosen.filter((clip) => clip !== anchor);
    if (!anchor || moving.length === 0) {
      return;
    }
    if (moving.some(({ trackId }) => getTrack(timeline, trackId)?.isLocked)) {
      setProblem('That track is locked.');
      return;
    }
    const files = uniqBy(chosen, 'mediaId').map((clip) => ({ clip, track: getOpen(clip.mediaId)?.audio, part: getHeardPart(clip, byId[clip.mediaId]?.duration ?? 0) }));
    if (files.some(({ track }) => !track)) {
      setProblem('These clips are still getting ready. Try again in a moment.');
      return;
    }
    const stop = new AbortController();
    stopRef.current = stop;
    setProblem(null);
    setDone(0);
    onWorkingChange(true);
    try {
      const total = files.reduce((sum, { part }) => sum + part.to - part.from, 0);
      const heard = new Map<string, HeardFile>();
      let passed = 0;
      for (const { clip, track, part } of files) {
        const length = part.to - part.from;
        if (track) {
          heard.set(clip.mediaId, await hearFile(track, part, { signal: stop.signal, onProgress: (share) => setDone((passed + length * share) / total) }));
        }
        passed += length;
      }
      let next = timeline;
      const ids = [anchor.id];
      const unsure: string[] = [];
      const outside: string[] = [];
      for (const clip of moving) {
        const [first, second] = [heard.get(anchor.mediaId), heard.get(clip.mediaId)];
        const place = clip.mediaId === anchor.mediaId ? 0 : first && second ? await findPlace(first, second) : null;
        stop.signal.throwIfAborted();
        const moved = place === null ? null : alignClip(next, anchor.id, clip.id, place, byId);
        if (moved) {
          next = moved;
          ids.push(clip.id);
        } else {
          (place === null ? unsure : outside).push(getName(byId[clip.mediaId]));
        }
      }
      if (ids.length > 1) {
        noteStep('aligned clips by their sound');
        onChange(() => next);
      }
      const kept = chosen.find((clip) => ids.includes(clip.id) && isSoundOnly(clip)) ?? anchor;
      setResult({ ids, keptId: kept.id, unsure: uniq(unsure), outside: uniq(outside) });
    } catch (error) {
      if (!stop.signal.aborted) {
        noteError(error);
        setProblem("That didn't work. Try again.");
      }
    } finally {
      setDone(null);
      onWorkingChange(false);
    }
  };

  if (result) {
    const doubled = result.ids.length > 1 ? getDoubled(timeline, result.ids, result.keptId) : [];
    const kept = timeline.clips.find(({ id }) => id === result.keptId);
    const hasMoved = result.ids.length > 1;
    return (
      <EditorDialog
        title={t(hasMoved ? 'Your clips line up now' : 'Nothing was moved')}
        description={t(hasMoved ? 'Press play to hear them together. Undo puts them back.' : "It's better to leave them than to guess.")}
        onClose={onClose}
      >
        {result.unsure.length > 0 && (
          <p role="alert" className={PROBLEM}>
            {t("It isn't clear where {names} fits. It has to be a recording of the same moment, with at least a few seconds that both can hear.", { names: result.unsure.join(', ') })}
          </p>
        )}
        {result.outside.length > 0 && (
          <p role="alert" className={PROBLEM}>
            {t('{names} fits, but to a part that was cut away from your video.', { names: result.outside.join(', ') })}
          </p>
        )}
        {doubled.length > 0 && kept && (
          <>
            <p className="text-sm">{t('The same sound plays more than once now. Do you want to hear only {name}?', { name: getName(byId[kept.mediaId]) })}</p>
            <Button
              variant="primary-cta"
              className="h-auto min-h-11 w-full whitespace-normal py-2"
              onClick={() => {
                onChange((current) => muteClips(current, doubled));
                onClose();
              }}
            >
              {t('Turn off the other sound')}
            </Button>
          </>
        )}
        <Button variant={doubled.length > 0 ? 'secondary-cta' : 'primary-cta'} className="h-11 w-full" onClick={onClose}>
          {t(doubled.length > 0 ? 'Keep all of it' : 'Done')}
        </Button>
      </EditorDialog>
    );
  }

  const percent = Math.floor((done ?? 0) * 100);
  if (done !== null) {
    return (
      <EditorDialog title={t('Listening to your clips')} description={t('It happens on this device. Nothing is uploaded.')} onClose={() => stopRef.current?.abort()} canClose={false}>
        <p className="display text-6xl tabular-nums" role="status">
          {percent}%
        </p>
        <div role="progressbar" aria-label={t('Listening to your clips')} aria-valuenow={percent} className="h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
          <div className="h-full origin-left bg-sky-600 transition-transform duration-300 dark:bg-sky-300" style={{ transform: `scaleX(${done})` }} />
        </div>
        <Button variant="ghost" className="h-11 w-full" onClick={() => stopRef.current?.abort()}>
          {t('Stop')}
        </Button>
      </EditorDialog>
    );
  }

  return (
    <EditorDialog title={t('Auto align')} description={t('Finds where recordings of the same moment fit together, by their sound. For a separate microphone, or several phones.')} onClose={onClose}>
      {problem && (
        <p role="alert" className={PROBLEM}>
          {t(problem)}
        </p>
      )}
      <fieldset className="min-w-0">
        <legend className="mb-2 text-sm font-semibold">{t('Which ones recorded the same moment?')}</legend>
        <div className="max-h-[40dvh] space-y-1.5 overflow-y-auto pr-1 [scrollbar-width:thin]">
          {clips.map((clip) => {
            const media = byId[clip.mediaId];
            const isChosen = chosenIds.includes(clip.id);
            return (
              media && (
                <button
                  key={clip.id}
                  type="button"
                  role="checkbox"
                  aria-checked={isChosen}
                  onClick={() => setChosenIds(isChosen ? without(chosenIds, clip.id) : [...chosenIds, clip.id])}
                  className={cn(
                    'flex w-full items-center gap-3 rounded-md border-2 border-slate-200 p-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:border-slate-700',
                    isChosen && 'border-sky-600 dark:border-sky-300',
                  )}
                >
                  <span className="relative shrink-0 overflow-hidden rounded-sm bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-300" style={{ width: PICTURE_WIDTH, height: PICTURE_HEIGHT }}>
                    <ClipPicture
                      media={media}
                      offset={toSeconds(clip.offset)}
                      pixelsPerSecond={PICTURE_WIDTH / toSeconds(clip.duration)}
                      width={PICTURE_WIDTH}
                      height={PICTURE_HEIGHT}
                      from={0}
                      to={PICTURE_WIDTH}
                      isSound={isSoundOnly(clip)}
                    />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{getName(media)}</span>
                    <span className="block text-xs text-slate-600 dark:text-slate-400">
                      {t('At {time}', { time: formatTime(clip.start) })}, {formatDuration(clip.duration)}
                      {chosen.length > 1 && clip === anchor && `, ${t('stays where it is')}`}
                    </span>
                  </span>
                  {isChosen && <Check aria-hidden className="mr-1 h-5 w-5 shrink-0 text-sky-700 dark:text-sky-300" />}
                </button>
              )
            );
          })}
        </div>
      </fieldset>
      <Button variant="primary-cta" className="h-11 w-full" disabled={chosen.length < 2} onClick={() => void align()}>
        {chosen.length < 2 ? t('Choose at least two') : t('Align {count} clips', { count: chosen.length })}
      </Button>
    </EditorDialog>
  );
};

export default AlignDialog;
