import { useEffect, useRef, useState, type ReactNode } from 'react';
import { isEqual, partition } from 'lodash-es';
import { Camera, Eye, FolderOpen, Palette, Sparkle, Equal, Wand2 } from 'lucide-react';
import { usePageText } from '@/i18n/usePageText';
import { applyGrades, fixAll, matchAll } from '@/lib/videoEditor/autoColor';
import { noteStep } from '@/lib/report/lastSteps';
import { getCameraKinds, type CameraKind } from '@/lib/videoEditor/cameraName';
import type { Lut } from '@/lib/videoEditor/cube';
import { cleanGrade } from '@/lib/videoEditor/grade';
import { getCamera, getLog, LOOKS } from '@/lib/videoEditor/looks';
import { STANDARD, toLookId } from '@/lib/videoEditor/luts';
import { getVideoClips, updateClip } from '@/lib/videoEditor/timeline';
import type { Clip, Look, Media, Timeline } from '@/lib/videoEditor/types';
import { Chips, type Tool, TRAY_ROW } from './controls';
import EvenOutDialog from './EvenOutDialog';
import LutsDialog from './LutsDialog';
import type { ToolTray } from './ToolTabs';
import { useLutPicker } from './useLutPicker';
import type { ChangeTimeline } from './useTimelineHistory';

interface ColorToolsOptions {
  timeline: Timeline;
  byId: Record<string, Media | undefined>;
  /** The selected clip, when it has a picture. */
  target: Clip | undefined;
  /** The clip that shows right now. */
  getShown: () => Clip | undefined;
  change: ChangeTimeline;
  endStep: () => void;
  onMessage: (message: string) => void;
  isPro: boolean;
  /** Files are still being read or added, so it isn't known yet how they were filmed. */
  isBusy: boolean;
  isComparing: boolean;
  onCompare: (isComparing: boolean) => void;
}

type ColorTray = 'looks' | 'camera' | 'grain';

const NONE: Look = { id: '', strength: 0 };
const ADD = 'add';
/** Clips with different cameras, so none of them is the chosen one. */
const MIXED: Look = { id: 'mixed', strength: 0 };
const READY_MADE_STRENGTH = 0.8;

const isReadyMade = (id: string | undefined): boolean => LOOKS.some((look) => look.id === id);

/** LUTs are made to be used as they are. The ready-made looks keep how strong the last one was. */
export const startLook = (id: string, last: Look | undefined, usual = READY_MADE_STRENGTH): Look => ({
  id,
  strength: isReadyMade(id) ? (last && isReadyMade(last.id) ? last.strength : usual) : 1,
});

