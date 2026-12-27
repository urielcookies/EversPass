import { useRef, useState, type ReactNode } from 'react';
import { uniqBy } from 'lodash-es';
import { Camera, Cctv, Eye, FolderOpen, Palette, Sparkle, Equal, Wand2 } from 'lucide-react';
import { usePageText } from '@/i18n/usePageText';
import { applyGrades, fixAll, matchAll } from '@/lib/videoEditor/autoColor';
import { noteStep } from '@/lib/report/lastSteps';
import type { Lut } from '@/lib/videoEditor/cube';
import { cleanGrade } from '@/lib/videoEditor/grade';
import { getCamera, LOOKS } from '@/lib/videoEditor/looks';
import { STANDARD, toLookId } from '@/lib/videoEditor/luts';
import type { OpenMedia } from '@/lib/videoEditor/media';
import { getVideoClips, updateClip } from '@/lib/videoEditor/timeline';
import type { Clip, Look, Media, Timeline } from '@/lib/videoEditor/types';
import { Chips, type Tool } from './controls';
import LogDialog from './LogDialog';
import LutsDialog from './LutsDialog';
import MatchCamerasDialog from './MatchCamerasDialog';
import type { ToolTray } from './ToolTabs';
import { useLutPicker } from './useLutPicker';
import type { ChangeTimeline } from './useTimelineHistory';

interface ColorToolsOptions {
  timeline: Timeline;
  byId: Record<string, Media | undefined>;
  getOpen: (id: string) => OpenMedia | undefined;
  /** The selected clip, when it has a picture. */
  target: Clip | undefined;
  /** The clip that shows right now. */
  getShown: () => Clip | undefined;
  change: ChangeTimeline;
  endStep: () => void;
  onMessage: (message: string) => void;
  /** Files are still being added, so it's too early to ask about them. */
  isBusy: boolean;
  isComparing: boolean;
  onCompare: (isComparing: boolean) => void;
}

type ColorTray = 'looks' | 'camera' | 'grain';

const NONE: Look = { id: '', strength: 0 };
const ADD = 'add';

