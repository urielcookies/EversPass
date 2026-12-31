import { useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { useStore } from '@nanostores/react';
import { atom } from 'nanostores';
import { clamp, isEqual, omit, pick } from 'lodash-es';
import { ArrowDown, ArrowUp, Bookmark, Camera, Copy, Ellipsis, Eye, EyeOff, FileUp, GripVertical, PaintRoller, Palette, Pencil, Plus, SlidersHorizontal, SquareDashedMousePointer, Trash2, X, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { useRise } from '@/lib/motion';
import { isFollowedThroughout } from '@/lib/videoEditor/behind';
import type { CameraKind } from '@/lib/videoEditor/cameraName';
import { getCameraSteps, getWholeSteps, isOwn, placeSteps, readStep, showBefore, startSteps } from '@/lib/videoEditor/colorSteps';
import { USUAL_SWAP } from '@/lib/videoEditor/colorSwap';
import { cleanGrade } from '@/lib/videoEditor/grade';
import { GRADES, withoutKeys } from '@/lib/videoEditor/keyPoints';
import { getCamera, LOOKS } from '@/lib/videoEditor/looks';
import { STANDARD } from '@/lib/videoEditor/luts';
import { changeAt } from '@/lib/videoEditor/moves';
import { changeClip, createId, updateClip, VIDEO_TRACK_ID } from '@/lib/videoEditor/timeline';
import type { Clip, ColorStep, ColorStepKind, Grade, KeyName, Look, Media, Timeline, Wheel } from '@/lib/videoEditor/types';
import { $workflows, READY_WORKFLOWS, removeWorkflow, saveWorkflows, shareWorkflow, type Workflow } from '@/lib/videoEditor/workflows';
import { cn } from '@/lib/utils';
import ClipMenu from './ClipMenu';
import { AlwaysForCamera } from './CameraLuts';
import ColorChange, { $colorPick } from './ColorChange';
import ColorWheel from './ColorWheel';
import { Chips, Section, Slider, toPercent } from './controls';
import CurveEditor from './CurveEditor';
import OwnList from './OwnList';
import { startLook, type ColorTools } from './useColorTools';
import type { ChangeTimeline } from './useTimelineHistory';

const KINDS: Record<ColorStepKind, { name: string; icon: LucideIcon }> = {
  camera: { name: 'Base LUT', icon: Camera },
  adjust: { name: 'Adjust', icon: SlidersHorizontal },
  look: { name: 'Creative LUT', icon: Palette },
  swap: { name: 'Color change', icon: PaintRoller },
};
const KIND_ORDER: ColorStepKind[] = ['camera', 'adjust', 'look', 'swap'];
const NONE: Look = { id: '', strength: 0 };
/** Every row is as high as this, so a finger's way says which place it's over. */
const ROW = 48;
const [CLIP, WHOLE] = ['clip', 'whole'];
/** The step whose values show. It's still the same one after someone chose an object for it. */
export const $chosenStep = atom<string | null>(null);
export const USUAL_EDGE = 0.02;

const toSigned = (value: number): string => `${value > 0 ? '+' : ''}${Math.round(value * 100)}`;
const toLight = (value: number): string => `${value > 0 ? '+' : ''}${value.toFixed(2)}`;
const SLIDERS = [
  { name: 'exposure', label: 'Exposure', reach: 5, step: 0.05, format: toLight },
  { name: 'contrast', label: 'Contrast', reach: 1, step: 0.01, format: toSigned },
  { name: 'highlights', label: 'Highlights', reach: 1, step: 0.01, format: toSigned },
  { name: 'shadows', label: 'Shadows', reach: 1, step: 0.01, format: toSigned },
  { name: 'warmth', label: 'Warmth', reach: 1, step: 0.01, format: toSigned },
  { name: 'tint', label: 'Tint', reach: 1, step: 0.01, format: toSigned },
  { name: 'saturation', label: 'Saturation', reach: 1, step: 0.01, format: toSigned },
] as const;

interface AdjustValuesProps {
  grade: Grade;
  onChange: (grade: Grade | undefined) => void;
  onDone: () => void;
  /** The button that remembers a value at the red line, where there is one. */
  getKeyButton?: (label: string, name: KeyName) => ReactNode;
}

const AdjustValues = ({ grade, onChange, onDone, getKeyButton }: AdjustValuesProps) => {
  const { t } = usePageText();
  const set = (change: Partial<Grade>) => onChange(cleanGrade({ ...grade, ...change }));
  const wheel = (name: 'dark' | 'middle' | 'bright', label: string) => (
    <ColorWheel label={t(label)} value={grade[name]} onChange={(value: Wheel | undefined) => set({ [name]: value })} onDone={onDone} />
  );
  return (
    <>
      {SLIDERS.map(({ name, label, reach, step, format }) => (
        <Slider key={name} label={t(label)} value={grade[name] ?? 0} min={-reach} max={reach} step={step} usual={0} format={format} onChange={(value) => set({ [name]: value })} onDone={onDone} extra={getKeyButton?.(label, name)} />
      ))}
      <p className="pt-1 text-sm font-semibold">{t('Color wheels')}</p>
      <div className="grid grid-cols-3 gap-2">
        {wheel('dark', 'Shadows')}
        {wheel('middle', 'Midtones')}
        {wheel('bright', 'Highlights')}
      </div>
      <p className="pt-1 text-sm font-semibold">{t('Curves')}</p>
      <CurveEditor curves={grade.curves} onChange={(curves) => set({ curves })} onDone={onDone} />
    </>
  );
};

interface NameFieldProps {
  label: string;
  value: string;
  onSave: (name: string) => void;
  onCancel: () => void;
}

const NameField = ({ label, value, onSave, onCancel }: NameFieldProps) => {
  const [text, setText] = useState(value);
  const isDoneRef = useRef(false);
  const finish = (isKept: boolean) => {
    if (isDoneRef.current) {
      return;
    }
    isDoneRef.current = true;
    if (isKept && text.trim()) {
      onSave(text.trim());
    } else {
      onCancel();
    }
  };
  return (
    <input
      autoFocus
      aria-label={label}
      placeholder={label}
      value={text}
      maxLength={40}
      onChange={(event) => setText(event.target.value)}
      onFocus={(event) => event.target.select()}
      onBlur={() => finish(true)}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Enter' || event.key === 'Escape') {
          finish(event.key === 'Enter');
        }
      }}
      className="h-9 min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2 text-base outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:border-slate-600 dark:bg-slate-900 sm:text-sm"
    />
  );
};

