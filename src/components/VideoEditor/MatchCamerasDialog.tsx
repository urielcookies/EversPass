import { useEffect, useRef, useState } from 'react';
import { maxBy, uniqBy } from 'lodash-es';
import EditorDialog from '@/components/Editor/EditorDialog';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { noteError, noteStep } from '@/lib/report/lastSteps';
import { learnCameraMatch } from '@/lib/videoEditor/autoColor';
import { recallMatch, rememberMatch } from '@/lib/videoEditor/cameraMatch';
import type { CameraGroup } from '@/lib/videoEditor/cameraName';
import { getLog } from '@/lib/videoEditor/looks';
import { getStripCell, loadStrip } from '@/lib/videoEditor/strips';
import { updateClip } from '@/lib/videoEditor/timeline';
import { toSeconds, type CameraMatch, type Clip, type Media, type Timeline } from '@/lib/videoEditor/types';
import { cn } from '@/lib/utils';
import { Chips } from './controls';
import type { ChangeTimeline } from './useTimelineHistory';

interface MatchCamerasDialogProps {
  timeline: Timeline;
  byId: Record<string, Media | undefined>;
  groups: CameraGroup[];
  /** The selected clip, which is most likely the one to match. */
  first: Clip | undefined;
  onChange: ChangeTimeline;
  onMessage: (message: string) => void;
  onClose: () => void;
}

const Picture = ({ clip, media }: { clip: Clip; media: Media }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { strip, stripCount = 1, duration } = media;
  useEffect(() => {
    let isCurrent = true;
    void (strip && loadStrip(strip).then((bitmap) => {
      const canvas = canvasRef.current;
      if (!isCurrent || !canvas) {
        return;
      }
      const { x, y, width, height } = getStripCell(bitmap, stripCount, toSeconds(clip.offset + clip.duration / 2), toSeconds(duration));
      Object.assign(canvas, { width, height });
      canvas.getContext('2d')?.drawImage(bitmap, x, y, width, height, 0, 0, width, height);
    }, () => undefined));
    return () => {
      isCurrent = false;
    };
  }, [clip.duration, clip.offset, duration, strip, stripCount]);
  return <canvas ref={canvasRef} aria-hidden className="aspect-video w-full rounded-sm bg-slate-200 object-cover dark:bg-slate-800" />;
};

interface ClipChoiceProps {
  label: string;
  clips: readonly Clip[];
  byId: Record<string, Media | undefined>;
  value: string | null;
  onChoose: (id: string) => void;
}

/** A row of clips to choose one from, by its picture. */
export const ClipChoice = ({ label, clips, byId, value, onChoose }: ClipChoiceProps) => (
  <fieldset className="min-w-0">
    <legend className="mb-2 text-sm font-semibold">{label}</legend>
    <div className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:thin]">
      {clips.map((clip) => {
        const media = byId[clip.mediaId];
        return (
          media && (
            <button
              key={clip.id}
              type="button"
              aria-pressed={clip.id === value}
              onClick={() => onChoose(clip.id)}
              className={cn('w-28 shrink-0 rounded-md border-2 border-transparent p-0.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500', clip.id === value && 'border-sky-600 dark:border-sky-300')}
            >
              <Picture clip={clip} media={media} />
              <span className="mt-1 block truncate px-0.5 text-xs">{media.name.replace(/\.[^.]+$/, '')}</span>
            </button>
          )
        );
      })}
    </div>
  </fieldset>
);

