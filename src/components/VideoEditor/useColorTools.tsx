import { useEffect, useRef, useState, type ReactNode } from 'react';
import { isEqual, partition } from 'lodash-es';
import { RotateCcw, Camera, ChartSpline, Check, ChevronDown, ClipboardCopy, Eye, FolderOpen, ListOrdered, Sparkle, SquareDashedMousePointer, Equal, Wand2, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { usePageText } from '@/i18n/usePageText';
import { applyGrades, fixAll, matchAll } from '@/lib/videoEditor/autoColor';
import { noteStep } from '@/lib/report/lastSteps';
import { getCameraKinds, type CameraKind } from '@/lib/videoEditor/cameraName';
import type { Lut } from '@/lib/videoEditor/cube';
import { cleanGrade } from '@/lib/videoEditor/grade';
import { getCamera, getItemColor, getLog, getLookValues, LOOKS } from '@/lib/videoEditor/looks';
import { getLooks, joinLuts, loadLuts, STANDARD, toLookId } from '@/lib/videoEditor/luts';
import { hasCameraLut, resetColor } from '@/lib/videoEditor/resetColor';
import { createPainter } from '@/lib/videoEditor/painter';
import { getStripCell, loadStrip } from '@/lib/videoEditor/strips';
import { changeAt } from '@/lib/videoEditor/moves';
import { changeClip, getSpan, getVideoClips, updateClip, VIDEO_TRACK_ID, type VideoPart } from '@/lib/videoEditor/timeline';
import { toSeconds, type Clip, type Look, type Media, type Timeline } from '@/lib/videoEditor/types';
import { cn } from '@/lib/utils';
import { Chips, toPercent, type Tool, TRAY_ROW } from './controls';
import Dial from './Dial';
import EvenOutDialog from './EvenOutDialog';
import LutsDialog from './LutsDialog';
import type { ToolTray } from './ToolTabs';
import { useLutPicker } from './useLutPicker';
import type { ChangeTimeline } from './useTimelineHistory';
import { getToolColors } from './toolColors';

interface ColorToolsOptions {
  projectId: string;
  /** What was open the last time. */
  startTray?: string;
  timeline: Timeline;
  byId: Record<string, Media | undefined>;
  /** The selected clip, when it has a picture. */
  target: Clip | undefined;
  /** The clip that shows right now. */
  getShown: () => Clip | undefined;
  /** Where the red line is. */
  getTime: () => number;
  change: ChangeTimeline;
  endStep: () => void;
  onMessage: (message: string) => void;
  isPro: boolean;
  /** Files are still being read or added, so it isn't known yet how they were filmed. */
  isBusy: boolean;
  isComparing: boolean;
  onCompare: (isComparing: boolean) => void;
  /** Someone taps a person or a thing, and only that changes. Missing where this device can't do it. */
  onObject?: (clip: Clip, stepId?: string) => void;
  isFollowingAway: boolean;
}

const COLOR_TRAYS = ['camera', 'grain'] as const;
type ColorTray = (typeof COLOR_TRAYS)[number];
export type ColorPart = 'graph' | 'copy' | 'grain' | 'steps';

interface ProToolsOptions {
  /** Every value shows next to the video already. */
  hasValues: boolean;
  isShown: (part: ColorPart) => boolean;
  onShow: (part: ColorPart) => void;
}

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

interface PictureCard {
  id: string;
  name: string;
  hint?: string;
  /** Whose picture it shows. */
  part: VideoPart | undefined;
  look?: Look;
}

interface PictureCardsProps {
  label: string;
  cards: PictureCard[];
  value: string | null;
  timeline: Timeline;
  byId: Record<string, Media | undefined>;
  onChoose: (id: string) => void;
  /** With room for a line under the name. */
  isLarge?: boolean;
}

const CARD_SIZE = { small: [136, 136], large: [264, 208] } as const;

/** Draws the clips with their looks, one after another, because a page only gets the graphics chip a few times. */
const drawCards = async (cards: PictureCard[], canvases: Map<string, HTMLCanvasElement>, timeline: Timeline, byId: PictureCardsProps['byId'], [width, height]: readonly [number, number], isCurrent: () => boolean): Promise<void> => {
  await loadLuts().catch(() => undefined);
  const strips = await Promise.all(
    cards.map(({ part }) => {
      const strip = part && byId[part.mediaId]?.strip;
      return strip ? loadStrip(strip).catch(() => null) : null;
    }),
  );
  if (!isCurrent() || strips.every((strip) => !strip)) {
    return;
  }
  const canvas = document.createElement('canvas');
  Object.assign(canvas, { width, height });
  const painter = createPainter(canvas, true);
  try {
    cards.forEach(({ id, part, look }, index) => {
      const [strip, media, target] = [strips[index], part && byId[part.mediaId], canvases.get(id)];
      if (!strip || !part || !media || !target) {
        return;
      }
      const clip: Clip = { ...part, id, trackId: '', start: 0, look: look ?? NONE };
      const cell = getStripCell(strip, media.stripCount ?? 1, toSeconds(part.offset + getSpan(part) / 2), toSeconds(media.duration));
      const picture = painter.load(strip, strip.width, strip.height);
      painter.compose(
        [
          {
            ...picture,
            part: [cell.x / strip.width, cell.y / strip.height, cell.width / strip.width, cell.height / strip.height],
            fit: 'fill',
            look: getLookValues(timeline, clip),
            color: getItemColor(timeline, clip, media.log),
          },
        ],
        1,
        0,
      );
      painter.forget(picture);
      Object.assign(target, { width, height });
      target.getContext('2d')?.drawImage(canvas, 0, 0);
    });
  } finally {
    painter.dispose();
  }
};

/** Choices that show what they do on someone's own clips. */
export const PictureCards = ({ label, cards, value, timeline, byId, onChoose, isLarge = false }: PictureCardsProps) => {
  const canvasesRef = useRef(new Map<string, HTMLCanvasElement>());
  const rowRef = useRef<HTMLDivElement>(null);
  const latestRef = useRef({ cards, timeline, byId });
  latestRef.current = { cards, timeline, byId };
  // Everything that changes a picture, because the rest of the video changes all the time
  const key = cards.map(({ id, part, look }) => `${id}:${part?.mediaId}:${part?.offset}:${part?.camera?.id}:${part && byId[part.mediaId]?.stripCount}:${Boolean(part && byId[part.mediaId]?.strip)}:${look?.id}`).join();
  useEffect(() => {
    let isCurrent = true;
    const { cards: all, timeline: video, byId: files } = latestRef.current;
    void drawCards(all, canvasesRef.current, video, files, CARD_SIZE[isLarge ? 'large' : 'small'], () => isCurrent).catch(() => undefined);
    return () => {
      isCurrent = false;
    };
  }, [isLarge, key]);
  // The chosen one can be further to the right
  useEffect(() => {
    rowRef.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'instant' });
  }, []);

  return (
    <div
      ref={rowRef}
      role="group"
      aria-label={label}
      className={cn('-mx-3 flex snap-x scroll-px-3 gap-2.5 overflow-x-auto px-3 pb-1 pt-1 [scrollbar-width:none] [[data-tool-panel]_&]:mx-0 [[data-tool-panel]_&]:grid [[data-tool-panel]_&]:grid-cols-3 [[data-tool-panel]_&]:px-1', isLarge && '-mx-4 scroll-px-4 px-4 [[data-guide-wide]_&]:mx-0 [[data-guide-wide]_&]:grid [[data-guide-wide]_&]:grid-cols-2 [[data-guide-wide]_&]:px-1')}
    >
      {cards.map(({ id, name, hint }) => (
        <button
          key={id}
          type="button"
          aria-pressed={id === value}
          onClick={() => onChoose(id)}
          className={cn('group/card flex shrink-0 snap-start flex-col text-left focus-visible:outline-none [[data-guide-wide]_&]:w-auto [[data-tool-panel]_&]:w-auto', isLarge ? 'w-32' : 'w-[4.25rem]')}
        >
          <span className="relative block w-full rounded-md ring-slate-950 ring-offset-2 ring-offset-white group-focus-visible/card:ring-2 group-aria-pressed/card:ring-2 dark:ring-white dark:ring-offset-slate-950">
            <canvas
              ref={(canvas) => {
                if (canvas) {
                  canvasesRef.current.set(id, canvas);
                } else {
                  canvasesRef.current.delete(id);
                }
              }}
              aria-hidden
              className={cn('block w-full rounded-md bg-slate-200 object-cover dark:bg-slate-800', isLarge ? 'h-[6.5rem] [@media(max-height:700px)]:h-16' : 'h-[3.75rem] [[data-tool-panel]_&]:h-[4.5rem]')}
            />
            {isLarge && id === value && (
              <span className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-sky-600 text-white">
                <Check className="h-3.5 w-3.5" aria-hidden />
              </span>
            )}
          </span>
          <span className={cn('mt-1.5 block w-full leading-tight', isLarge ? 'text-sm font-semibold' : 'truncate text-center text-xs font-medium')}>{name}</span>
          {hint && <span className="line-clamp-2 text-xs leading-snug text-slate-600 dark:text-slate-400">{hint}</span>}
        </button>
      ))}
    </div>
  );
};