interface ColorStepsProps {
  timeline: Timeline;
  /** As it is at the red line. */
  clip: Clip;
  media: Media;
  tools: ColorTools;
  onChange: ChangeTimeline;
  onDone: () => void;
  getTime: () => number;
  getKeyButton: (label: string, name: KeyName) => ReactNode;
  /** No clip is selected, so its own steps don't show. */
  isForWhole?: boolean;
}

/** All color work as a list, from what happens first to what happens last. */
const ColorSteps = ({ timeline, clip, media, tools, onChange, onDone, getTime, getKeyButton, isForWhole }: ColorStepsProps) => {
  const { t } = usePageText();
  const workflows = useStore($workflows);
  const saved = workflows.filter(({ projectId }) => !projectId || projectId === tools.projectId);
  const [scope, setScope] = useState(isForWhole ? WHOLE : CLIP);
  const valuesRef = useRef<HTMLDivElement>(null);
  const chosenId = useStore($chosenStep);
  const setChosenId = (id: string) => $chosenStep.set(id);
  const [namedId, setNamedId] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [drag, setDrag] = useState<{ id: string; from: number; to: number; y: number; moved: number } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const kind: CameraKind | undefined = tools.kinds.find(({ clips }) => clips.some(({ mediaId }) => mediaId === clip.mediaId));
  const isWhole = scope === WHOLE;
  const isClip = !isWhole && (scope === CLIP || !kind);
  const camera = getCamera(timeline, clip, media.log);
  const shown = startSteps(clip, camera);
  const steps = isClip ? shown.steps : isWhole ? getWholeSteps(timeline) : getCameraSteps(timeline, clip.mediaId);
  const chosen = steps.find(({ id }) => id === chosenId) ?? steps[0];
  const valuesOf = (step: ColorStep) => readStep(step, isClip ? shown : undefined, timeline, camera);

  type Change = Partial<Pick<Clip, 'grade' | 'camera' | 'look' | 'keys'>>;
  /** Changes the steps, and with them what a clip has in its own fields. */
  const save = (getSteps: (steps: ColorStep[]) => ColorStep[], change: Change = {}, group: string | null = null) =>
    onChange((current) => {
      if (isClip) {
        return changeClip(current, clip.id, (now) => {
          const started = startSteps(now, getCamera(current, now, media.log));
          return { ...pick(started, ['grade', 'keys']), ...changeAt(started, getTime(), change), steps: getSteps(started.steps) };
        });
      }
      if (isWhole) {
        const next = getSteps(getWholeSteps(current));
        return { ...current, ...('look' in change && { look: change.look }), steps: next.length > 0 ? next : undefined };
      }
      if (!kind) {
        return current;
      }
      const next = getSteps(getCameraSteps(current, clip.mediaId));
      const mediaIds = [...new Set(kind.clips.map(({ mediaId }) => mediaId))];
      const others = (current.cameraSteps ?? []).filter(({ key }) => key !== kind.key);
      const all = next.length > 0 ? [...others, { key: kind.key, mediaIds, steps: next }] : others;
      return { ...current, cameraSteps: all.length > 0 ? all : undefined };
    }, group && `${group}-${scope}-${clip.id}`);

  const updateStep = (id: string, change: Partial<ColorStep>, group: string | null = null) => save((all) => all.map((step) => (step.id === id ? { ...step, ...change } : step)), {}, group);
  const setValues = (step: ColorStep, change: Pick<ColorStep, 'look' | 'grade'>, group: string) => {
    if (!isOwn(step)) {
      updateStep(step.id, change, `${group}-${step.id}`);
    } else if (step.kind === 'adjust') {
      save((all) => all, { grade: cleanGrade(change.grade) }, group);
    } else {
      save((all) => all, { [step.kind]: change.look }, group);
    }
  };
  const remove = (step: ColorStep) => {
    // Without its own values, it doesn't come back by itself
    const emptied: Change = !isOwn(step)
      ? {}
      : step.kind === 'adjust'
        ? { grade: undefined, keys: withoutKeys(shown, GRADES) }
        : step.kind === 'camera'
          ? { camera: timeline.camera ? NONE : undefined }
          : { [step.kind]: undefined };
    save((all) => all.filter(({ id }) => id !== step.id), emptied);
  };
  const add = (stepKind: ColorStepKind) => {
    // The first one of a clip is its own, so the simple mode uses it too
    const id = isClip && stepKind !== 'swap' && !steps.some((step) => step.id === stepKind) ? stepKind : createId();
    // Paint comes last, when the picture has its real colors
    const isAfter = (stepKind === 'swap' && isClip && getCameraSteps(timeline, clip.mediaId).length > 0) || undefined;
    save((all) => [...all, { id, kind: stepKind, ...(isAfter && { isAfter }) }]);
    setChosenId(id);
  };
  const move = (id: string, to: number) =>
    save((all) => {
      const others = all.filter((step) => step.id !== id);
      return [...others.slice(0, to), ...all.filter((step) => step.id === id), ...others.slice(to)];
    });
  const duplicate = (step: ColorStep) => {
    const copy = { ...step, ...valuesOf(step), id: createId() };
    save((all) => all.flatMap((item) => (item.id === step.id ? [item, copy] : [item])));
    setChosenId(copy.id);
  };
  const startFrom = (from: ColorStep[]) => {
    const fresh = from.map((step) => ({ ...step, id: createId() }));
    if (isClip) {
      const { steps: placed = [], ...values } = placeSteps(fresh, clip);
      save(() => placed, values);
    } else {
      save(() => fresh);
    }
  };
  /** Everything that was there before goes away, also the points that change it over time. */
  const chooseSaved = ({ steps: from }: Workflow) => {
    const fresh = from.map((step) => ({ ...step, id: createId() }));
    if (isClip) {
      onChange((current) => changeClip(current, clip.id, (now) => ({ ...placeSteps(fresh, now), look: fresh.find((step) => step.kind === 'look')?.look, keys: withoutKeys(now) })));
    } else {
      save(() => fresh, { look: undefined });
    }
  };
  const saveColor = (name: string) => {
    setIsSaving(false);
    // An object is only in its own clip
    saveWorkflows([...workflows, { id: createId(), name, projectId: tools.projectId, steps: steps.filter(({ only }) => !only).map((step) => ({ ...omit(step, ['look', 'grade']), ...valuesOf(step), id: createId() })) }]);
  };

  const describe = (workflow: Workflow) => workflow.steps.map((step) => step.name ?? t(KINDS[step.kind].name)).join(', ');

  const getHint = (step: ColorStep): string | null => {
    if (step.only) {
      return t(step.only.isAround ? 'Everything else' : 'Only the object');
    }
    if (step.kind === 'swap') {
      return step.swap?.to ? null : t('Nothing chosen yet');
    }
    const { look } = valuesOf(step);
    const name = look?.id && ([...LOOKS.map(({ id, name: label }) => ({ value: id, name: t(label) })), ...tools.getCameraItems(true)].find(({ value }) => value === look.id)?.name ?? null);
    return step.kind === 'adjust' ? null : name || t('Nothing chosen yet');
  };

  const press = (event: PointerEvent<HTMLElement>, id: string, from: number) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag({ id, from, to: from, y: event.clientY, moved: 0 });
  };
  const slide = (event: PointerEvent) => {
    const { clientY } = event;
    setDrag((current) => current && { ...current, moved: clientY - current.y, to: clamp(current.from + Math.round((clientY - current.y) / ROW), 0, steps.length - 1) });
  };
  const drop = () => {
    if (drag && drag.to !== drag.from) {
      move(drag.id, drag.to);
    }
    setDrag(null);
  };
  /** The others make room while one is dragged. */
  const getShift = (id: string, index: number): number => {
    if (!drag) {
      return 0;
    }
    if (drag.id === id) {
      return clamp(drag.moved, -drag.from * ROW, (steps.length - 1 - drag.from) * ROW);
    }
    return index > drag.from && index <= drag.to ? -ROW : index < drag.from && index >= drag.to ? ROW : 0;
  };

  const lutChoice = (step: ColorStep) => {
    const look = valuesOf(step).look;
    const choose = (id: string) => {
      const next = !id ? (step.kind === 'camera' && isOwn(step) ? NONE : undefined) : step.kind === 'look' ? startLook(id, look, 1) : { id, strength: 1 };
      setValues(step, { look: next }, `choose-${id}`);
      onDone();
      if (id && step.kind === 'look' && !steps.some((other) => other.kind === 'camera') && getCameraSteps(timeline, clip.mediaId).length === 0) {
        tools.remindCamera([clip]);
      }
    };
    // Only the clip's own step, because log that is developed twice has far too much color
    const items = step.kind === 'camera' ? tools.getCameraItems(look?.id === STANDARD || (isClip && isOwn(step) && Boolean(media.log))) : [{ value: '', name: t('None') }, ...(step.kind === 'look' ? LOOKS.map(({ id, name }) => ({ value: id, name: t(name) })) : []), ...tools.lutItems];
    return (
      <>
        <Chips<string> label={t(KINDS[step.kind].name)} items={items} value={look?.id ?? ''} onChange={choose} />
        <button type="button" onClick={() => tools.pickLut(choose, step.kind === 'camera')} className="flex h-9 items-center gap-1.5 text-sm font-semibold text-sky-700 dark:text-sky-300">
          <FileUp className="h-4 w-4" aria-hidden />
          {t('Add a LUT')}
        </button>
        {step.kind === 'camera' && !isWhole && <AlwaysForCamera media={media} look={look} />}
        {look?.id && (
          <Slider
            label={t('Strength')}
            value={look.strength}
            min={0}
            max={1}
            step={0.01}
            usual={1}
            format={toPercent}
            onChange={(strength) => setValues(step, { look: { ...look, strength } }, 'strength')}
            onDone={onDone}
            extra={isClip && isOwn(step) && step.kind === 'look' ? getKeyButton('Strength', 'look') : undefined}
          />
        )}
      </>
    );
  };
  const pickColor = (step: ColorStep) =>
    $colorPick.set({
      timeline: showBefore(timeline, clip.id, step.id, camera),
      clip,
      onPick: (from) => updateStep(step.id, { swap: { ...USUAL_SWAP, ...step.swap, from } }),
    });
  const { pickObject, isFollowingAway } = tools;
  const areaChoice = (step: ColorStep) => {
    const { only } = step;
    if (!isClip || clip.trackId !== VIDEO_TRACK_ID || (step.kind !== 'adjust' && step.kind !== 'look' && step.kind !== 'swap') || (!only && !pickObject)) {
      return null;
    }
    if (!only) {
      return (
        <Button variant="secondary-cta" aria-disabled={isFollowingAway || undefined} className={cn('h-10 w-full', isFollowingAway && 'opacity-50')} onClick={() => pickObject?.(clip, isOwn(step) ? undefined : step.id)}>
          <SquareDashedMousePointer />
          {t('Only an object')}
        </Button>
      );
    }
    return (
      <>
        <Chips<string>
          label={t('What changes')}
          items={[{ value: 'object', name: t('Only the object') }, { value: 'around', name: t('Everything else') }]}
          value={only.isAround ? 'around' : 'object'}
          onChange={(value) => updateStep(step.id, { only: { ...only, isAround: value === 'around' || undefined } })}
        />
        <Slider label={t('Soft edge')} value={only.softness} min={0} max={1} step={0.01} usual={USUAL_EDGE} format={toPercent} onChange={(softness) => updateStep(step.id, { only: { ...only, softness } }, 'edge')} onDone={onDone} />
        {!isFollowedThroughout(only.cutouts, timeline, clip) && <p className="text-xs text-amber-800 dark:text-amber-200">{t('A part of this clip has nothing chosen yet. Choose the object again there.')}</p>}
        <div className="grid grid-cols-2 gap-1.5">
          {pickObject && (
            <Button variant="secondary-cta" aria-disabled={isFollowingAway || undefined} className={cn('h-10 min-w-0 px-2 text-[13px]', isFollowingAway && 'opacity-50')} onClick={() => pickObject(clip, step.id)}>
              {t('Choose again')}
            </Button>
          )}
          <Button variant="secondary-cta" className="h-10 min-w-0 px-2 text-[13px]" onClick={() => updateStep(step.id, { only: undefined })}>
            {t('Whole picture')}
          </Button>
        </div>
      </>
    );
  };
  useRise(valuesRef, `${scope}-${chosen?.id}`);
  const chosenValues = chosen && (
    <div key={`${scope}-${chosen.id}`} ref={valuesRef} className={cn('space-y-3 pt-1', chosen.isOff && 'opacity-50')}>
      <p className="text-sm font-bold">{chosen.name ?? t(KINDS[chosen.kind].name)}</p>
      {areaChoice(chosen)}
      {(chosen.kind === 'adjust' || chosen.kind === 'swap') && isClip && getCameraSteps(timeline, clip.mediaId).length > 0 && (
        <Chips<string>
          label={t('When it happens')}
          items={[{ value: 'before', name: t('Before the base LUT') }, { value: 'after', name: t('After the base LUT') }]}
          value={chosen.isAfter ? 'after' : 'before'}
          onChange={(value) => updateStep(chosen.id, { isAfter: value === 'after' || undefined })}
        />
      )}
      {chosen.kind === 'swap' ? (
        <ColorChange
          swap={chosen.swap}
          strength={chosen.strength ?? 1}
          onPick={() => pickColor(chosen)}
          onChange={(swap, group) => updateStep(chosen.id, { swap }, `swap-${group}`)}
          onStrength={(strength) => updateStep(chosen.id, { strength: strength === 1 ? undefined : strength }, 'strength')}
          onDone={onDone}
        />
      ) : chosen.kind === 'adjust' ? (
        <>
          <Slider label={t('Strength')} value={chosen.strength ?? 1} min={0} max={1} step={0.01} usual={1} format={toPercent} onChange={(strength) => updateStep(chosen.id, { strength: strength === 1 ? undefined : strength }, 'strength')} onDone={onDone} />
          <AdjustValues grade={valuesOf(chosen).grade ?? {}} onChange={(grade) => setValues(chosen, { grade }, 'grade')} onDone={onDone} getKeyButton={isClip && isOwn(chosen) ? getKeyButton : undefined} />
        </>
      ) : (
        lutChoice(chosen)
      )}
    </div>
  );

  const doubled = !isClip && !isWhole && steps.some((step) => step.kind === 'camera' && step.look?.id) ? (kind?.clips ?? []).filter((item) => item.camera?.id) : [];
  const menuStep = menu && steps.find(({ id }) => id === menu.id);
  const menuIndex = menuStep ? steps.indexOf(menuStep) : -1;

  return (
    <Section part="steps" title={t('Color steps')}>
      <Chips<string>
        label={t('What it is for')}
        items={[...(isForWhole ? [] : [{ value: CLIP, name: t('This clip') }]), ...(kind ? [{ value: 'camera', name: t('This camera') }] : []), { value: WHOLE, name: t('Whole video') }]}
        value={isWhole ? WHOLE : isClip ? CLIP : 'camera'}
        onChange={setScope}
      />
      {!isClip && <p className="text-xs text-slate-600 dark:text-slate-400">{isWhole ? t('For every clip, after everything else.') : t('For all {count} clips of {name}, after the steps of each clip.', { count: kind?.clips.length ?? 0, name: kind ? tools.nameKind(kind) : '' })}</p>}
      {doubled.length > 0 && (
        <div className="space-y-2 rounded-md bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950/40 dark:text-amber-100">
          <p>{t('{count} of these clips have a base LUT of their own, so they get two.', { count: doubled.length })}</p>
          <Button
            variant="secondary-cta"
            className="h-9 w-full"
            onClick={() => onChange((current) => doubled.reduce((result, item) => updateClip(result, item.id, { camera: current.camera ? NONE : undefined, steps: item.steps?.filter(({ id }) => id !== 'camera') }), current))}
          >
            {t('Take away their own LUT')}
          </Button>
        </div>
      )}
      {steps.length > 0 && (
        <div ref={listRef} role="list" className="overflow-hidden rounded-md border border-slate-200 dark:border-slate-700">
          {steps.map((step, index) => {
            const { icon: Icon, name } = KINDS[step.kind];
            const label = step.name ?? t(name);
            const hint = getHint(step);
            const shift = getShift(step.id, index);
            return (
              <div
                key={step.id}
                role="listitem"
                data-step={step.kind}
                style={{ height: ROW, transform: shift ? `translateY(${shift}px)` : undefined }}
                className={cn(
                  'relative flex items-center border-b border-slate-200 bg-white last:border-0 dark:border-slate-700 dark:bg-slate-950',
                  step.id === chosen?.id && 'bg-sky-50 dark:bg-slate-800',
                  drag?.id === step.id ? 'z-10 shadow-lg' : drag && 'motion-safe:transition-transform',
                )}
                onContextMenu={(event) => {
                  event.preventDefault();
                  setMenu({ id: step.id, x: event.clientX, y: event.clientY });
                }}
              >
                <span
                  aria-hidden
                  onPointerDown={(event) => press(event, step.id, index)}
                  onPointerMove={slide}
                  onPointerUp={drop}
                  onPointerCancel={() => setDrag(null)}
                  className="flex h-full w-8 shrink-0 cursor-grab touch-none items-center justify-center text-slate-400 active:cursor-grabbing"
                >
                  <GripVertical className="h-4 w-4" />
                </span>
                {namedId === step.id ? (
                  <NameField
                    label={t('Name')}
                    value={label}
                    onCancel={() => setNamedId(null)}
                    onSave={(next) => {
                      setNamedId(null);
                      updateStep(step.id, { name: next === t(name) ? undefined : next });
                    }}
                  />
                ) : (
                  <button type="button" aria-pressed={step.id === chosen?.id} onClick={() => setChosenId(step.id)} onDoubleClick={() => setNamedId(step.id)} className={cn('flex h-full min-w-0 flex-1 items-center gap-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500', step.isOff && 'opacity-50')}>
                    <Icon className="h-4 w-4 shrink-0" aria-hidden />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold leading-tight">{label}</span>
                      {hint && <span className="block truncate text-xs leading-tight text-slate-600 dark:text-slate-400">{hint}</span>}
                    </span>
                  </button>
                )}
                <Button variant="ghost" size="icon" className="h-9 w-9 shrink-0" aria-pressed={!step.isOff} aria-label={`${label}: ${t(step.isOff ? 'Turn on' : 'Turn off')}`} title={t(step.isOff ? 'Turn on' : 'Turn off')} onClick={() => updateStep(step.id, { isOff: step.isOff ? undefined : true })}>
                  {step.isOff ? <EyeOff /> : <Eye />}
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-9 w-9 shrink-0"
                  aria-label={`${label}: ${t('Options')}`}
                  onClick={(event) => {
                    const { left, bottom } = event.currentTarget.getBoundingClientRect();
                    setMenu({ id: step.id, x: left, y: bottom });
                  }}
                >
                  <Ellipsis />
                </Button>
              </div>
            );
          })}
        </div>
      )}
      {steps.length === 0 && (
        <div className="space-y-1.5">
          <p className="text-sm text-slate-600 dark:text-slate-400">{t('Start with a workflow, or add steps one by one. The top one happens first.')}</p>
          {READY_WORKFLOWS.map((workflow) => (
            <Button key={workflow.id} variant="secondary-cta" className="h-auto min-h-11 w-full flex-col items-start gap-0 whitespace-normal px-3 py-1.5 text-left" onClick={() => startFrom(workflow.steps)}>
              <span>{t(workflow.name)}</span>
              <span className="text-xs font-normal text-slate-600 dark:text-slate-400">{describe(workflow)}</span>
            </Button>
          ))}
        </div>
      )}
      <div className="grid grid-cols-2 gap-1.5">
        {KIND_ORDER.map((stepKind) => (
          <Button key={stepKind} variant="secondary-cta" className="h-10 min-w-0 justify-start gap-1.5 px-2 text-[13px] last:odd:col-span-2" onClick={() => add(stepKind)}>
            <Plus />
            <span className="truncate">{t(KINDS[stepKind].name)}</span>
          </Button>
        ))}
      </div>
      {chosenValues}
      {(steps.length > 0 || saved.length > 0) && (
        <div className="space-y-2 pt-1">
          <p className="text-sm font-semibold">{t('Saved colors')}</p>
          {steps.length > 0 &&
            (isSaving ? (
              <div className="flex">
                <NameField label={t('Name of this color')} value="" onSave={saveColor} onCancel={() => setIsSaving(false)} />
              </div>
            ) : (
              <Button variant="secondary-cta" className="h-10 w-full" onClick={() => setIsSaving(true)}>
                <Bookmark />
                {t('Save color')}
              </Button>
            ))}
          <OwnList
            items={saved.map((color) => ({ id: color.id, name: color.name, hint: describe(color), isEverywhere: !color.projectId }))}
            onChoose={(id) => saved.filter((color) => color.id === id).forEach(chooseSaved)}
            onShare={shareWorkflow}
            onRemove={removeWorkflow}
          />
        </div>
      )}
      {menu && menuStep && (
        <ClipMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          groups={[
            [
              { label: 'Rename', icon: Pencil, onSelect: () => setNamedId(menuStep.id) },
              { label: 'Duplicate', icon: Copy, onSelect: () => duplicate(menuStep) },
              { label: 'Move up', icon: ArrowUp, onSelect: () => move(menuStep.id, menuIndex - 1), isDisabled: menuIndex === 0 },
              { label: 'Move down', icon: ArrowDown, onSelect: () => move(menuStep.id, menuIndex + 1), isDisabled: menuIndex === steps.length - 1 },
            ],
            [{ label: 'Delete', icon: Trash2, onSelect: () => remove(menuStep), isRed: true }],
          ]}
        />
      )}
    </Section>
  );
};

export default ColorSteps;
