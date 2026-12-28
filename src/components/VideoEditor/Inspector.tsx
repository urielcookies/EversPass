import { useStore } from '@nanostores/react';
import { usePageText } from '@/i18n/usePageText';
import { FileUp } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CAPTION_STYLES, getCaptionPlace, getCaptionStyle } from '@/lib/videoEditor/captions';
import { $preview, PREVIEWS, setPreview, type Preview } from '@/lib/videoEditor/lightPreview';
import { cleanView, getSmallestView, LARGEST_VIEW, MOST_TURN, setFit, USUAL_VIEW, type View } from '@/lib/videoEditor/framing';
import { USUAL_STRENGTH } from '@/lib/videoEditor/effects';
import { getTransitionSeconds } from '@/lib/videoEditor/transitions';
import { LoopChips, MoveChips, MovePoints } from './MoveTools';
import { EffectChips, PAN_ZOOM, setEveryTransition, TransitionChips } from './MotionChips';
import MomentPicker from './MomentPicker';
import { UNDER_VOICE } from '@/lib/videoEditor/levels';
import { canSoundAt } from '@/lib/videoEditor/stretch';
import { LOOKS } from '@/lib/videoEditor/looks';
import { changeAt, removePoint, setPoint, stopMoving } from '@/lib/videoEditor/moves';
import { changeClip, changesSound, getSpan, getSpeed, getVideoClips, NO_END, setReversed, setSpeed, trimEnd, updateClip } from '@/lib/videoEditor/timeline';
import { isSongFile, toSeconds, toTicks, type Clip, type Look, type Media, type MoveId, type Place, type StickerLoop, type Timeline } from '@/lib/videoEditor/types';
import ColorPanel from './ColorPanel';
import { Chips, Section, Slider, toPercent } from './controls';
import type { CaptionTools } from './useCaptionTools';
import { startLook, type ColorTools } from './useColorTools';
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
  color: ColorTools;
  captions: CaptionTools;
  improve: ImproveTools;
  /** Takes the sound out of the clip. */
  onSeparate: () => void;
  /** Another part of the song. */
  onPickPart: () => void;
  speeds: { value: number; name: string }[];
  onMoment: (clip: Clip, offset: number) => void;
  onMomentDone: () => void;
  /** Where the red line is, when the clip moves. */
  time: number;
  getTime: () => number;
  onSeek: (time: number) => void;
  onMove: (clip: Clip, move: MoveId | null) => void;
  onLoop: (clip: Clip, loop: StickerLoop | null) => void;
  /** Where the video shows, to draw a graph of its light. */
  getCanvas: () => HTMLCanvasElement | null;
  parts: readonly ValuePart[];
}

/** What shows with the color tools. Everything else belongs to the editing tools. */
const COLOR_PARTS = ['graph', 'copy', 'camera', 'light', 'wheels', 'curves', 'look', 'video-color'] as const;
const EDIT_PARTS = ['title', 'place', 'movement', 'moment', 'position', 'freeze', 'speed', 'steady', 'zoom', 'sound', 'transition', 'effect', 'fades', 'video-fades', 'captions', 'preview'] as const;
export type ValuePart = (typeof COLOR_PARTS)[number] | (typeof EDIT_PARTS)[number];
export const VALUE_PAGES: Record<'edit' | 'color', readonly ValuePart[]> = { edit: EDIT_PARTS, color: COLOR_PARTS };

const PREVIEW_NAMES: Record<Preview, string> = { auto: 'Automatic', light: 'Lighter copies', full: 'Originals' };

const toTime = (value: number): string => `${value.toFixed(1)}s`;

