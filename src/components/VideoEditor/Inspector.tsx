import { Fragment, type ReactNode } from 'react';
import { isEqual, round } from 'lodash-es';
import { Diamond } from 'lucide-react';
import { useStore } from '@nanostores/react';
import { usePageText } from '@/i18n/usePageText';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { $preview, PREVIEWS, setPreview, type Preview } from '@/lib/videoEditor/lightPreview';
import { cleanView, getSmallestView, LARGEST_VIEW, MOST_TURN, setFit, USUAL_VIEW, type View } from '@/lib/videoEditor/framing';
import { USUAL_STRENGTH } from '@/lib/videoEditor/effects';
import { USUAL_TRANSITION } from '@/lib/videoEditor/transitions';
import { FadeButtons, SlowMoves } from './FadeTools';
import { LoopChips, MoveChips, MovePoints } from './MoveTools';
import { EffectChips, PAN_ZOOM, setEveryTransition, TransitionChips } from './MotionChips';
import MomentPicker from './MomentPicker';
import { UNDER_VOICE } from '@/lib/videoEditor/levels';
import { canSoundAt } from '@/lib/videoEditor/stretch';
import { changeAt, hasMovePoints, removePoint, setPoint, stopMoving } from '@/lib/videoEditor/moves';
import { changeClip, changesSound, getLength, getSpan, getSpeed, getVideoClips, NO_END, setRamp, setReversed, setSpeed, trimEnd, updateClip } from '@/lib/videoEditor/timeline';
import { isSongFile, SHAPE_RATIOS, toSeconds, toTicks, type Clip, type Crop, type KeepInPlace, type KeyName, type Media, type MoveId, type Place, type StickerLoop, type Timeline } from '@/lib/videoEditor/types';
import { NO_CROP, withoutKeys } from '@/lib/videoEditor/keyPoints';
import { makeSlowMove, pointFades, pointZoom, toggleFade, type FadeName } from '@/lib/videoEditor/fades';
import { getLongestDissolve } from '@/lib/videoEditor/scene';
import { getPartUnder } from '@/lib/videoEditor/behind';
import { CLOSEST_KEEP, isKeptThroughout } from '@/lib/videoEditor/keepInPlace';
import ColorPanel from './ColorPanel';
import { KeyButton } from './KeyPoints';
import { Chips, NumberField, Section, Slider, toPercent } from './controls';
import type { ColorTools } from './useColorTools';
import { TimeSlider } from './TimeSlider';
import SpeedCurve, { RampChips, type ChangeRamp } from './SpeedCurve';
import type { ImproveTools } from './useImproveTools';
import type { ChangeTimeline } from './useTimelineHistory';

interface InspectorProps {
  timeline: Timeline;
  /** What the values belong to, or nothing for the whole video. */
  clip: Clip | undefined;
  media: Media | undefined;
  isMain: boolean;
  onChange: ChangeTimeline;
  onDone: () => void;
  onEditTitle: () => void;
  /** Missing where this device can't do it. */
  onBehind?: () => void;
  /** Chooses what stays in place. Missing like the one above. */
  onKeep?: (clip: Clip) => void;
  isFollowingAway: boolean;
  color: ColorTools;
  improve: ImproveTools;
  /** Takes the sound out of the clip. */
  onSeparate: () => void;
  /** Another part of the song. */
  onPickPart: () => void;
  /** Another effect, for only a part of the video. */
  onAddEffect: () => void;
  speeds: { value: number; name: string }[];
  /** Makes the clip slow on every beat. Missing when no beat is in it. */
  onBeatRamp?: () => void;
  onMoment: (clip: Clip, offset: number) => void;
  onMomentDone: () => void;
  /** Where the red line is, when the clip moves. */
  time: number;
  getTime: () => number;
  onSeek: (time: number) => void;
  onMove: (clip: Clip, move: MoveId | null) => void;
  onLoop: (clip: Clip, loop: StickerLoop | null) => void;
  /** Zooms from one part of the picture to another. While that is open, nothing else shows with it. */
  zoomFrames: { isOpen: boolean; panel: ReactNode };
  /** Where the video shows, to draw a graph of its light. */
  getCanvas: () => HTMLCanvasElement | null;
  parts: readonly ValuePart[];
}

