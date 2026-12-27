import { useRef, useState } from 'react';
import { uniq } from 'lodash-es';
import { AudioWaveform, Vibrate } from 'lucide-react';
import EditorDialog from '@/components/Editor/EditorDialog';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { noteError, noteStep } from '@/lib/report/lastSteps';
import { cleanVoice, measureMotion } from '@/lib/videoEditor/improve';
import type { OpenMedia } from '@/lib/videoEditor/media';
import type { Player } from '@/lib/videoEditor/player';
import { getVideoClips, updateClip } from '@/lib/videoEditor/timeline';
import { toSeconds, type Clip, type Media, type Timeline } from '@/lib/videoEditor/types';
import { Chips, type Tool } from './controls';
import type { ToolTray } from './ToolTabs';
import type { ChangeTimeline } from './useTimelineHistory';

type Made = Pick<Media, 'motion' | 'cleanSound'>;

interface ImproveToolsOptions {
  timeline: Timeline;
  byId: Record<string, Media | undefined>;
  getOpen: (id: string) => OpenMedia | undefined;
  /** The selected clip, when it has a picture. */
  target: Clip | undefined;
  /** The selected clip or voice, when it can be heard. */
  voice: Clip | undefined;
  /** That one, or the clip that shows. */
  getVoice: () => Clip | undefined;
  player: Player | null;
  keep: (id: string, made: Made) => Promise<void>;
  onWorkingChange: (isWorking: boolean) => void;
  change: ChangeTimeline;
  endStep: () => void;
  onSelect: (id: string | null) => void;
  onMessage: (message: string) => void;
}

const STRENGTHS = [
  { value: 0, name: 'None' },
  { value: 0.3, name: 'A little' },
  { value: 0.6, name: 'Medium' },
  { value: 1, name: 'A lot' },
];

