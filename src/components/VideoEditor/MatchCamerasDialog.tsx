import { useEffect, useRef, useState } from 'react';
import { uniqBy } from 'lodash-es';
import EditorDialog from '@/components/Editor/EditorDialog';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { noteError, noteStep } from '@/lib/report/lastSteps';
import { learnCameraMatch } from '@/lib/videoEditor/autoColor';
import { isSameKind } from '@/lib/videoEditor/lightPreview';
import { keepLut, toLookId } from '@/lib/videoEditor/luts';
import type { OpenMedia } from '@/lib/videoEditor/media';
import { getStripCell, loadStrip } from '@/lib/videoEditor/strips';
import { getVideoClips, updateClip } from '@/lib/videoEditor/timeline';
import { toSeconds, type Clip, type Media, type Timeline } from '@/lib/videoEditor/types';
import { cn } from '@/lib/utils';
import type { ChangeTimeline } from './useTimelineHistory';

interface MatchCamerasDialogProps {
  timeline: Timeline;
  byId: Record<string, Media | undefined>;
  getOpen: (id: string) => OpenMedia | undefined;
  /** Chosen already as the one that looks right. */
  first: Clip | undefined;
  onChange: ChangeTimeline;
  onMessage: (message: string) => void;
  onClose: () => void;
}

const getName = (media: Media | undefined): string => media?.name.replace(/\.[^.]+$/, '') ?? '';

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

/** Two clips of the same scene teach the editor how one camera sees what the other one does. */
const MatchCamerasDialog = ({ timeline, byId, getOpen, first, onChange, onMessage, onClose }: MatchCamerasDialogProps) => {
  const { t } = usePageText();
  const clips = uniqBy(getVideoClips(timeline), 'mediaId').filter(({ mediaId }) => byId[mediaId]?.strip);
  const [modelId, setModelId] = useState<string | null>(clips.find(({ mediaId }) => mediaId === first?.mediaId)?.id ?? null);
  const [otherId, setOtherId] = useState<string | null>(null);
  const [isWorking, setIsWorking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const model = clips.find(({ id }) => id === modelId);
  const other = clips.find(({ id }) => id === otherId);

  const match = async () => {
    if (!model || !other) {
      return;
    }
    setIsWorking(true);
    setProblem(null);
    // Lets the button show that it was pressed
    await new Promise((resolve) => window.setTimeout(resolve, 60));
    try {
      const found = await learnCameraMatch(timeline, model, other, ({ mediaId }) => byId[mediaId]);
      if (!found?.isSure) {
        setProblem(found ? 'These two clips look too different. Film the same thing with both cameras, in the same light.' : 'These clips are still getting ready. Try again in a moment.');
        setIsWorking(false);
        return;
      }
      const lut = await keepLut(t('{name} like {model}', { name: getName(byId[other.mediaId]), model: getName(byId[model.mediaId]) }), found.table);
      const open = getOpen(other.mediaId);
      const isFromCamera = ({ mediaId }: Clip) => {
        const media = getOpen(mediaId);
        return mediaId === other.mediaId || (open !== undefined && media !== undefined && isSameKind(open, media));
      };
      noteStep('matched two cameras');
      onChange((current) =>
        getVideoClips(current)
          .filter((clip) => isFromCamera(clip) && clip.mediaId !== model.mediaId)
          // What someone changed before was for the old colors
          .reduce((result, { id, grade }) => updateClip(result, id, { camera: { id: toLookId(lut), strength: 1 }, grade: grade?.clean ? { clean: grade.clean } : undefined }), current),
      );
      onMessage('The cameras match now. It was saved in My LUTs for your next videos.');
      onClose();
    } catch (error) {
      noteError(error);
      setProblem("That didn't work. Try again.");
      setIsWorking(false);
    }
  };

  const choose = (label: string, value: string | null, taken: string | null, onChoose: (id: string) => void) => (
    <fieldset>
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
                disabled={clip.id === taken}
                onClick={() => onChoose(clip.id)}
                className={cn('w-28 shrink-0 rounded-md border-2 border-transparent p-0.5 text-left disabled:opacity-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500', clip.id === value && 'border-sky-600 dark:border-sky-300')}
              >
                <Picture clip={clip} media={media} />
                <span className="mt-1 block truncate px-0.5 text-xs">{getName(media)}</span>
              </button>
            )
          );
        })}
      </div>
    </fieldset>
  );

  return (
    <EditorDialog title={t('Match cameras')} description={t('Film the same thing with both cameras, in the same light. A few seconds of something colorful is enough.')} onClose={onClose}>
      {problem && (
        <p role="alert" className="rounded-md bg-amber-100 px-3 py-2.5 text-sm text-amber-900">
          {t(problem)}
        </p>
      )}
      {choose(t('Which clip looks right?'), modelId, otherId, setModelId)}
      {choose(t('Which one should look like it?'), otherId, modelId, setOtherId)}
      <p className="text-sm text-slate-600 dark:text-slate-400">{t('If a camera films gray, choose its LUT in Camera first.')}</p>
      <Button variant="primary-cta" className="h-11 w-full" disabled={!model || !other || isWorking} onClick={() => void match()}>
        {isWorking ? t('Matching') : t('Match cameras')}
      </Button>
    </EditorDialog>
  );
};

export default MatchCamerasDialog;