/** Something always has to be left of the picture. */
const MOST_CROP = 0.95;
/** In seconds. The slider only goes to 20, where it's still easy to aim. */
const LONGEST_FREEZE = 600;
/** What shows with the color tools. Everything else belongs to the editing tools. */
const COLOR_PARTS = ['graph', 'copy', 'grain', 'steps'] as const;
const EDIT_PARTS = ['title', 'speed', 'freeze', 'moment', 'transition', 'position', 'place', 'crop', 'fades', 'blur', 'zoom', 'movement', 'effect', 'steady', 'keep', 'sound', 'video-fades', 'preview'] as const;
export type ValuePart = (typeof COLOR_PARTS)[number] | (typeof EDIT_PARTS)[number];
export const VALUE_PAGES: Record<'edit' | 'color', readonly ValuePart[]> = { edit: EDIT_PARTS, color: COLOR_PARTS };

/** The values of tools that can be turned off, and whether a clip uses them. */
const PART_TOOLS: Partial<Record<ValuePart, { tool: string; isUsed: (clip: Clip) => boolean }>> = {
  moment: { tool: 'Other moment', isUsed: () => false },
  crop: { tool: 'Crop', isUsed: ({ crop, keys }) => crop !== undefined || ['cropLeft', 'cropRight', 'cropTop', 'cropBottom'].some((name) => name in (keys ?? {})) },
  blur: { tool: 'Blur', isUsed: ({ blur, keys }) => Boolean(blur) || keys?.blur !== undefined },
  zoom: { tool: 'Zoom', isUsed: ({ zoom }) => zoom !== undefined },
  effect: { tool: 'Effects', isUsed: ({ effect }) => effect !== undefined },
  steady: { tool: 'Shaky video', isUsed: ({ steady }) => steady !== undefined },
  keep: { tool: 'Keep in place', isUsed: ({ keep }) => keep !== undefined },
  graph: { tool: 'Light graph', isUsed: () => false },
  copy: { tool: 'Copy color', isUsed: () => false },
  grain: { tool: 'Less grain', isUsed: ({ grade }) => Boolean(grade?.clean) },
};

/** Without the ones of tools that are turned off. What a clip uses still shows, so it can be changed. */
export const getShownParts = (parts: readonly ValuePart[], clip: Clip | undefined, hiddenTools: readonly string[]): ValuePart[] =>
  parts.filter((part) => {
    const owner = PART_TOOLS[part];
    return !owner || !hiddenTools.includes(owner.tool) || (clip !== undefined && owner.isUsed(clip));
  });

const PREVIEW_NAMES: Record<Preview, string> = { auto: 'Automatic', light: 'Lighter copies', full: 'Originals' };

const LONGER_THAN_VIDEO = "It can't be longer than the video, {count} seconds.";
const LONGER_THAN_CLIP = "It can't be longer than the clip, {count} seconds.";

const toTime = (value: number): string => `${value.toFixed(1)}s`;