/** Repairs what the camera got wrong: hands that shake, and voices in noise. */
export const useImproveTools = ({ timeline, byId, getOpen, target, voice, getVoice, player, keep, onWorkingChange, change, endStep, onSelect, onMessage }: ImproveToolsOptions) => {
  const { t } = usePageText();
  const [isTrayOpen, setIsTrayOpen] = useState(false);
  const [work, setWork] = useState<{ title: string; done: number } | null>(null);
  const stopRef = useRef<AbortController | null>(null);

  /** Goes through whole files, one after another. Says whether all of them worked. */
  const run = async (title: string, ids: string[], make: (open: OpenMedia, options: Parameters<typeof measureMotion>[1]) => Promise<Made | null>): Promise<boolean> => {
    if (ids.length === 0) {
      return true;
    }
    const stop = new AbortController();
    stopRef.current = stop;
    player?.pause();
    onWorkingChange(true);
    setWork({ title, done: 0 });
    const total = ids.reduce((sum, id) => sum + (byId[id]?.duration ?? 0), 0);
    let passed = 0;
    let failed = 0;
    try {
      for (const id of ids) {
        const open = getOpen(id);
        const duration = byId[id]?.duration ?? 0;
        const made = open
          ? await make(open, { length: toSeconds(duration), signal: stop.signal, onProgress: (done) => setWork({ title, done: (passed + duration * done) / total }) }).catch((error: unknown) => {
              stop.signal.throwIfAborted();
              noteError(error);
              return null;
            })
          : null;
        stop.signal.throwIfAborted();
        if (made) {
          await keep(id, made);
        } else {
          failed += 1;
        }
        passed += duration;
      }
    } catch {
      return false;
    } finally {
      setWork(null);
      onWorkingChange(false);
    }
    if (failed > 0) {
      noteStep('something failed');
      onMessage("That didn't work. Try again.");
    }
    return failed === 0;
  };

  const makeSteady = async (clips: Clip[], strength: number) => {
    const moving = clips.filter(({ mediaId }) => byId[mediaId]?.kind === 'video');
    if (moving.length === 0) {
      onMessage('Only videos can shake. Choose a video clip.');
      return;
    }
    const missing = strength > 0 ? uniq(moving.map(({ mediaId }) => mediaId)).filter((id) => !getOpen(id)?.motion) : [];
    const isReady = await run('Finding the shakes', missing, async (open, options) => {
      const motion = await measureMotion(open, options);
      return motion && { motion };
    });
    if (isReady) {
      noteStep('made clips steady');
      change((current) => moving.reduce((result, { id }) => updateClip(result, id, { steady: strength || undefined }), current));
      endStep();
    }
  };

  const toggleVoice = async (clip: Clip) => {
    if (!byId[clip.mediaId]?.hasSound) {
      onMessage('This clip has no sound.');
      return;
    }
    onSelect(clip.id);
    if (clip.hasCleanVoice) {
      change((current) => updateClip(current, clip.id, { hasCleanVoice: undefined }));
      onMessage('This clip sounds the way it was filmed again.');
      return;
    }
    const isReady = await run('Cleaning the voice', getOpen(clip.mediaId)?.cleanAudio ? [] : [clip.mediaId], async (open, options) => {
      const cleanSound = await cleanVoice(open, options);
      return cleanSound && { cleanSound };
    });
    if (isReady) {
      noteStep('cleaned a voice');
      change((current) => updateClip(current, clip.id, { hasCleanVoice: true }));
      onMessage('There is less noise around the voice now. Press play to hear it.');
    }
  };

  const clips = target ? [target] : getVideoClips(timeline);
  const isEmpty = getVideoClips(timeline).length === 0;
  const tray: ToolTray | null = isTrayOpen
    ? {
        title: t('Shaky video'),
        onClose: () => setIsTrayOpen(false),
        content: (
          <Chips<number>
            isRow
            label={target ? t('Steady this clip') : t('Steady every clip')}
            items={STRENGTHS.map(({ value, name }) => ({ value, name: t(name) }))}
            value={clips.every(({ steady = 0 }) => steady === (clips[0]?.steady ?? 0)) ? (clips[0]?.steady ?? 0) : undefined}
            onChange={(strength) => void makeSteady(clips, strength)}
          />
        ),
      }
    : null;

  const steadyTool: Tool = { label: 'Shaky video', icon: Vibrate, onClick: () => setIsTrayOpen(true), isDisabled: isEmpty, isOn: target?.steady ? true : undefined };
  const voiceTool: Tool = {
    label: 'Clean voice',
    icon: AudioWaveform,
    isDisabled: timeline.clips.length === 0,
    isOn: voice?.hasCleanVoice === true,
    onClick: () => {
      const clip = getVoice();
      if (clip) {
        void toggleVoice(clip);
      }
    },
  };

  const percent = Math.floor((work?.done ?? 0) * 100);
  const dialogs = work && (
    <EditorDialog title={t(work.title)} description={t('It happens on this device, and only once for each clip.')} onClose={() => stopRef.current?.abort()} canClose={false}>
      <p className="display text-6xl tabular-nums" role="status">
        {percent}%
      </p>
      <div role="progressbar" aria-label={t(work.title)} aria-valuenow={percent} className="h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
        <div className="h-full origin-left bg-sky-600 transition-transform duration-300 dark:bg-sky-300" style={{ transform: `scaleX(${work.done})` }} />
      </div>
      <Button variant="ghost" className="h-11 w-full" onClick={() => stopRef.current?.abort()}>
        {t('Stop')}
      </Button>
    </EditorDialog>
  );

  return {
    steadyTool,
    voiceTool,
    tray,
    dialogs,
    closeTray: () => setIsTrayOpen(false),
    makeSteady: (which: Clip[], strength: number) => void makeSteady(which, strength),
    toggleVoice: (clip: Clip) => void toggleVoice(clip),
  };
};

export type ImproveTools = ReturnType<typeof useImproveTools>;