/** Looks, LUTs and everything that puts light and color right with one tap. */
export const useColorTools = ({ timeline, byId, getOpen, target, getShown, change, endStep, onMessage, isBusy, isComparing, onCompare }: ColorToolsOptions) => {
  const { t } = usePageText();
  const [tray, setTray] = useState<ColorTray | null>(null);
  const [isListOpen, setIsListOpen] = useState(false);
  const [isMatching, setIsMatching] = useState(false);
  const [isWorking, setIsWorking] = useState(false);
  const timelineRef = useRef(timeline);
  timelineRef.current = timeline;
  const { luts, add, pick, input } = useLutPicker((names) => onMessage(t("{names} isn't a LUT this editor can read.", { names: names.join(', ') })));

  const getMedia = (clip: Clip) => byId[clip.mediaId];
  const clips = getVideoClips(timeline);
  const isLog = (clip: Clip) => Boolean(getMedia(clip)?.log);
  const isAsking = !isBusy && timeline.camera === undefined && timeline.clips.some((clip) => isLog(clip) && !clip.camera);

  const saveLook = (next: Look | undefined, group: string | null) =>
    // A selected clip gets a look of its own, and without one it's for everything
    target
      ? change((current) => updateClip(current, target.id, { look: next ?? (timeline.look ? NONE : undefined) }), group)
      : change((current) => ({ ...current, look: next }), group);
  const saveCamera = (next: Look, group: string | null = null) => {
    if (target) {
      change((current) => updateClip(current, target.id, { camera: next }), group);
    } else {
      change((current) => ({ ...current, camera: next }), group);
    }
  };

  /** Looks at the clips first, which takes a moment with many. */
  const work = async (run: (current: Timeline) => ReturnType<typeof fixAll>, done: string) => {
    const before = timelineRef.current;
    setIsWorking(true);
    try {
      const grades = await run(before);
      if (timelineRef.current !== before) {
        return;
      }
      noteStep('changed the colors');
      change((current) => applyGrades(current, grades));
      onMessage(grades.size > 0 ? done : 'These clips are still getting ready. Try again in a moment.');
    } catch {
      onMessage("That didn't work. Try again.");
    } finally {
      setIsWorking(false);
    }
  };
  const fix = (which: Clip[]) => work((current) => fixAll(current, which, getMedia), which.length > 1 ? 'The light and color of your clips are fixed.' : 'The light and color of this clip are fixed.');
  const match = () => {
    const model = target ?? getShown();
    if (!model || clips.length < 2) {
      onMessage('Add some clips first.');
      return;
    }
    void work((current) => matchAll(current, model, clips, getMedia), 'Your clips look like this one now.');
  };

  const lutItems = luts.map((lut) => ({ value: toLookId(lut), name: lut.name }));
  const cameraItems = [{ value: '', name: t('No change') }, { value: STANDARD, name: 'S-Log3' }, ...lutItems];
  const addItem = { value: ADD, name: t('Add a LUT') };
  const pickLut = (onAdded: (id: string) => void) => pick((lut) => onAdded(toLookId(lut)));

  const withStrength = (chips: ReactNode, look: Look | undefined, save: (look: Look) => void) => (
    <div className="flex items-center gap-3">
      <div className="min-w-0 flex-1">{chips}</div>
      {look?.id && (
        <input
          type="range"
          aria-label={t('Strength')}
          min={0}
          max={1}
          step={0.01}
          value={look.strength}
          onChange={(event) => save({ ...look, strength: Number(event.target.value) })}
          onPointerUp={endStep}
          onKeyUp={endStep}
          className="h-9 w-24 shrink-0 cursor-pointer accent-sky-600 dark:accent-sky-300 sm:w-40"
        />
      )}
    </div>
  );

  const look = target?.look ?? timeline.look;
  const chooseLook = (id: string | null) => saveLook(id ? { id, strength: look?.id ? look.strength : 0.8 } : undefined, null);
  const camera = target ? getCamera(timeline, target, getMedia(target)?.log ?? undefined) : timeline.camera;
  const chooseCamera = (id: string) => saveCamera(id ? { id, strength: 1 } : NONE);
  const grainOf = target ?? clips[0];

  const trays: Record<ColorTray, () => Omit<ToolTray, 'onClose'>> = {
    looks: () => ({
      title: t('Look'),
      content: withStrength(
        <Chips<string | null>
          isRow
          label={target ? t('Look of this clip') : t('Look of the whole video')}
          items={[{ value: null, name: t('None') }, ...LOOKS.map(({ id, name }) => ({ value: id, name: t(name) })), ...lutItems, addItem]}
          value={look?.id || null}
          onChange={(id) => (id === ADD ? pickLut((added) => saveLook({ id: added, strength: 1 }, null)) : chooseLook(id))}
        />,
        look,
        (next) => saveLook(next, 'look-strength'),
      ),
    }),
    camera: () => ({
      title: t('Camera'),
      content: withStrength(
        <Chips<string>
          isRow
          label={t('Camera')}
          items={[...cameraItems, addItem]}
          value={camera?.id ?? ''}
          onChange={(id) => (id === ADD ? pickLut(chooseCamera) : chooseCamera(id))}
        />,
        camera,
        (next) => saveCamera(next, 'camera-strength'),
      ),
    }),
    grain: () => ({
      title: t('Less grain'),
      content: (
        <Chips<number>
          isRow
          label={t('Less grain')}
          items={[
            { value: 0, name: t('None') },
            { value: 0.4, name: t('A little') },
            { value: 0.8, name: t('A lot') },
          ]}
          value={grainOf?.grade?.clean ?? 0}
          onChange={(clean) =>
            change((current) => (target ? [target] : getVideoClips(current)).reduce((result, { id, grade }) => updateClip(result, id, { grade: cleanGrade({ ...grade, clean }) }), current))
          }
        />
      ),
    }),
  };

  const isEmpty = clips.length === 0;
  const openCamera = () => {
    if (!target && !timeline.clips.some(isLog)) {
      onMessage('Select a clip first. This is for clips that look gray.');
      return;
    }
    setTray('camera');
  };
  const tools: Tool[] = [
    { label: 'Looks', icon: Palette, onClick: () => setTray('looks'), isDisabled: isEmpty },
    { label: 'Fix light', icon: Wand2, onClick: () => void fix(target ? [target] : clips), isDisabled: isEmpty || isWorking },
    { label: 'Match clips', icon: Equal, onClick: match, isDisabled: clips.length < 2 || isWorking },
    { label: 'Match cameras', icon: Cctv, onClick: () => setIsMatching(true), isDisabled: uniqBy(clips, 'mediaId').length < 2 },
    { label: 'Camera', icon: Camera, onClick: openCamera, isDisabled: isEmpty },
    { label: 'Less grain', icon: Sparkle, onClick: () => setTray('grain'), isDisabled: isEmpty },
    { label: 'My LUTs', icon: FolderOpen, onClick: () => setIsListOpen(true) },
    { label: 'Before', icon: Eye, onClick: () => onCompare(!isComparing), isOn: isComparing, isDisabled: isEmpty },
  ];

  const dialogs = (
    <>
      {input}
      {isAsking && (
        <LogDialog
          luts={luts}
          onChoose={(id) => change((current) => ({ ...current, camera: { id, strength: 1 } }))}
          onAddLut={() => pickLut((id) => change((current) => ({ ...current, camera: { id, strength: 1 } })))}
          onLeave={() => change((current) => ({ ...current, camera: NONE }))}
        />
      )}
      {isMatching && (
        <MatchCamerasDialog timeline={timeline} byId={byId} getOpen={getOpen} first={target} onChange={change} onMessage={onMessage} onClose={() => setIsMatching(false)} />
      )}
      {isListOpen && <LutsDialog luts={luts} onAdd={() => pick()} onClose={() => setIsListOpen(false)} />}
    </>
  );

  return {
    tools,
    tray: tray && { ...trays[tray](), onClose: () => setTray(null) },
    closeTray: () => setTray(null),
    dialogs,
    isWorking,
    luts,
    cameraItems,
    lutItems,
    pickLut,
    addLutFiles: (files: File[]): Promise<Lut[]> => add(files),
    openLuts: () => setIsListOpen(true),
    fix,
  };
};

export type ColorTools = ReturnType<typeof useColorTools>;
