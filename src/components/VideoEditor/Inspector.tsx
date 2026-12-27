import { useStore } from '@nanostores/react';
import { usePageText } from '@/i18n/usePageText';
import { Button } from '@/components/ui/button';
import { CAPTION_STYLES, getCaptionPlace, getCaptionStyle } from '@/lib/videoEditor/captions';
import { $preview, PREVIEWS, setPreview, type Preview } from '@/lib/videoEditor/lightPreview';
import { LOOKS } from '@/lib/videoEditor/looks';
import { getSpeed, getVideoClips, setSpeed, SPEEDS, updateClip } from '@/lib/videoEditor/timeline';
import { toSeconds, toTicks, type Clip, type Look, type Media, type Place, type Timeline } from '@/lib/videoEditor/types';
import ColorPanel from './ColorPanel';
import { Chips, Section, Slider, toPercent } from './controls';
import type { CaptionTools } from './useCaptionTools';
import type { ColorTools } from './useColorTools';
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
  /** Where the video shows, to draw a graph of its light. */
  getCanvas: () => HTMLCanvasElement | null;
}

const PREVIEW_NAMES: Record<Preview, string> = { auto: 'Automatic', light: 'Lighter copies', full: 'Originals' };

const toTime = (value: number): string => `${value.toFixed(1)}s`;