/** Every value there is, for the mode that shows everything. */
const Inspector = ({ timeline, clip, media, isMain, onChange, onDone, onEditTitle, color, captions, improve, onSeparate, onPickPart, speeds, onMoment, onMomentDone, time, getTime, onSeek, onMove, onLoop, getCanvas, parts }: InspectorProps) => {
  const shows = (part: ValuePart) => parts.includes(part);
  const { t } = usePageText();
  const preview = useStore($preview);
  const lookItems = [{ value: null, name: t('None') }, ...LOOKS.map(({ id, name }) => ({ value: id, name: t(name) })), ...color.lutItems];

  const lookFields = (look: Look | undefined, group: string, save: (look: Look | undefined) => void) => (
    <>
      <Chips<string | null>
        label={t('Creative look')}
        items={lookItems}
        value={look?.id ?? null}
        onChange={(id) => {
          save(id ? startLook(id, look, 1) : undefined);
          if (id) {
            color.remindCamera(clip ? [clip] : color.filmed);
          }
        }}
      />
      {look && (
        <Slider key={group} label={t('Strength')} value={look.strength} min={0} max={1} step={0.01} usual={1} format={toPercent} onChange={(strength) => save({ ...look, strength })} onDone={onDone} />
      )}
    </>
  );

  if (!clip) {
    return (
      <>
        {shows('video-color') && (
          <Section part="video-color" title={t('Whole video')}>
            <p className="text-sm">{t('Camera')}</p>
            {color.cameraKinds && <Chips<string> label={t('Which camera')} items={color.cameraKinds.items} value={color.cameraKinds.value} onChange={color.cameraKinds.choose} />}
            <Chips<string> label={t('Camera')} items={color.getCameraItems(color.camera)} value={color.camera?.id ?? ''} onChange={color.chooseCamera} />
            {color.camera && color.hasOneCamera && (
              <Slider label={t('Strength')} value={color.camera.strength} min={0} max={1} step={0.01} usual={1} format={toPercent} onChange={(strength) => color.saveCamera({ id: color.camera.id, strength }, 'camera-strength')} onDone={onDone} />
            )}
            <button type="button" onClick={() => color.pickLut(color.chooseCamera)} className="flex h-9 items-center gap-1.5 text-sm font-semibold text-sky-700 dark:text-sky-300">
              <FileUp className="h-4 w-4" aria-hidden />
              {t('Add a LUT')}
            </button>
            <p className="text-sm">{t('Creative look')}</p>
            {lookFields(timeline.look, 'video-look', (look) => onChange((current) => ({ ...current, look }), 'video-look'))}
            {color.openEvenOut && (
              <Button variant="secondary-cta" className="h-10 w-full" disabled={color.isWorking} onClick={color.openEvenOut}>
                {t('Even out clips')}
              </Button>
            )}
          </Section>
        )}
        {shows('video-fades') && (
          <Section part="video-fades" title={t('Fades')}>
            <Slider label={t('Comes in from black')} value={toSeconds(timeline.fadeIn ?? 0)} min={0} max={4} step={0.1} usual={0} format={toTime} onChange={(seconds) => onChange((current) => ({ ...current, fadeIn: toTicks(seconds) || undefined }), 'video-in')} onDone={onDone} />
            <Slider label={t('Goes to black')} value={toSeconds(timeline.fadeOut ?? 0)} min={0} max={6} step={0.1} usual={0} format={toTime} onChange={(seconds) => onChange((current) => ({ ...current, fadeOut: toTicks(seconds) || undefined }), 'video-out')} onDone={onDone} />
          </Section>
        )}
        {shows('captions') && captions.isShown && (
          <Section part="captions" title={t('Captions')}>
            {timeline.captions ? (
              <>
                <Chips<string> label={t('Captions')} items={CAPTION_STYLES.map(({ id, name }) => ({ value: id, name: t(name) }))} value={timeline.captions.style} onChange={(style) => captions.update({ style }, 'caption-style')} />
                <Slider label={t('Up and down')} value={getCaptionPlace(timeline)} min={0.08} max={0.94} step={0.005} usual={0.86} format={toPercent} onChange={(y) => captions.update({ y }, 'caption-place')} onDone={onDone} />
                <Slider label={t('Size')} value={timeline.captions.size ?? 1} min={0.5} max={2} step={0.01} usual={1} format={toPercent} onChange={(size) => captions.update({ size: size === 1 ? undefined : size }, 'caption-size')} onDone={onDone} />
                <label className="flex items-center justify-between gap-3 text-sm">
                  {t('Color')}
                  <input type="color" value={timeline.captions.color ?? getCaptionStyle(timeline.captions.style).color} onChange={(event) => captions.update({ color: event.target.value }, 'caption-color')} onBlur={onDone} className="h-9 w-14 cursor-pointer rounded border border-slate-300 bg-transparent dark:border-slate-700" />
                </label>
                {captions.hasLines && (
                  <Button variant="secondary-cta" className="h-10 w-full" onClick={captions.edit}>
                    {t('Edit words')}
                  </Button>
                )}
              </>
            ) : (
              <Button variant="secondary-cta" className="h-10 w-full" onClick={captions.open} disabled={timeline.clips.length === 0}>
                {t('Make captions')}
              </Button>
            )}
          </Section>
        )}
        {shows('preview') && (
          <Section part="preview" title={t('Preview plays')}>
            <Chips<Preview> label={t('Preview plays')} items={PREVIEWS.map((value) => ({ value, name: t(PREVIEW_NAMES[value]) }))} value={preview} onChange={setPreview} />
            <p className="text-xs text-slate-600 dark:text-slate-400">{t('Lighter copies play more smoothly. Exports always use the originals.')}</p>
          </Section>
        )}
        <p className="px-4 py-4 text-sm text-slate-600 dark:text-slate-400 [[data-tool-values]_&]:hidden">{t('Select a clip, a title or a song to change only that.')}</p>
      </>
    );
  }

  const { id, place, zoom, text } = clip;
  const update = (change: Partial<Clip>, group: string) => onChange((current) => changeClip(current, id, (now) => changeAt(now, getTime(), change)), `${group}-${id}`);
  const changeNow = (getChange: (now: Clip) => Partial<Clip>) => onChange((current) => changeClip(current, id, getChange));
  const slide = (label: string, value: number, range: [number, number, number], usual: number, format: (value: number) => string, save: (value: number) => void) => (
    <Slider label={t(label)} value={value} min={range[0]} max={range[1]} step={range[2]} usual={usual} format={format} onChange={save} onDone={onDone} />
  );
  const view = clip.view ?? USUAL_VIEW;
  const setView = (change: Partial<View>) => update({ view: cleanView({ ...view, ...change }) }, 'view');
  const setPlace = (change: Partial<Place>) => place && update({ place: { ...place, ...change } }, 'place');
  const hasPicture = !clip.isSound && (media?.kind === 'video' || media?.kind === 'picture');
  const isMoving = !clip.isSound && media?.kind === 'video';
  const speed = getSpeed(clip);
  const isFirst = getVideoClips(timeline)[0]?.id === id;

  return (
    <>
      {shows('title') && text && (
        <Section part="title" title={t(text.sticker ? 'Stickers' : 'Title')}>
          <p className="truncate text-sm">{text.title || text.subtitle}</p>
          <Button variant="secondary-cta" className="h-10 w-full" onClick={onEditTitle}>
            {t(text.sticker ? 'Change the sticker' : 'Edit the title')}
          </Button>
          {text.sticker && <LoopChips clip={clip} onChange={(loop) => onLoop(clip, loop)} />}
        </Section>
      )}
      {shows('place') && place && (
        <Section part="place" title={t('Place')}>
          {slide('Left and right', place.x, [0, 1, 0.005], 0.5, toPercent, (x) => setPlace({ x }))}
          {slide('Up and down', place.y, [0, 1, 0.005], 0.5, toPercent, (y) => setPlace({ y }))}
          {slide('Size', place.size, [0.05, 2, 0.01], 1, toPercent, (size) => setPlace({ size }))}
          {slide('Turn', place.turn, [-180, 180, 1], 0, (value) => `${value}°`, (turn) => setPlace({ turn }))}
          {slide('Opacity', place.opacity, [0, 1, 0.01], 1, toPercent, (opacity) => setPlace({ opacity }))}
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
      {shows('moment') && isMoving && media && (clip.isFrozen || toSeconds(media.duration - getSpan(clip)) > 0.1) && (
        <Section part="moment" title={t('Other moment')}>
          <MomentPicker clip={clip} media={media} onChange={(offset) => onMoment(clip, offset)} onDone={onMomentDone} />
          <p className="text-xs text-slate-600 dark:text-slate-400">{t('Drag the frame to show another part of this file. The clip keeps its length and its place.')}</p>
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
          {slide('Size', view.size, [getSmallestView(clip.fit), LARGEST_VIEW, 0.01], 1, toPercent, (size) => setView({ size }))}
          {slide('Left and right', view.x, [-1, 1, 0.01], 0, toPercent, (x) => setView({ x }))}
          {slide('Up and down', view.y, [-1, 1, 0.01], 0, toPercent, (y) => setView({ y }))}
          {slide('Straighten', view.turn, [-MOST_TURN, MOST_TURN, 0.5], 0, (value) => `${value}°`, (turn) => setView({ turn }))}
          <p className="text-xs text-slate-600 dark:text-slate-400">{t('You can also drag the picture itself, and pinch or scroll to make it larger.')}</p>
        </Section>
      )}
      {hasPicture && media && (
        <ColorPanel
          timeline={timeline}
          clip={clip}
          media={media}
          tools={color}
          onChange={update}
          onChangeAll={(change) => onChange((current) => getVideoClips(current).reduce((result, item) => updateClip(result, item.id, change), current))}
          onDone={onDone}
          getCanvas={getCanvas}
          shows={shows}
        />
      )}
      {shows('look') && hasPicture && <Section part="look" title={t('Creative look')}>{lookFields(clip.look, `look-${id}`, (look) => update({ look }, 'look'))}</Section>}
      {shows('freeze') && clip.isFrozen && (
        <Section part="freeze" title={t('Freeze')}>
          {slide('How long it stays', toSeconds(clip.duration), [0.1, 20, 0.1], 2, toTime, (seconds) => onChange((current) => trimEnd(current, id, clip.start + toTicks(seconds), NO_END), `length-${id}`))}
        </Section>
      )}
      {shows('speed') && isMoving && !clip.isFrozen && (
        <Section part="speed" title={t('Speed')}>
          <Chips<number> label={t('Speed')} items={speeds} value={speed} onChange={(value) => onChange((current) => setSpeed(current, id, value))} />
          {slide('Exact speed', speed, [0.1, 8, 0.05], 1, (value) => `${value.toFixed(2)}x`, (value) => onChange((current) => setSpeed(current, id, value), `speed-${id}`))}
          <Chips<string>
            label={t('Direction')}
            items={[
              { value: 'forward', name: t('Forwards') },
              { value: 'back', name: t('Backwards') },
            ]}
            value={clip.isReversed ? 'back' : 'forward'}
            onChange={(value) => onChange((current) => setReversed(current, id, value === 'back'))}
          />
          {changesSound(clip) && media?.hasSound && (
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
      {shows('zoom') && hasPicture && (
        <Section part="zoom" title={t('Zoom')}>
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
          {zoom && slide('Takes', toSeconds(zoom.over ?? clip.duration), [0.1, Math.max(0.2, toSeconds(clip.duration)), 0.05], toSeconds(clip.duration), toTime, (over) => update({ zoom: { ...zoom, over: over >= toSeconds(clip.duration) - 0.03 ? undefined : toTicks(over) } }, 'zoom'))}
        </Section>
      )}
      {shows('sound') && !text && media?.hasSound && !clip.isFrozen && (!changesSound(clip) || clip.hasSpeedSound) && (
        <Section part="sound" title={t('Sound')}>
          {slide('Volume', clip.volume ?? 1, [0, 2, 0.01], 1, toPercent, (volume) => update({ volume: volume === 1 ? undefined : volume }, 'volume'))}
          {isSongFile(media) && (
            <Button variant="secondary-cta" className="h-10 w-full" onClick={onPickPart}>
              {t('Choose the part')}
            </Button>
          )}
          {media.kind === 'video' && (
            <Chips<string> label={t('Hear this clip')} items={[{ value: 'no', name: t('Like the others') }, { value: 'yes', name: t('Hear this clip') }]} value={clip.isHeard ? 'yes' : 'no'} onChange={(value) => update({ isHeard: value === 'yes' || undefined }, 'heard')} />
          )}
          {clip.isHeard && slide('How loud the song stays', timeline.songUnder ?? UNDER_VOICE, [0, 1, 0.01], UNDER_VOICE, toPercent, (songUnder) => onChange((current) => ({ ...current, songUnder }), 'song-under'))}
          {isMoving && clip.volume !== 0 && (
            <Button variant="secondary-cta" className="h-10 w-full" onClick={onSeparate}>
              {t('Separate sound')}
            </Button>
          )}
          <Chips<string> label={t('Clean voice')} items={[{ value: 'no', name: t('As filmed') }, { value: 'yes', name: t('Clean voice') }]} value={clip.hasCleanVoice ? 'yes' : 'no'} onChange={(value) => (value === 'yes') !== Boolean(clip.hasCleanVoice) && improve.toggleVoice(clip)} />
        </Section>
      )}
      {shows('transition') && isMain && hasPicture && !isFirst && (
        <Section part="transition" title={t('Transition from the clip before')}>
          <TransitionChips clip={clip} onChange={(changes) => update(changes, 'transition')} />
          {clip.dissolve !== undefined && (
            <>
              {slide('Takes', toSeconds(clip.dissolve), [0.1, 2, 0.05], getTransitionSeconds(clip.transition ?? 'blend'), toTime, (seconds) => update({ dissolve: toTicks(seconds) }, 'dissolve'))}
              <Button variant="secondary-cta" className="h-10 w-full" onClick={() => onChange((current) => setEveryTransition(current, clip))}>
                {t('Use it on every cut')}
              </Button>
            </>
          )}
        </Section>
      )}
      {shows('effect') && isMain && hasPicture && (
        <Section part="effect" title={t('Effect')}>
          <EffectChips clip={clip} onChange={(changes) => update(changes, 'effect')} />
          {clip.effect && slide('Strength', clip.effect.strength, [0.05, 1, 0.01], USUAL_STRENGTH, toPercent, (strength) => clip.effect && update({ effect: { ...clip.effect, strength } }, 'effect-strength'))}
        </Section>
      )}
      {shows('fades') && (
        <Section part="fades" title={t('Fades')}>
          {!text && slide('Comes in', toSeconds(clip.fadeIn ?? 0), [0, 4, 0.05], 0, toTime, (seconds) => update({ fadeIn: toTicks(seconds) || undefined }, 'in'))}
          {!text && slide('Goes away', toSeconds(clip.fadeOut ?? 0), [0, 6, 0.05], 0, toTime, (seconds) => update({ fadeOut: toTicks(seconds) || undefined }, 'out'))}
          {text && <p className="text-sm text-slate-600 dark:text-slate-400">{t('Titles come in and go away by themselves.')}</p>}
        </Section>
      )}
    </>
  );
};

export default Inspector;