/** One camera is the source, and the others learn from the same moment how to look like it. */
const MatchCamerasDialog = ({ timeline, byId, groups, first, onChange, onMessage, onClose }: MatchCamerasDialogProps) => {
  const { t } = usePageText();
  const unnamed = groups.filter(({ name }) => name === null);
  const getName = ({ name, key }: CameraGroup): string =>
    name ?? (unnamed.length > 1 ? t('Other camera {number}', { number: unnamed.findIndex((group) => group.key === key) + 1 }) : t('Other camera'));
  const isMatchedTo = (group: CameraGroup, model: CameraGroup) => group.clips.every(({ match }) => match !== undefined && match.to === model.name);

  const [modelKey, setModelKey] = useState(() => {
    const others = groups.length > 2 || !first ? groups : groups.filter(({ clips }) => !clips.some(({ id }) => id === first.id));
    return (maxBy(others, ({ clips }) => clips.length) ?? groups[0]).key;
  });
  const model = groups.find(({ key }) => key === modelKey) ?? groups[0];
  const others = groups.filter(({ key }) => key !== model.key);
  const [otherKey, setOtherKey] = useState<string | null>(null);
  const other = others.find(({ key }) => key === otherKey) ?? others.find((group) => !isMatchedTo(group, model)) ?? others[0];
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [isWorking, setIsWorking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const getClips = ({ clips }: CameraGroup) => uniqBy(clips, 'mediaId').filter(({ mediaId }) => byId[mediaId]?.strip);
  const getChosen = (group: CameraGroup) => getClips(group).find(({ id }) => id === chosen[group.key]) ?? (getClips(group).length === 1 ? getClips(group)[0] : undefined);
  const [modelClip, otherClip] = [getChosen(model), other && getChosen(other)];
  const remembered = other && !isMatchedTo(other, model) ? recallMatch(other.name, model.name) : null;

  const apply = (match: CameraMatch | undefined) => {
    const ids = other.clips.map(({ id }) => id);
    // It looks like the other camera now, so the same LUT fits
    const camera = match ? model.clips[0].camera : undefined;
    if (match) {
      noteStep('matched two cameras');
    }
    onChange((current) =>
      current.clips
        .filter(({ id }) => ids.includes(id))
        // What someone changed before was for the old colors
        .reduce((result, { id, grade }) => updateClip(result, id, { match, camera, grade: grade?.clean ? { clean: grade.clean } : undefined }), current),
    );
    setProblem(null);
    if (!match) {
      return;
    }
    onMessage(t('{camera} looks like {model} now.', { camera: getName(other), model: getName(model) }));
    if (others.every((group) => group.key === other.key || isMatchedTo(group, model))) {
      onClose();
    } else {
      setOtherKey(null);
    }
  };

  const match = async () => {
    if (!modelClip || !otherClip) {
      return;
    }
    setIsWorking(true);
    setProblem(null);
    // Lets the button show that it was pressed
    await new Promise((resolve) => window.setTimeout(resolve, 60));
    try {
      const found = await learnCameraMatch(timeline, modelClip, otherClip, ({ mediaId }) => byId[mediaId]);
      if (!found?.isSure) {
        setProblem(found ? 'These two clips look too different. Film the same thing with both cameras, in the same light.' : 'These clips are still getting ready. Try again in a moment.');
        return;
      }
      const learned: CameraMatch = { to: model.name, factors: found.factors, log: getLog(modelClip, byId[modelClip.mediaId]?.log) };
      rememberMatch(other.name, learned);
      apply(learned);
    } catch (error) {
      noteError(error);
      setProblem("That didn't work. Try again.");
    } finally {
      setIsWorking(false);
    }
  };

  const cameraChoice = (label: string, from: CameraGroup[], value: string, onChoose: (key: string) => void) => (
    <div>
      <p className="mb-2 text-sm font-semibold">{label}</p>
      <Chips<string> label={label} items={from.map((group) => ({ value: group.key, name: getName(group) }))} value={value} onChange={onChoose} />
    </div>
  );
  const choose = (group: CameraGroup) => (
    <ClipChoice label={t('Same moment, {camera}', { camera: getName(group) })} clips={getClips(group)} byId={byId} value={getChosen(group)?.id ?? null} onChoose={(id) => setChosen((current) => ({ ...current, [group.key]: id }))} />
  );

  return (
    <EditorDialog title={t('Match cameras')} description={t('Makes what one camera filmed look like the other. Do this first, before your LUTs.')} onClose={onClose}>
      {problem && (
        <p role="alert" className="rounded-md bg-amber-100 px-3 py-2.5 text-sm text-amber-900">
          {t(problem)}
        </p>
      )}
      {cameraChoice(t('Main camera, the one that looks right'), groups, model.key, (key) => {
        setModelKey(key);
        setOtherKey(null);
      })}
      {other && (
        <>
          {others.length > 1 && cameraChoice(t('Camera to match'), others, other.key, setOtherKey)}
          {choose(model)}
          {choose(other)}
          <p className="text-sm text-slate-600 dark:text-slate-400">{t('Choose two clips of the same thing in the same light. It changes every clip from {camera}.', { camera: getName(other) })}</p>
          {isMatchedTo(other, model) && (
            <p className="flex items-center justify-between gap-3 text-sm font-semibold">
              {t('{camera} is matched to {model}', { camera: getName(other), model: getName(model) })}
              <button type="button" onClick={() => apply(undefined)} className="h-9 shrink-0 text-sky-700 dark:text-sky-300">
                {t('Take it away')}
              </button>
            </p>
          )}
          <Button variant="primary-cta" className="h-auto min-h-11 w-full whitespace-normal py-2" disabled={!modelClip || !otherClip || isWorking} onClick={() => void match()}>
            {isWorking ? t('Matching') : t('Match {camera} to {model}', { camera: getName(other), model: getName(model) })}
          </Button>
          {remembered && (
            <Button variant="secondary-cta" className="h-11 w-full" disabled={isWorking} onClick={() => apply(remembered)}>
              {t('Use the match from last time')}
            </Button>
          )}
        </>
      )}
    </EditorDialog>
  );
};

export default MatchCamerasDialog;