/** Every value there is, for the mode that shows everything. */
const Inspector = ({ timeline, clip, media, isMain, onChange, onDone, onEditTitle, color, captions, improve, getCanvas }: InspectorProps) => {
  const { t } = usePageText();
  const preview = useStore($preview);
  const lookItems = [{ value: null, name: t('None') }, ...LOOKS.map(({ id, name }) => ({ value: id, name: t(name) })), ...color.lutItems];

  const lookFields = (look: Look | undefined, group: string, save: (look: Look | undefined) => void) => (
    <>
      <Chips<string | null> label={t('Look')} items={lookItems} value={look?.id ?? null} onChange={(id) => save(id ? { id, strength: look?.strength ?? 1 } : undefined)} />
      {look && (
        <Slider key={group} label={t('Strength')} value={look.strength} min={0} max={1} step={0.01} usual={1} format={toPercent} onChange={(strength) => save({ ...look, strength })} onDone={onDone} />
      )}
    </>
  );

  if (!clip) {
    return (
      <>
        <Section title={t('Whole video')}>{lookFields(timeline.look, 'video-look', (look) => onChange((current) => ({ ...current, look }), 'video-look'))}</Section>
        <Section title={t('Fades')}>
          <Slider label={t('Comes in from black')} value={toSeconds(timeline.fadeIn ?? 0)} min={0} max={4} step={0.1} usual={0} format={toTime} onChange={(seconds) => onChange((current) => ({ ...current, fadeIn: toTicks(seconds) || undefined }), 'video-in')} onDone={onDone} />
          <Slider label={t('Goes to black')} value={toSeconds(timeline.fadeOut ?? 0)} min={0} max={6} step={0.1} usual={0} format={toTime} onChange={(seconds) => onChange((current) => ({ ...current, fadeOut: toTicks(seconds) || undefined }), 'video-out')} onDone={onDone} />
        </Section>
        {captions.isShown && (
          <Section title={t('Captions')}>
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
        <Section title={t('Preview plays')}>
          <Chips<Preview> label={t('Preview plays')} items={PREVIEWS.map((value) => ({ value, name: t(PREVIEW_NAMES[value]) }))} value={preview} onChange={setPreview} />
          <p className="text-xs text-slate-600 dark:text-slate-400">{t('Lighter copies play more smoothly. Exports always use the originals.')}</p>
        </Section>
        <p className="px-4 py-4 text-sm text-slate-600 dark:text-slate-400">{t('Select a clip, a title or a song to change only that.')}</p>
      </>
    );
  }

  const { id, place, zoom, text } = clip;
  const update = (change: Partial<Clip>, group: string) => onChange((current) => updateClip(current, id, change), `${group}-${id}`);
  const slide = (label: string, value: number, range: [number, number, number], usual: number, format: (value: number) => string, save: (value: number) => void) => (
    <Slider label={t(label)} value={value} min={range[0]} max={range[1]} step={range[2]} usual={usual} format={format} onChange={save} onDone={onDone} />
  );
  const setPlace = (change: Partial<Place>) => place && update({ place: { ...place, ...change } }, 'place');
  const hasPicture = media?.kind === 'video' || media?.kind === 'picture';
  const isMoving = media?.kind === 'video';
  const speed = getSpeed(clip);

  return (
    <>
      {text && (
        <Section title={t('Title')}>
          <p className="truncate text-sm">{text.title || text.subtitle}</p>
          <Button variant="secondary-cta" className="h-10 w-full" onClick={onEditTitle}>
            {t('Edit the title')}
          </Button>
        </Section>
      )}
      {place && (
        <Section title={t('Place')}>
          {slide('Left and right', place.x, [0, 1, 0.005], 0.5, toPercent, (x) => setPlace({ x }))}
          {slide('Up and down', place.y, [0, 1, 0.005], 0.5, toPercent, (y) => setPlace({ y }))}
          {slide('Size', place.size, [0.05, 2, 0.01], 1, toPercent, (size) => setPlace({ size }))}
          {slide('Turn', place.turn, [-180, 180, 1], 0, (value) => `${value}°`, (turn) => setPlace({ turn }))}
          {slide('Opacity', place.opacity, [0, 1, 0.01], 1, toPercent, (opacity) => setPlace({ opacity }))}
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
        />
      )}
      {hasPicture && <Section title={t('Look')}>{lookFields(clip.look, `look-${id}`, (look) => update({ look }, 'look'))}</Section>}
      {isMoving && (
        <Section title={t('Speed')}>
          <Chips<number> label={t('Speed')} items={SPEEDS.map((value) => ({ value, name: `${value}x` }))} value={speed} onChange={(value) => onChange((current) => setSpeed(current, id, value))} />
          {slide('Exact speed', speed, [0.1, 8, 0.05], 1, (value) => `${value.toFixed(2)}x`, (value) => onChange((current) => setSpeed(current, id, value), `speed-${id}`))}
          {speed !== 1 && <p className="text-xs text-slate-600 dark:text-slate-400">{t('Clips at another speed play without their sound.')}</p>}
        </Section>
      )}
      {isMoving && (
        <Section title={t('Shaky video')}>
          {media?.motion ? (
            slide('Steady', clip.steady ?? 0, [0, 1, 0.01], 0, toPercent, (steady) => update({ steady: steady || undefined }, 'steady'))
          ) : (
            <Button variant="secondary-cta" className="h-10 w-full" onClick={() => improve.makeSteady([clip], 0.6)}>
              {t('Make it steady')}
            </Button>
          )}
        </Section>
      )}
      {hasPicture && (
        <Section title={t('Zoom')}>
          {slide('At the start', zoom?.from ?? 1, [1, 2, 0.01], 1, toPercent, (from) => update({ zoom: { to: 1, ...zoom, from } }, 'zoom'))}
          {slide('At the end', zoom?.to ?? 1, [1, 2, 0.01], 1, toPercent, (to) => update({ zoom: { from: 1, ...zoom, to } }, 'zoom'))}
          {zoom && slide('Takes', toSeconds(zoom.over ?? clip.duration), [0.1, Math.max(0.2, toSeconds(clip.duration)), 0.05], toSeconds(clip.duration), toTime, (over) => update({ zoom: { ...zoom, over: over >= toSeconds(clip.duration) - 0.03 ? undefined : toTicks(over) } }, 'zoom'))}
          {isMain && (
            <Chips<Clip['fit']> label={t('Shape')} items={[{ value: 'fill', name: t('Fill the frame') }, { value: 'fit', name: t('Show all of it') }]} value={clip.fit} onChange={(fit) => update({ fit }, 'fit')} />
          )}
        </Section>
      )}
      {!text && media?.hasSound && speed === 1 && (
        <Section title={t('Sound')}>
          {slide('Volume', clip.volume ?? 1, [0, 2, 0.01], 1, toPercent, (volume) => update({ volume: volume === 1 ? undefined : volume }, 'volume'))}
          {media.kind === 'video' && (
            <Chips<string> label={t('Hear this clip')} items={[{ value: 'no', name: t('Like the others') }, { value: 'yes', name: t('Hear this clip') }]} value={clip.isHeard ? 'yes' : 'no'} onChange={(value) => update({ isHeard: value === 'yes' || undefined }, 'heard')} />
          )}
          <Chips<string> label={t('Clean voice')} items={[{ value: 'no', name: t('As filmed') }, { value: 'yes', name: t('Clean voice') }]} value={clip.hasCleanVoice ? 'yes' : 'no'} onChange={(value) => (value === 'yes') !== Boolean(clip.hasCleanVoice) && improve.toggleVoice(clip)} />
        </Section>
      )}
      <Section title={t('Fades')}>
        {isMain && hasPicture && slide('Blend with the clip before', toSeconds(clip.dissolve ?? 0), [0, 2, 0.05], 0, toTime, (seconds) => update({ dissolve: toTicks(seconds) || undefined }, 'dissolve'))}
        {!text && slide('Comes in', toSeconds(clip.fadeIn ?? 0), [0, 4, 0.05], 0, toTime, (seconds) => update({ fadeIn: toTicks(seconds) || undefined }, 'in'))}
        {!text && slide('Goes away', toSeconds(clip.fadeOut ?? 0), [0, 6, 0.05], 0, toTime, (seconds) => update({ fadeOut: toTicks(seconds) || undefined }, 'out'))}
        {text && <p className="text-sm text-slate-600 dark:text-slate-400">{t('Titles come in and go away by themselves.')}</p>}
      </Section>
    </>
  );
};

export default Inspector;