/** Looks, LUTs and everything that puts light and color right with one tap. */
export const useColorTools = ({ projectId, startTray, timeline, byId, target, getShown, getTime, change, endStep, onMessage, isPro, isBusy, isComparing, onCompare, onObject, isFollowingAway }: ColorToolsOptions) => {
  const { t, lang } = usePageText();
  const [tray, setTray] = useState<ColorTray | null>(() => COLOR_TRAYS.find((name) => name === startTray) ?? null);
  const [isListOpen, setIsListOpen] = useState(false);
  const [isEveningOut, setIsEveningOut] = useState(false);
  const [isWorking, setIsWorking] = useState(false);
  const [kindKey, setKindKey] = useState<string | null>(null);
  const timelineRef = useRef(timeline);
  timelineRef.current = timeline;
  const { luts, allLuts, add, pick, input } = useLutPicker(projectId, (names) => onMessage(t("{names} isn't a LUT this editor can read.", { names: names.join(', ') })));

  useEffect(() => joinLuts(getLooks(timeline), projectId), [timeline, allLuts, projectId]);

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
    // The same goes for the steps of a camera
    const joined = timeline.cameraSteps?.map((item) => {
      const mediaIds = kinds.find(({ key }) => key === item.key)?.clips.map(({ mediaId }) => mediaId) ?? [];
      return mediaIds.every((id) => item.mediaIds.includes(id)) ? item : { ...item, mediaIds: [...new Set([...item.mediaIds, ...mediaIds])] };
    });
    if (joined?.some((item, index) => item !== timeline.cameraSteps?.[index])) {
      change((current) => ({ ...current, cameraSteps: joined }));
      return;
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
      ? change((current) => changeClip(current, target.id, (now) => changeAt(now, getTime(), { look: next ?? (timeline.look ? NONE : undefined) })), group)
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
        <Dial
          label={t('Strength')}
          text={toPercent(look.strength)}
          usual={1}
          min={0}
          max={1}
          step={0.01}
          value={look.strength}
          onChange={(strength) => save({ ...look, strength })}
          onDone={endStep}
          className="h-9 w-24 shrink-0 sm:w-40"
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
    camera: () => ({
      title: t('Camera'),
      content: withStrength(
        <div className={TRAY_ROW}>
          {kind && (
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  className="h-9 max-w-[8.5rem] shrink-0 justify-between gap-1.5 border border-slate-300 px-2 text-sm font-semibold dark:border-slate-600 sm:max-w-[14rem]"
                  aria-label={`${t('Which camera')}: ${nameKind(kind)}`}
                >
                  <span className="truncate">{nameKind(kind)}</span>
                  <ChevronDown className="!size-4 opacity-70" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="z-[80]">
                <DropdownMenuRadioGroup value={kind.key} onValueChange={setKindKey}>
                  {kinds.map((item) => (
                    <DropdownMenuRadioItem key={item.key} value={item.key} className="cursor-pointer py-2">
                      {nameKind(item)}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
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
  const shownId = getShown()?.id;
  const pictured = target ?? clips.find(({ id }) => id === shownId) ?? clips[0];
  /** The simple mode shows the looks right away, with everything else about color above them. */
  const getSimpleTray = (): ToolTray => ({
    title: target ? t('This clip') : t('Whole video'),
    actions: simpleTools.map(({ label, icon: Icon, onClick, isDisabled, isOn }) => (
      <button
        key={label}
        type="button"
        aria-pressed={isOn}
        disabled={isDisabled}
        onClick={onClick}
        title={t(label)}
        className="flex h-9 shrink-0 items-center gap-1.5 rounded-md px-2 text-[13px] font-semibold hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500 disabled:opacity-35 aria-pressed:text-sky-700 dark:hover:bg-slate-800 dark:aria-pressed:text-sky-300"
      >
        <Icon className={cn('h-4 w-4', getToolColors(label)?.icon)} aria-hidden />
        <span className={cn(label === 'Reset' && (hasCamera || lang === 'es') && 'sr-only [[data-tool-panel]_&]:not-sr-only')}>{t(label)}</span>
      </button>
    )),
    content: (
      <div className="space-y-2">
        <PictureCards
          label={target ? t('Look of this clip') : t('Look of the whole video')}
          timeline={timeline}
          byId={byId}
          value={look?.id ?? ''}
          onChoose={(id) => chooseLook(id || null)}
          cards={[{ value: '', name: t('None') }, ...LOOKS.map(({ id, name }) => ({ value: id, name: t(name) })), ...lutItems].map(({ value, name }) => ({ id: value, name, part: pictured, look: value ? startLook(value, undefined) : undefined }))}
        />
        <div className={cn('flex h-9 items-center gap-3 text-sm', !look?.id && 'invisible')}>
          <span aria-hidden>{t('Strength')}</span>
          <Dial
            label={t('Strength')}
            text={toPercent(look?.strength ?? 0)}
            usual={1}
            min={0}
            max={1}
            step={0.01}
            value={look?.strength ?? 0}
            onChange={(strength) => look && saveLook({ ...look, strength }, 'look-strength')}
            onDone={endStep}
            className="h-9 min-w-0 flex-1"
          />
          <span className="w-8 text-right tabular-nums">{Math.round((look?.strength ?? 0) * 100)}</span>
        </div>
        {!target && !isEmpty && <p className="pb-2 text-center text-[13px] leading-snug text-slate-600 dark:text-slate-400">{t('For the whole video. Tap a clip to change only that one.')}</p>}
      </div>
    ),
  });
  const cameraTool: Tool = { label: 'Camera', icon: Camera, onClick: () => setTray('camera'), isDisabled: isEmpty };
  const fixTool: Tool = { label: 'Fix light', icon: Wand2, onClick: () => void fix(target ? [target] : clips), isDisabled: isEmpty || isWorking };
  const beforeTool: Tool = { label: 'Before', icon: Eye, onClick: () => onCompare(!isComparing), isOn: isComparing, isDisabled: isEmpty };
  const withoutColor = target && resetColor(timeline, target.id, getMedia(target)?.log);
  const resetTool: Tool = {
    label: 'Reset',
    icon: RotateCcw,
    isDisabled: !withoutColor || withoutColor === timeline,
    onClick: () => {
      if (!target) {
        return;
      }
      const log = getMedia(target)?.log;
      noteStep('changed the colors');
      onMessage(
        timeline.steps?.length || timeline.cameraSteps?.length
          ? 'The colors of this clip are reset. The color steps of the whole video stayed. Undo brings your changes back.'
          : hasCameraLut(timeline, target, log)
            ? 'The colors of this clip are reset, and its camera LUT is gone too. Undo brings them back.'
            : 'The colors of this clip are reset. Undo brings them back.',
      );
      change((current) => resetColor(current, target.id, log));
    },
  };
  const hasCamera = filmed.some(isLog);
  // Clips that were filmed in log would stay gray without their camera
  const simpleTools = [...(hasCamera ? [cameraTool] : []), fixTool, ...(target ? [resetTool] : []), beforeTool];
  /** In the order of a colorist: look at the light, repair it, and the creative look comes last. Next to the values, a tool only shows where they are. */
  const getProTools = ({ hasValues, isShown, onShow }: ProToolsOptions): Tool[] => {
    const part = (label: string, icon: LucideIcon, name: ColorPart, ownTray?: ColorTray): Tool => ({
      label,
      icon,
      isDisabled: isEmpty,
      isShown: hasValues && isShown(name),
      onClick: () => {
        setTray(hasValues || !ownTray ? null : ownTray);
        if (hasValues || !ownTray) {
          onShow(name);
        }
      },
    });
    return [
      part('Light graph', ChartSpline, 'graph'),
      ...(hasValues ? [] : [part('Copy color', ClipboardCopy, 'copy')]),
      fixTool,
      ...(clips.length > 1 ? [{ label: 'Even out clips', icon: Equal, onClick: () => setIsEveningOut(true), isDisabled: isWorking }] : []),
      part('Less grain', Sparkle, 'grain', 'grain'),
      part('Color steps', ListOrdered, 'steps'),
      ...(onObject
        ? [
            {
              label: 'Select an object',
              icon: SquareDashedMousePointer,
              isDisabled: isEmpty || (target !== undefined && target.trackId !== VIDEO_TRACK_ID),
              needsInternet: isFollowingAway,
              onClick: () => {
                const clip = target ?? getShown();
                if (clip) {
                  if (!isFollowingAway) {
                    onShow('steps');
                  }
                  onObject(clip);
                }
              },
            },
          ]
        : []),
      { label: 'My LUTs', icon: FolderOpen, onClick: () => setIsListOpen(true) },
      beforeTool,
      resetTool,
    ];
  };

  const dialogs = (
    <>
      {input}
      {isEveningOut && <EvenOutDialog clips={clips} byId={byId} first={target ?? getShown()} onMatch={evenOut} onClose={() => setIsEveningOut(false)} />}
      {isListOpen && <LutsDialog projectId={projectId} luts={luts} onAdd={() => pick()} onClose={() => setIsListOpen(false)} />}
    </>
  );

  const getTray = (): ToolTray | null => {
    if (tray && (isPro || tray === 'camera')) {
      return { ...trays[tray](), onClose: () => setTray(null) };
    }
    return isPro ? null : getSimpleTray();
  };

  return {
    getTools: (options: ProToolsOptions) => (isPro ? getProTools(options) : simpleTools),
    tray: getTray(),
    trayName: tray ?? undefined,
    closeTray: () => setTray(null),
    dialogs,
    isWorking,
    projectId,
    luts,
    remindCamera,
    pickObject: onObject,
    isFollowingAway,
    filmed,
    getCameraItems,
    kinds,
    nameKind,
    lutItems,
    pickLut,
    addLutFiles: (files: File[]): Promise<Lut[]> => add(files),
    openLuts: () => setIsListOpen(true),
    fix,
    openEvenOut: clips.length > 1 ? () => setIsEveningOut(true) : undefined,
  };
};

export type ColorTools = ReturnType<typeof useColorTools>;