/** Looks, LUTs and everything that puts light and color right with one tap. */
export const useColorTools = ({ timeline, byId, target, getShown, change, endStep, onMessage, isPro, isBusy, isComparing, onCompare }: ColorToolsOptions) => {
  const { t } = usePageText();
  const [tray, setTray] = useState<ColorTray | null>(null);
  const [isListOpen, setIsListOpen] = useState(false);
  const [isEveningOut, setIsEveningOut] = useState(false);
  const [isWorking, setIsWorking] = useState(false);
  const [kindKey, setKindKey] = useState<string | null>(null);
  const timelineRef = useRef(timeline);
  timelineRef.current = timeline;
  const { luts, add, pick, input } = useLutPicker((names) => onMessage(t("{names} isn't a LUT this editor can read.", { names: names.join(', ') })));

  const getMedia = (clip: Clip) => byId[clip.mediaId];
  const clips = getVideoClips(timeline);
  const isLog = (clip: Clip) => Boolean(getLog(clip, getMedia(clip)?.log));
  const isGray = (clip: Clip) => isLog(clip) && !getCamera(timeline, clip, getMedia(clip)?.log)?.id;
  const filmed = timeline.clips.filter((clip) => getMedia(clip)?.kind === 'video' && !clip.isSound);
  const kinds = getCameraKinds(filmed, getMedia);
  const getKind = (clip: Clip | undefined) => kinds.find((kind) => kind.clips.some(({ id }) => id === clip?.id));
  /** Whose LUT is chosen. A LUT for one camera burns the colors of another. */
  const kind = target || kinds.length < 2 ? undefined : (kinds.find(({ key }) => key === kindKey) ?? getKind(getShown()) ?? kinds[0]);
  const forCamera = target ? [target] : (kind?.clips ?? filmed);
  const nameKind = ({ name, way }: CameraKind) => `${name ?? t('Other clips')}${way ? ` (${t(way === 'log' ? 'log' : 'normal color')})` : ''}`;

  /** The files that were here before, or null until the video is open. */
  const knownRef = useRef<Set<string> | null>(null);
  const knownClipsRef = useRef<Set<string>>(new Set());
  // In the simple mode, new gray clips get their colors back without a question
  useEffect(() => {
    if (isBusy) {
      return;
    }
    const known = knownRef.current;
    const knownClips = knownClipsRef.current;
    knownClipsRef.current = new Set(timeline.clips.map(({ id }) => id));
    knownRef.current = new Set(timeline.clips.map(({ mediaId }) => mediaId));
    // Another clip of a camera whose clips all have the same LUT gets it too
    const alike = new Map<string, Look>();
    if (known) {
      kinds.forEach(({ clips: all }) => {
        const [fresh, old] = partition(all, ({ id }) => !knownClips.has(id));
        const [first] = old;
        if (first?.camera?.id && old.every(({ camera: used }) => isEqual(used, first.camera))) {
          fresh.filter((clip) => !clip.camera).forEach(({ id }) => alike.set(id, first.camera!));
        }
      });
    }
    if (alike.size > 0) {
      change((current) => [...alike].reduce((result, [id, used]) => updateClip(result, id, { camera: used }), current));
      return;
    }
    const gray = known && !isPro ? timeline.clips.filter((clip) => !known.has(clip.mediaId) && !clip.camera && isGray(clip)) : [];
    if (gray.length > 0) {
      const chosen = filmed.find((clip) => isLog(clip) && clip.camera?.id)?.camera ?? { id: STANDARD, strength: 1 };
      change((current) => gray.reduce((result, { id }) => updateClip(result, id, { camera: chosen }), current));
    }
  });

  const saveLook = (next: Look | undefined, group: string | null) =>
    // A selected clip gets a look of its own, and without one it's for everything
    target
      ? change((current) => updateClip(current, target.id, { look: next ?? (timeline.look ? NONE : undefined) }), group)
      : change((current) => ({ ...current, look: next }), group);
  const saveCamera = (next: Look, group: string | null = null) => {
    if (target) {
      change((current) => updateClip(current, target.id, { camera: next }), group);
    } else {
      // On the clips themselves, because most cameras don't say that they filmed in log
      const ids = new Set(forCamera.map(({ id }) => id));
      const changes = filmed.map((clip) => ({ id: clip.id, camera: ids.has(clip.id) ? next : getCamera(timeline, clip, getMedia(clip)?.log) }));
      change((current) => changes.reduce<Timeline>((result, { id, camera: used }) => updateClip(result, id, { camera: used?.id ? used : undefined }), { ...current, camera: undefined }), group);
    }
  };
  /** Creative looks are made for clips that already have their real colors. */
  const remindCamera = (which: Clip[]) => {
    if (which.some(isGray)) {
      onMessage('Some clips are still gray. Choose their LUT in Camera first.');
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
  const evenOut = (model: Clip) => {
    void work((current) => matchAll(current, model, clips, getMedia), 'Your clips look like this one now.');
  };

  const lutItems = luts.map((lut) => ({ value: toLookId(lut), name: lut.name }));
  /** What the simple mode does by itself only shows while a clip uses it. */
  const getCameraItems = (used: Look | undefined) => [{ value: '', name: t('No change') }, ...(used?.id === STANDARD ? [{ value: STANDARD, name: t('Automatic') }] : []), ...lutItems];
  const addItem = { value: ADD, name: t('Add a LUT') };
  const pickLut = (onAdded: (id: string) => void) => pick((lut) => onAdded(toLookId(lut)));

  const withStrength = (chips: ReactNode, look: Look | undefined, save: (look: Look) => void) => (
    <div className={TRAY_ROW}>
      <div className="min-w-0 flex-1">{chips}</div>
      {look?.id && look !== MIXED && (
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
  const chooseLook = (id: string | null) => {
    saveLook(id ? startLook(id, look) : undefined, null);
    if (id) {
      remindCamera(target ? [target] : filmed);
    }
  };
  const cameras = forCamera.map((clip) => getCamera(timeline, clip, getMedia(clip)?.log) ?? NONE);
  const camera = cameras.every((item) => isEqual(item, cameras[0])) ? cameras[0] : MIXED;
  const chooseCamera = (id: string) => saveCamera(id ? { id, strength: 1 } : NONE);
  const grainOf = target ?? clips[0];

  const trays: Record<ColorTray, () => Omit<ToolTray, 'onClose'>> = {
    looks: () => ({
      title: t('Creative look'),
      content: withStrength(
        <Chips<string | null>
          isRow
          label={target ? t('Look of this clip') : t('Look of the whole video')}
          items={[{ value: null, name: t('None') }, ...LOOKS.map(({ id, name }) => ({ value: id, name: t(name) })), ...lutItems, addItem]}
          value={look?.id || null}
          onChange={(id) => (id === ADD ? pickLut(chooseLook) : chooseLook(id))}
        />,
        look,
        (next) => saveLook(next, 'look-strength'),
      ),
    }),
    camera: () => ({
      title: t('Camera'),
      content: withStrength(
        <div className={TRAY_ROW}>
          {kind && (
            <select
              aria-label={t('Which camera')}
              value={kind.key}
              onChange={(event) => setKindKey(event.target.value)}
              className="h-9 max-w-[8.5rem] shrink-0 truncate rounded-md border border-slate-300 bg-transparent px-2 text-base font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:border-slate-600 dark:bg-slate-950 sm:max-w-[14rem] sm:text-sm"
            >
              {kinds.map((item) => (
                <option key={item.key} value={item.key}>
                  {nameKind(item)}
                </option>
              ))}
            </select>
          )}
          <div className="min-w-0 flex-1">
            <Chips<string>
              isRow
              label={t('Camera')}
              items={[...getCameraItems(camera), addItem]}
              value={camera?.id ?? ''}
              onChange={(id) => (id === ADD ? pickLut(chooseCamera) : chooseCamera(id))}
            />
          </div>
        </div>,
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
  const cameraTool: Tool = { label: 'Camera', icon: Camera, onClick: () => setTray('camera'), isDisabled: isEmpty };
  const mainTools: Tool[] = [
    { label: 'Fix light', icon: Wand2, onClick: () => void fix(target ? [target] : clips), isDisabled: isEmpty || isWorking },
    { label: 'Creative look', icon: Palette, onClick: () => setTray('looks'), isDisabled: isEmpty },
  ];
  const beforeTool: Tool = { label: 'Before', icon: Eye, onClick: () => onCompare(!isComparing), isOn: isComparing, isDisabled: isEmpty };
  // Clips that were filmed in log would stay gray without their camera
  const simpleTools = [...(filmed.some(isLog) ? [cameraTool] : []), ...mainTools, beforeTool];
  const proTools: Tool[] = [
    cameraTool,
    ...mainTools,
    { label: 'Less grain', icon: Sparkle, onClick: () => setTray('grain'), isDisabled: isEmpty },
    ...(clips.length > 1 ? [{ label: 'Even out clips', icon: Equal, onClick: () => setIsEveningOut(true), isDisabled: isWorking }] : []),
    { label: 'My LUTs', icon: FolderOpen, onClick: () => setIsListOpen(true) },
    beforeTool,
  ];

  const dialogs = (
    <>
      {input}
      {isEveningOut && <EvenOutDialog clips={clips} byId={byId} first={target ?? getShown()} onMatch={evenOut} onClose={() => setIsEveningOut(false)} />}
      {isListOpen && <LutsDialog luts={luts} onAdd={() => pick()} onClose={() => setIsListOpen(false)} />}
    </>
  );

  return {
    tools: isPro ? proTools : simpleTools,
    tray: tray && { ...trays[tray](), onClose: () => setTray(null) },
    closeTray: () => setTray(null),
    dialogs,
    isWorking,
    luts,
    camera,
    hasOneCamera: Boolean(camera?.id) && camera !== MIXED,
    saveCamera,
    chooseCamera,
    remindCamera,
    /** Only when several cameras filmed this. */
    cameraKinds: kind ? { items: kinds.map((item) => ({ value: item.key, name: nameKind(item) })), value: kind.key, choose: setKindKey } : null,
    filmed,
    getCameraItems,
    lutItems,
    pickLut,
    addLutFiles: (files: File[]): Promise<Lut[]> => add(files),
    openLuts: () => setIsListOpen(true),
    fix,
    openEvenOut: clips.length > 1 ? () => setIsEveningOut(true) : undefined,
  };
};

export type ColorTools = ReturnType<typeof useColorTools>;