/** Every value there is, for the mode that shows everything. */
const Inspector = ({ timeline, clip, media, isMain, onChange, onDone, onEditTitle, onBehind, onKeep, isFollowingAway, color, improve, onSeparate, onPickPart, onAddEffect, speeds, onBeatRamp, onMoment, onMomentDone, time, getTime, onSeek, onMove, onLoop, zoomFrames, getCanvas, parts }: InspectorProps) => {
  const shows = (part: ValuePart) => parts.includes(part);
  const { t } = usePageText();
  const preview = useStore($preview);

  /** Sounds and pictures alike: every value with one of these can change while the clip plays. */
  const getKeyButton = (label: string, name: KeyName) =>
    clip && <KeyButton label={t(label)} name={name} clip={clip} time={time} getTime={getTime} onChange={(getChange) => onChange((current) => changeClip(current, clip.id, getChange))} />;

  if (!clip) {
    return (
      <>
        {shows('video-fades') && (
          <Section part="video-fades" title={t('Fades')}>
            <TimeSlider label="Comes in from black" value={toSeconds(timeline.fadeIn ?? 0)} min={0} reach={4} longest={toSeconds(getLength(timeline))} why={LONGER_THAN_VIDEO} step={0.1} usual={0} onChange={(seconds) => onChange((current) => ({ ...current, fadeIn: toTicks(seconds) || undefined }), 'video-in')} onDone={onDone} />
            <TimeSlider label="Goes to black" value={toSeconds(timeline.fadeOut ?? 0)} min={0} reach={6} longest={toSeconds(getLength(timeline))} why={LONGER_THAN_VIDEO} step={0.1} usual={0} onChange={(seconds) => onChange((current) => ({ ...current, fadeOut: toTicks(seconds) || undefined }), 'video-out')} onDone={onDone} />
          </Section>
        )}
        {shows('preview') && (
          <Section part="preview" title={t('Preview plays')}>
            <Chips<Preview> label={t('Preview plays')} items={PREVIEWS.map((value) => ({ value, name: t(PREVIEW_NAMES[value]) }))} value={preview} onChange={setPreview} />
            <p className="text-xs text-slate-600 dark:text-slate-400">{t('Lighter copies play more smoothly. Exports always use the originals.')}</p>
          </Section>
        )}
      </>
    );
  }

  const { id, place, zoom, text } = clip;
  const update = (change: Partial<Clip>, group: string) => onChange((current) => changeClip(current, id, (now) => changeAt(now, getTime(), change)), `${group}-${id}`);
  const changeNow = (getChange: (now: Clip) => Partial<Clip>) => onChange((current) => changeClip(current, id, getChange));
  const slide = (label: string, value: number, range: [number, number, number], usual: number, format: (value: number) => string, save: (value: number) => void, key?: KeyName) => (
    <Slider extra={key && getKeyButton(label, key)} label={t(label)} value={value} min={range[0]} max={range[1]} step={range[2]} usual={usual} format={format} onChange={save} onDone={onDone} />
  );
  const view = clip.view ?? USUAL_VIEW;
  const setView = (change: Partial<View>) => update({ view: cleanView({ ...view, ...change }) }, 'view');
  const setPlace = (change: Partial<Place>) => place && update({ place: { ...place, ...change } }, 'place');
  const { keep } = clip;
  const part = getPartUnder(timeline, clip, clip);
  const setKeep = (change: Partial<KeepInPlace>) => keep && update({ keep: { ...keep, ...change } }, 'keep');
  const crop = clip.crop ?? NO_CROP;
  const setCrop = (change: Partial<Crop>) => {
    const next = { ...crop, ...change };
    update({ crop: isEqual(next, NO_CROP) ? undefined : next }, 'crop');
  };
  const hasPicture = !clip.isSound && (media?.kind === 'video' || media?.kind === 'picture');
  const isMoving = !clip.isSound && media?.kind === 'video';
  const speed = getSpeed(clip);
  const changeRamp: ChangeRamp = (ramp, part) => onChange((current) => (ramp ? setRamp(current, id, ramp, part) : setSpeed(current, id, 1)), part && `ramp-${id}`);
  const isFirst = getVideoClips(timeline)[0]?.id === id;
  const ratio = media && media.height > 0 ? media.width / media.height : 1;
  /** What is on top of the video zooms inside its own edges, which its size can't do. */
  const hasPointZoom = isMain && !zoom;
  const fadeNames: FadeName[] = [...(hasPicture ? (['opacity'] as const) : []), ...(media?.hasSound && !clip.isFrozen ? (['volume'] as const) : [])];
  const opacitySlider = place
    ? slide('Opacity', place.opacity, [0, 1, 0.01], 1, toPercent, (opacity) => setPlace({ opacity }), 'opacity')
    : slide('Opacity', clip.opacity ?? 1, [0, 1, 0.01], 1, toPercent, (opacity) => update({ opacity: opacity === 1 ? undefined : opacity }, 'opacity'), 'opacity');
  const fades = shows('fades') && (
    <Section part="fades" title={t(hasPicture ? 'Opacity and fades' : 'Fades')}>
      {!text &&
        fadeNames.map((name) => (
          <Fragment key={name}>
            <FadeButtons name={name} clip={clip} hasTitle={fadeNames.length > 1} onToggle={(side) => changeNow((now) => toggleFade(now, fadeNames, name, side))} />
            {name === 'opacity' && opacitySlider}
          </Fragment>
        ))}
      {!text && ((clip.fadeIn ?? 0) > 0 || (clip.fadeOut ?? 0) > 0) && (
        <Button variant="secondary-cta" className="h-10 w-full" onClick={() => changeNow((now) => pointFades(now, fadeNames))}>
          <Diamond />
          {t('Change it with keyframes')}
        </Button>
      )}
      {!text && <p className="text-xs text-slate-600 dark:text-slate-400">{t('A fade is two keyframes on the clip. Drag them on the timeline to make it longer or shorter.')}</p>}
      {text && <p className="text-sm text-slate-600 dark:text-slate-400">{t('Titles come in and go away by themselves.')}</p>}
    </Section>
  );

  return (
    <>
      {shows('title') && text && (
        <Section part="title" title={t(text.sticker ? 'Stickers' : 'Title')}>
          <p className="truncate text-sm">{text.title || text.subtitle}</p>
          <Button variant="secondary-cta" className="h-10 w-full" onClick={onEditTitle}>
            {t(text.sticker ? 'Change the sticker' : 'Edit the title')}
          </Button>
          {onBehind && (
            <Button variant="secondary-cta" aria-disabled={isFollowingAway || undefined} className={cn('h-10 w-full', isFollowingAway && 'opacity-50')} onClick={onBehind}>
              {t(clip.behind ? 'Change what it is behind' : 'Behind something')}
            </Button>
          )}
          {text.sticker && <LoopChips clip={clip} onChange={(loop) => onLoop(clip, loop)} />}
        </Section>
      )}
      {shows('speed') && isMoving && !clip.isFrozen && (
        <Section part="speed" title={t('Speed')}>
          <Chips<number | null> label={t('Speed')} items={speeds} value={clip.ramp ? null : speed} onChange={(value) => value !== null && onChange((current) => setSpeed(current, id, value))} />
          {!clip.ramp && slide('Exact speed', speed, [0.1, 8, 0.05], 1, (value) => `${value.toFixed(2)}x`, (value) => onChange((current) => setSpeed(current, id, value), `speed-${id}`))}
          <p className="text-xs font-semibold text-slate-600 dark:text-slate-400">{t('Speed ramps')}</p>
          <RampChips hasOwn clip={clip} onChange={changeRamp} />
          {clip.ramp && <SpeedCurve key={id} clip={clip} ramp={clip.ramp} onChange={changeRamp} onDone={onDone} getTime={getTime} onBeat={onBeatRamp} />}
          {clip.ramp && media?.hasSound && <p className="text-xs text-slate-600 dark:text-slate-400">{t('While its speed changes, a clip has no sound of its own.')}</p>}
          <Chips<string>
            label={t('Direction')}
            items={[
              { value: 'forward', name: t('Forwards') },
              { value: 'back', name: t('Backwards') },
            ]}
            value={clip.isReversed ? 'back' : 'forward'}
            onChange={(value) => onChange((current) => setReversed(current, id, value === 'back'))}
          />
          {changesSound(clip) && !clip.ramp && media?.hasSound && (
            <>
              <Chips<string>
                label={t('Sound at this speed')}
                items={[
                  { value: 'no', name: t('Silent') },
                  { value: 'yes', name: t('With its sound') },
                ]}
                value={clip.hasSpeedSound ? 'yes' : 'no'}
                onChange={(value) => update({ hasSpeedSound: value === 'yes' || undefined }, 'speed-sound')}
              />
              {!canSoundAt(speed) && <p className="text-xs text-slate-600 dark:text-slate-400">{t('This speed is too far from normal to understand anything, so it stays silent.')}</p>}
            </>
          )}
        </Section>
      )}
      {shows('freeze') && clip.isFrozen && (
        <Section part="freeze" title={t('Freeze')}>
          {slide('How long it stays', toSeconds(clip.duration), [0.1, 20, 0.1], 2, toTime, (seconds) => onChange((current) => trimEnd(current, id, clip.start + toTicks(seconds), NO_END), `length-${id}`))}
          <NumberField label={t('Exact length')} value={toSeconds(clip.duration)} min={0.1} max={LONGEST_FREEZE} unit={t('seconds')} onChange={(seconds) => onChange((current) => trimEnd(current, id, clip.start + toTicks(seconds), NO_END))} />
        </Section>
      )}
      {shows('moment') && isMoving && media && (clip.isFrozen || toSeconds(media.duration - getSpan(clip)) > 0.1) && (
        <Section part="moment" title={t('Other moment')}>
          <MomentPicker clip={clip} media={media} onChange={(offset) => onMoment(clip, offset)} onDone={onMomentDone} />
          <p className="text-xs text-slate-600 dark:text-slate-400">{t('Drag the frame to show another part of this file. The clip keeps its length and its place.')}</p>
        </Section>
      )}
      {shows('transition') && isMain && hasPicture && !isFirst && (
        <Section part="transition" title={t('Transition from the clip before')}>
          <TransitionChips clip={clip} onChange={(changes) => update(changes, 'transition')} />
          {clip.dissolve !== undefined && (
            <>
              <TimeSlider label="Takes" value={toSeconds(clip.dissolve)} min={0.1} reach={2} longest={toSeconds(getLongestDissolve(timeline, clip))} why="It can't be longer than half of the shorter clip, {count} seconds." step={0.05} usual={USUAL_TRANSITION} onChange={(seconds) => update({ dissolve: toTicks(seconds) }, 'dissolve')} onDone={onDone} />
              <Button variant="secondary-cta" className="h-10 w-full" onClick={() => onChange((current) => setEveryTransition(current, clip))}>
                {t('Use it on every cut')}
              </Button>
            </>
          )}
        </Section>
      )}
      {shows('position') && isMain && hasPicture && (
        <Section part="position" title={t('Position')}>
          <Chips<Clip['fit'] | 'blur'>
            label={t('Shape')}
            items={[
              { value: 'fill', name: t('Fill the frame') },
              { value: 'fit', name: t('Show all of it') },
              { value: 'blur', name: t('Blurred edges') },
            ]}
            value={clip.fit === 'fit' && clip.backdrop ? 'blur' : clip.fit}
            onChange={(next) => update({ ...setFit(clip, next === 'fill' ? 'fill' : 'fit'), backdrop: next === 'blur' ? next : undefined }, 'fit')}
          />
          {slide('Size', view.size, [getSmallestView(clip.fit), LARGEST_VIEW, 0.01], 1, toPercent, (size) => setView({ size }), 'size')}
          {!keep && slide('Left and right', view.x, [-1, 1, 0.01], 0, toPercent, (x) => setView({ x }), 'x')}
          {!keep && slide('Up and down', view.y, [-1, 1, 0.01], 0, toPercent, (y) => setView({ y }), 'y')}
          {slide('Straighten', view.turn, [-MOST_TURN, MOST_TURN, 0.5], 0, (value) => `${round(value, 1)}°`, (turn) => setView({ turn }), 'turn')}
          <p className="text-xs text-slate-600 dark:text-slate-400">{t('You can also drag the picture itself, and pinch or scroll to make it larger.')}</p>
        </Section>
      )}
      {shows('place') && place && (
        <Section part="place" title={t('Place')}>
          {slide('Left and right', place.x, [0, 1, 0.005], 0.5, toPercent, (x) => setPlace({ x }), 'x')}
          {slide('Up and down', place.y, [0, 1, 0.005], 0.5, toPercent, (y) => setPlace({ y }), 'y')}
          {slide('Size', place.size, [0.05, 2, 0.01], 1, toPercent, (size) => setPlace({ size }), 'size')}
          {slide('Turn', place.turn, [-180, 180, 1], 0, (value) => `${Math.round(value)}°`, (turn) => setPlace({ turn }), 'turn')}
          {text && opacitySlider}
        </Section>
      )}
      {shows('crop') && hasPicture && (
        <Section part="crop" title={t('Crop')}>
          {slide('Left', crop.left, [0, MOST_CROP, 0.005], 0, toPercent, (left) => setCrop({ left }), 'cropLeft')}
          {slide('Right', crop.right, [0, MOST_CROP, 0.005], 0, toPercent, (right) => setCrop({ right }), 'cropRight')}
          {slide('Top', crop.top, [0, MOST_CROP, 0.005], 0, toPercent, (top) => setCrop({ top }), 'cropTop')}
          {slide('Bottom', crop.bottom, [0, MOST_CROP, 0.005], 0, toPercent, (bottom) => setCrop({ bottom }), 'cropBottom')}
        </Section>
      )}
      {hasPicture && fades}
      {shows('blur') && (text || hasPicture) && (
        <Section part="blur" title={t('Blur')}>
          {slide('Blur', clip.blur ?? 0, [0, 1, 0.01], 0, toPercent, (blur) => update({ blur: blur || undefined }, 'blur'), 'blur')}
        </Section>
      )}
      {shows('zoom') && hasPicture && (
        <Section part="zoom" title={t('Zoom')}>
          {zoomFrames.panel}
          {zoomFrames.isOpen ? null : hasPointZoom ? (
            <SlowMoves onChoose={(move) => changeNow((now) => makeSlowMove(now, move, ratio, SHAPE_RATIOS[timeline.shape]))} />
          ) : (
            <>
              {slide('At the start', zoom?.from ?? 1, [1, 2, 0.01], 1, toPercent, (from) => update({ zoom: { to: 1, ...zoom, from } }, 'zoom'))}
              {slide('At the end', zoom?.to ?? 1, [1, 2, 0.01], 1, toPercent, (to) => update({ zoom: { from: 1, ...zoom, to } }, 'zoom'))}
              <Chips<number>
                label={t('Slow move')}
                items={[
                  { value: -1, name: t('To the left') },
                  { value: 0, name: t('No move') },
                  { value: 1, name: t('To the right') },
                ]}
                value={zoom?.across ?? 0}
                onChange={(across) => update({ zoom: across ? { from: Math.max(zoom?.from ?? 1, PAN_ZOOM), to: Math.max(zoom?.to ?? 1, PAN_ZOOM), across } : zoom && zoom.from === zoom.to ? undefined : zoom && { ...zoom, across: undefined } }, 'move')}
              />
              {zoom && <TimeSlider label="Takes" value={toSeconds(zoom.over ?? clip.duration)} min={0.1} reach={Infinity} longest={toSeconds(clip.duration)} why={LONGER_THAN_CLIP} step={0.05} usual={toSeconds(clip.duration)} onChange={(over) => update({ zoom: { ...zoom, over: over >= toSeconds(clip.duration) - 0.03 ? undefined : toTicks(over) } }, 'zoom')} onDone={onDone} />}
              {isMain && zoom && !hasMovePoints(clip) && (
                <Button variant="secondary-cta" className="h-10 w-full" onClick={() => changeNow((now) => pointZoom(now, ratio, SHAPE_RATIOS[timeline.shape]))}>
                  <Diamond />
                  {t('Change it with keyframes')}
                </Button>
              )}
            </>
          )}
        </Section>
      )}
      {shows('movement') && (place || (isMain && hasPicture)) && (
        <Section part="movement" title={t('Movement')}>
          {place && <MoveChips clip={clip} onChange={(move) => onMove(clip, move)} />}
          <MovePoints
            clip={clip}
            time={time}
            onSet={() => changeNow((now) => setPoint(now, getTime()))}
            onRemove={() => changeNow((now) => removePoint(now, getTime()))}
            onRemoveAll={() => changeNow((now) => stopMoving(now, getTime()))}
            onSeek={onSeek}
          />
        </Section>
      )}
      {hasPicture && media && (
        <ColorPanel
          timeline={timeline}
          clip={clip}
          media={media}
          tools={color}
          onChange={update}
          onChangeTimeline={onChange}
          getTime={getTime}
          onChangeAll={(change) => onChange((current) => getVideoClips(current).reduce((result, item) => updateClip(result, item.id, { ...change, keys: withoutKeys(item) }), current))}
          getKeyButton={getKeyButton}
          onDone={onDone}
          getCanvas={getCanvas}
          shows={shows}
        />
      )}
      {shows('effect') && isMain && hasPicture && (
        <Section part="effect" title={t('Effect')}>
          <Button variant="secondary-cta" className="h-10 w-full" onClick={onAddEffect}>
            {t('Add one at the red line')}
          </Button>
          <p className="text-xs font-semibold text-slate-600 dark:text-slate-400">{t('For the whole clip')}</p>
          <EffectChips clip={clip} onChange={(changes) => update(changes, 'effect')} />
          {clip.effect && slide('Strength', clip.effect.strength, [0.05, 1, 0.01], USUAL_STRENGTH, toPercent, (strength) => clip.effect && update({ effect: { ...clip.effect, strength } }, 'effect-strength'), 'effect')}
        </Section>
      )}
      {shows('steady') && isMoving && (
        <Section part="steady" title={t('Shaky video')}>
          {media?.motion ? (
            slide('Steady', clip.steady ?? 0, [0, 1, 0.01], 0, toPercent, (steady) => update({ steady: steady || undefined }, 'steady'))
          ) : (
            <Button variant="secondary-cta" className="h-10 w-full" onClick={() => improve.makeSteady([clip], 0.6)}>
              {t('Make it steady')}
            </Button>
          )}
        </Section>
      )}
      {shows('keep') && isMain && isMoving && (keep || onKeep) && (
        <Section part="keep" title={t('Keep in place')}>
          {keep ? (
            <>
              {slide('Left and right', keep.x, [0, 1, 0.005], 0.5, toPercent, (x) => setKeep({ x }))}
              {slide('Up and down', keep.y, [0, 1, 0.005], 0.5, toPercent, (y) => setKeep({ y }))}
              {slide('How close', keep.zoom, [1, CLOSEST_KEEP, 0.01], 1, toPercent, (closer) => setKeep({ zoom: closer }))}
              <TimeSlider label="How softly it follows" value={keep.softness} min={0} reach={2} longest={toSeconds(clip.duration)} why={LONGER_THAN_CLIP} step={0.05} usual={0.4} onChange={(softness) => setKeep({ softness })} onDone={onDone} />
              <p className="text-xs text-slate-600 dark:text-slate-400">{t("You can also drag the picture. If it can't get all the way to its place, make it closer.")}</p>
              {!isKeptThroughout(keep, part.from, part.to) && <p className="text-xs text-amber-800 dark:text-amber-200">{t('In a part of this clip nobody was followed or can be seen, so the picture stays still there.')}</p>}
              <div className="grid grid-cols-2 gap-1.5">
                {onKeep && (
                  <Button variant="secondary-cta" aria-disabled={isFollowingAway || undefined} className={cn('h-10 min-w-0 px-2 text-[13px]', isFollowingAway && 'opacity-50')} onClick={() => onKeep(clip)}>
                    {t('Choose again')}
                  </Button>
                )}
                <Button variant="secondary-cta" className="h-10 min-w-0 px-2 text-[13px]" onClick={() => update({ keep: undefined }, 'no-keep')}>
                  {t('Stop following')}
                </Button>
              </div>
            </>
          ) : (
            <Button variant="secondary-cta" aria-disabled={isFollowingAway || undefined} className={cn('h-10 w-full', isFollowingAway && 'opacity-50')} onClick={() => onKeep?.(clip)}>
              {t('Choose who or what')}
            </Button>
          )}
        </Section>
      )}
      {shows('sound') && !text && media?.hasSound && !clip.isFrozen && (!changesSound(clip) || clip.hasSpeedSound) && (
        <Section part="sound" title={t('Sound')}>
          {slide('Volume', clip.volume ?? 1, [0, 2, 0.01], 1, toPercent, (volume) => update({ volume: volume === 1 ? undefined : volume }, 'volume'), 'volume')}
          {isSongFile(media) && (
            <Button variant="secondary-cta" className="h-10 w-full" onClick={onPickPart}>
              {t('Choose the part')}
            </Button>
          )}
          {media.kind === 'video' && (
            <Chips<string> label={t('Hear this clip')} items={[{ value: 'no', name: t('Like the others') }, { value: 'yes', name: t('Hear this clip') }]} value={clip.isHeard ? 'yes' : 'no'} onChange={(value) => update({ isHeard: value === 'yes' || undefined }, 'heard')} />
          )}
          {clip.isHeard && slide('How loud the song stays', timeline.songUnder ?? UNDER_VOICE, [0, 1, 0.01], UNDER_VOICE, toPercent, (songUnder) => onChange((current) => ({ ...current, songUnder }), 'song-under'))}
          {isMoving && (clip.volume !== 0 || clip.keys?.volume) && (
            <Button variant="secondary-cta" className="h-10 w-full" onClick={onSeparate}>
              {t('Separate sound')}
            </Button>
          )}
          <Chips<string> label={t('Clean voice')} items={[{ value: 'no', name: t('As filmed') }, { value: 'yes', name: t('Clean voice') }]} value={clip.hasCleanVoice ? 'yes' : 'no'} onChange={(value) => (value === 'yes') !== Boolean(clip.hasCleanVoice) && improve.toggleVoice(clip)} />
        </Section>
      )}
      {!hasPicture && fades}
    </>
  );
};

export default Inspector;
