import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { countBy, sumBy } from 'lodash-es';
import { ArrowLeft, Ear, Music, Pencil, Play, RectangleHorizontal, RectangleVertical, Share2, Sparkles, VolumeX, X, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { arrive } from '@/lib/motion';
import { noteStep } from '@/lib/report/lastSteps';
import { getTitlePlace } from '@/lib/videoEditor/layerBox';
import type { Player } from '@/lib/videoEditor/player';
import { addStyleTitle, applyStyle, getStyleSources, readMyStyles, VIDEO_STYLES, type StyledVideo, type VideoStyle } from '@/lib/videoEditor/styles';
import { getLength, getVideoClips, removeClips, setShape, updateClip, type VideoPart } from '@/lib/videoEditor/timeline';
import { getTitleDesign, loadTitleFonts, TITLE_DESIGNS } from '@/lib/videoEditor/titles';
import { isSongFile, toTicks, type Media, type Place, type Shape, type Timeline } from '@/lib/videoEditor/types';
import { cn } from '@/lib/utils';
import { formatTime } from './formatTime';
import { ColorDots, DesignButton } from './TitleDialog';
import { PictureCards } from './useColorTools';
import type { ChangeTimeline } from './useTimelineHistory';

type MediaById = Record<string, Media | undefined>;

const LENGTHS = [15, 30, 60];
/** In ticks, or all of every clip. */
export type WantedLength = number | 'all';

const hasPhotos = (sources: VideoPart[], byId: MediaById): boolean => sources.some(({ mediaId, isFrozen }) => isFrozen || byId[mediaId]?.kind === 'picture');

/** Whether there's enough to fill that much time. Photos can stay as long as they need to. */
const canFill = (seconds: number, sources: VideoPart[], byId: MediaById): boolean => hasPhotos(sources, byId) || sumBy(sources, 'duration') >= toTicks(seconds);

/** Half a minute is what most people watch to the end. Less than that stays as it is. */
export const getUsualLength = (sources: VideoPart[], byId: MediaById): WantedLength => (sumBy(sources, 'duration') > toTicks(30) ? toTicks(30) : 'all');

const CHOICE_CLASS =
  'rounded-lg border text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500 disabled:pointer-events-none disabled:opacity-35 border-slate-300 hover:border-slate-500 dark:border-slate-700 dark:hover:border-slate-500 aria-pressed:border-slate-900 aria-pressed:bg-slate-900 aria-pressed:text-white dark:aria-pressed:border-slate-100 dark:aria-pressed:bg-slate-100 dark:aria-pressed:text-slate-950';

interface LengthChoicesProps {
  value: WantedLength;
  sources: VideoPart[];
  byId: MediaById;
  onChange: (length: WantedLength) => void;
}

/** How long the finished video should be. */
export const LengthChoices = ({ value, sources, byId, onChange }: LengthChoicesProps) => {
  const { t } = usePageText();
  return (
    <div role="group" aria-label={t('How long should it be?')} className="grid grid-cols-2 gap-2.5">
      {LENGTHS.map((seconds) => (
        <button key={seconds} type="button" aria-pressed={value === toTicks(seconds)} disabled={!canFill(seconds, sources, byId)} onClick={() => onChange(toTicks(seconds))} className={cn(CHOICE_CLASS, 'h-14 text-center font-semibold')}>
          {seconds === 60 ? t('1 min') : t('{count} s', { count: seconds })}
        </button>
      ))}
      <button type="button" aria-pressed={value === 'all'} onClick={() => onChange('all')} className={cn(CHOICE_CLASS, 'flex h-14 items-center justify-center gap-2 font-semibold')}>
        {t('Everything')}
        <span className="text-sm font-normal tabular-nums opacity-75">{formatTime(sumBy(sources, 'duration'))}</span>
      </button>
    </div>
  );
};

/** Nobody's clips get muted without asking. */
export const SoundChoices = ({ keepsSound, onChange }: { keepsSound: boolean; onChange: (keepsSound: boolean) => void }) => {
  const { t } = usePageText();
  const choice = (value: boolean, Icon: LucideIcon, name: string, hint: string) => (
    <button type="button" aria-pressed={keepsSound === value} onClick={() => onChange(value)} className={cn(CHOICE_CLASS, 'px-3 py-2.5')}>
      <Icon className="h-5 w-5" strokeWidth={1.75} aria-hidden />
      <span className="mt-1.5 block font-semibold leading-tight">{t(name)}</span>
      <span className="block text-xs leading-snug opacity-75">{t(hint)}</span>
    </button>
  );
  return (
    <div role="group" aria-label={t('Your clips have sound too')} className="grid grid-cols-2 gap-2.5">
      {choice(true, Ear, 'Hear both', 'The song gets quieter')}
      {choice(false, VolumeX, 'Only the song', 'Clips have no sound')}
    </div>
  );
};

interface StyleCardsProps {
  styles: VideoStyle[];
  value: string | null;
  timeline: Timeline;
  sources: VideoPart[];
  byId: MediaById;
  onChoose: (style: VideoStyle) => void;
}

/** Every style with a picture of someone's own clips. */
export const StyleCards = ({ styles, value, timeline, sources, byId, onChoose }: StyleCardsProps) => {
  const { t } = usePageText();
  const isMine = ({ id }: VideoStyle) => !VIDEO_STYLES.some((style) => style.id === id);
  return (
    <PictureCards
      label={t('Style')}
      isLarge
      timeline={timeline}
      byId={byId}
      value={value}
      onChoose={(id) => {
        const style = styles.find((item) => item.id === id);
        if (style) {
          onChoose(style);
        }
      }}
      cards={styles.map((style, index) => ({
        id: style.id,
        name: isMine(style) ? style.name : t(style.name),
        hint: isMine(style) ? t('My style') : t(style.hint),
        part: sources[Math.floor(((index + 0.5) / styles.length) * sources.length)],
        look: style.look ? { id: style.look, strength: style.strength } : undefined,
      }))}
    />
  );
};

/** How many of the clips are in the video, in words. */
export const describeFit = (t: ReturnType<typeof usePageText>['t'], unused: number, count: number): string =>
  unused === 0 ? t('All of your clips fit.') : t('{used} of your {count} clips fit. The others stay in Media.', { used: count - unused, count });

const STEPS = ['Style', 'Song', 'Title', 'Length'] as const;
type GuideStep = (typeof STEPS)[number] | 'done';

interface GuideTitle {
  words: string;
  /** Without one, the style decides. */
  design: string | null;
  color: string | null;
  place: Place | null;
}

/** What someone writes right now, on the video itself. */
export interface WrittenTitle {
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
}

interface GuideOptions {
  isOpen: boolean;
  timeline: Timeline;
  byId: MediaById;
  player: Player | null;
  isPlaying: boolean;
  /** Clips are still being added. */
  isAdding: boolean;
  change: ChangeTimeline;
  onAddSong: () => void;
  /** The video is made. The words of its title are its name too. */
  onMade: (title: string) => void;
  onLeave: () => void;
  onClose: () => void;
  onExport: () => void;
}

/** Four questions that turn clips into a finished video. */
export const useGuide = ({ isOpen, timeline, byId, player, isPlaying, isAdding, change, onAddSong, onMade, onLeave, onClose, onExport }: GuideOptions) => {
  const { t } = usePageText();
  const [step, setStep] = useState<GuideStep>('Style');
  const [styleId, setStyleId] = useState('family');
  const [keepsSound, setKeepsSound] = useState(true);
  const [wantedLength, setWantedLength] = useState<WantedLength | null>(null);
  const [title, setTitle] = useState<GuideTitle>({ words: '', design: null, color: null, place: null });
  /** The shape someone chose instead of the one their clips have. */
  const [chosenShape, setChosenShape] = useState<Shape | null>(null);
  const [fontsFor, setFontsFor] = useState<string | null>(null);
  const [styles] = useState(() => [...VIDEO_STYLES, ...readMyStyles()]);
  const panelRef = useRef<HTMLDivElement>(null);
  const isDone = step === 'done';

  const style = styles.find(({ id }) => id === styleId) ?? VIDEO_STYLES[0];
  // Small pictures and copies arrive all the time, and none of them changes the video
  const filesKey = timeline.clips.map(({ mediaId }) => `${mediaId}:${byId[mediaId]?.duration}:${byId[mediaId]?.beats ? 1 : 0}`).join();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const files = useMemo(() => byId, [filesKey]);
  const sources = useMemo(() => (isOpen ? getStyleSources(timeline, files) : []), [files, isOpen, timeline]);
  const length = wantedLength ?? getUsualLength(sources, files);
  const songClip = timeline.clips.find(({ mediaId }) => isSongFile(byId[mediaId]));
  const song = songClip && byId[songClip.mediaId];
  const isListening = song !== undefined && !song.beats;
  const hasClipSound = sources.some(({ mediaId }) => byId[mediaId]?.hasSound);

  const counts = countBy(
    sources.filter(({ mediaId }) => (byId[mediaId]?.width ?? 0) > 0),
    ({ mediaId }) => ((byId[mediaId]?.height ?? 0) > (byId[mediaId]?.width ?? 0) ? 'portrait' : 'landscape'),
  );
  const clipShape: Shape = (counts.landscape ?? 0) > (counts.portrait ?? 0) ? 'landscape' : 'portrait';
  const shape = chosenShape ?? clipShape;
  useEffect(() => {
    if (isOpen && !isDone && sources.length > 0 && timeline.shape !== shape) {
      change((current) => setShape(current, shape), 'guide-shape');
    }
  }, [change, isDone, isOpen, shape, sources.length, timeline.shape]);

  const styled = useMemo<StyledVideo | null>(
    () => (isOpen && !isDone && sources.length > 0 ? applyStyle(timeline, sources, files, style, { title: '', subtitle: '', pace: 1, length, keepsSound: hasClipSound ? keepsSound : false }) : null),
    [files, hasClipSound, isDone, isOpen, keepsSound, length, sources, style, timeline],
  );

  const design = title.design ?? style.title;
  const color = title.color ?? getTitleDesign(design).color;
  useEffect(() => {
    if (isOpen) {
      let isCurrent = true;
      void loadTitleFonts(design).then(() => isCurrent && setFontsFor(design));
      return () => {
        isCurrent = false;
      };
    }
  }, [design, isOpen]);

  const isWriting = isOpen && step === 'Title';
  const words = title.words.trim();
  const placeholder = t('Your title');
  const titled = useMemo(() => {
    if (!styled || (!words && !isWriting)) {
      return null;
    }
    const text = { title: words || placeholder, subtitle: '', design, color };
    const next = addStyleTitle(styled.timeline, files, style, text, getTitlePlace(text, styled.timeline.shape));
    return { timeline: next, id: next.clips.find((clip) => clip.isFromStyle && clip.text)?.id ?? '' };
    // The fonts change how wide it is
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [color, design, files, fontsFor, isWriting, placeholder, style, styled, words]);

  const { place } = title;
  const withTitle = useMemo(() => {
    if (!titled) {
      return styled?.timeline ?? null;
    }
    return place ? updateClip(titled.timeline, titled.id, { place }) : titled.timeline;
  }, [place, styled, titled]);
  const titleClip = isWriting ? withTitle?.clips.find(({ id }) => id === titled?.id) : undefined;
  // An example of a title isn't in the video
  const shown = useMemo(() => (withTitle && titled && !words ? removeClips(withTitle, [titled.id]) : withTitle), [titled, withTitle, words]);

  // Nobody can place a title that doesn't show
  const titleStart = titleClip?.start;
  const titleDuration = titleClip?.duration ?? 0;
  useEffect(() => {
    if (isWriting && titleStart !== undefined) {
      player?.pause();
      player?.seek(titleStart + Math.min(titleDuration / 2, toTicks(1)));
    }
  }, [isWriting, player, titleDuration, titleStart]);

  const lastStepRef = useRef(step);
  useLayoutEffect(() => {
    if (lastStepRef.current !== step) {
      const isForward = step === 'done' || STEPS.indexOf(step) > STEPS.indexOf(lastStepRef.current as (typeof STEPS)[number]);
      lastStepRef.current = step;
      panelRef.current?.scrollTo({ top: 0 });
      arrive(panelRef.current?.firstElementChild, { opacity: 0, transform: `translateX(${isForward ? 28 : -28}px)` });
    }
  }, [step]);

  /** Shows a choice right away. The player gets it before React does, or it would stop again. */
  const playFrom = (time: number) => {
    window.setTimeout(() => {
      player?.seek(time);
      void player?.play();
    }, 60);
  };

  const position = isDone ? STEPS.length : STEPS.indexOf(step);
  const goTo = (next: GuideStep) => {
    player?.pause();
    player?.seek(0);
    setStep(next);
  };
  const goOn = () => goTo(STEPS[position + 1] ?? 'done');
  /** Says whether there was a question to go back to. */
  const goBack = (): boolean => {
    if (!isOpen || isDone || position === 0) {
      return false;
    }
    goTo(STEPS[position - 1]);
    return true;
  };

  const removeSong = () => {
    const ids = timeline.clips.filter(({ mediaId }) => isSongFile(byId[mediaId])).map(({ id }) => id);
    if (ids.length > 0) {
      change((current) => removeClips(current, ids));
    }
    goOn();
  };

  const make = () => {
    if (!shown) {
      return;
    }
    noteStep('used a style');
    change(() => shown);
    player?.pause();
    player?.seek(0);
    setStep('done');
    onMade(words.split('\n').join(' '));
  };

  const nextButton = (label: string, onClick: () => void, options: { icon?: ReactNode; isDisabled?: boolean } = {}) => (
    <Button variant="primary-cta" className="h-[3.25rem] flex-1 text-base" onClick={onClick} disabled={options.isDisabled}>
      {options.icon}
      {label}
    </Button>
  );
  const otherButton = (label: string, onClick: () => void) => (
    <Button variant="secondary-cta" className="h-[3.25rem] flex-1 text-base" onClick={onClick}>
      {label}
    </Button>
  );
  const headingClass = 'text-lg font-bold leading-tight [font-stretch:112%]';

  const shapeButton = (item: Shape) => {
    const Icon = item === 'portrait' ? RectangleVertical : RectangleHorizontal;
    const isChosen = shape === item;
    const name = t(item === 'portrait' ? 'Portrait' : 'Landscape');
    return (
      <button
        key={item}
        type="button"
        aria-pressed={isChosen}
        aria-label={name}
        title={name}
        onClick={() => setChosenShape(item)}
        className={cn(CHOICE_CLASS, 'flex h-9 items-center gap-2 rounded-md px-3 text-sm font-semibold')}
      >
        <Icon className="h-4 w-4" aria-hidden />
        {isChosen && (item === clipShape ? t(item === 'portrait' ? 'Portrait, like your clips' : 'Landscape, like your clips') : name)}
      </button>
    );
  };

  const pages: Record<(typeof STEPS)[number], () => { content: ReactNode; buttons: ReactNode }> = {
    Style: () => ({
      content: (
        <>
          <div role="group" aria-label={t('Shape')} className="flex justify-center gap-2">
            {(['portrait', 'landscape'] as const).map(shapeButton)}
          </div>
          <StyleCards
            styles={styles}
            value={style.id}
            timeline={timeline}
            sources={sources}
            byId={byId}
            onChoose={({ id }) => {
              setStyleId(id);
              playFrom(0);
            }}
          />
        </>
      ),
      buttons: nextButton(t('Next'), goOn, { isDisabled: isAdding || sources.length === 0 }),
    }),
    Song: () => ({
      content: (
        <>
          <h2 className={headingClass}>{t('Add a song?')}</h2>
          <button type="button" onClick={onAddSong} disabled={isAdding} className={cn(CHOICE_CLASS, 'flex w-full items-center gap-3 p-2.5')}>
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-sky-600/15 text-sky-700 dark:bg-sky-600/40 dark:text-sky-200">
              <Music className="h-5 w-5" strokeWidth={1.75} aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold">{song ? song.name.replace(/\.[^.]+$/, '') : t('Choose a song')}</span>
              <span className="block text-sm text-slate-600 dark:text-slate-400">{song ? (isListening ? t('Listening to your song') : t('From your device, {time}', { time: formatTime(song.duration) })) : t('From the music on this device')}</span>
            </span>
            {song && <span className="shrink-0 px-1.5 text-sm font-semibold text-sky-700 dark:text-sky-300">{t('Change')}</span>}
          </button>
          {song && hasClipSound && (
            <>
              <h2 className={cn(headingClass, 'pt-2')}>{t('Your clips have sound too')}</h2>
              <SoundChoices
                keepsSound={keepsSound}
                onChange={(value) => {
                  setKeepsSound(value);
                  playFrom(0);
                }}
              />
            </>
          )}
        </>
      ),
      buttons: (
        <>
          {otherButton(t('No song'), removeSong)}
          {nextButton(t('Next'), goOn, { isDisabled: !song || isAdding })}
        </>
      ),
    }),
    Title: () => ({
      content: (
        <>
          <div role="group" aria-label={t('Design')} className="-mx-4 flex gap-1.5 overflow-x-auto px-4 [scrollbar-width:none] md:flex-wrap">
            {TITLE_DESIGNS.map((item) => (
              <DesignButton key={item.id} id={item.id} name={t(item.name)} color={item.color} isChosen={design === item.id} onChoose={() => setTitle((current) => ({ ...current, design: item.id, color: null, place: null }))} />
            ))}
          </div>
          <div className="flex justify-center">
            <ColorDots color={color} onChange={(next) => setTitle((current) => ({ ...current, color: next }))} />
          </div>
          <p className="text-center text-sm text-slate-600 dark:text-slate-400">{t('Tap the title in the video to write it. Drag it to move it.')}</p>
        </>
      ),
      buttons: (
        <>
          {otherButton(t('No title'), () => {
            setTitle((current) => ({ ...current, words: '' }));
            goOn();
          })}
          {nextButton(t('Next'), goOn, { isDisabled: !words })}
        </>
      ),
    }),
    Length: () => {
      const end = shown ? getLength(shown) : 0;
      const songEnd = songClip ? songClip.start + songClip.duration : 0;
      return {
        content: (
          <>
            <h2 className={headingClass}>{t('How long should it be?')}</h2>
            <LengthChoices value={length} sources={sources} byId={byId} onChange={setWantedLength} />
            <p role="status" className="text-sm text-slate-600 dark:text-slate-400">
              {describeFit(t, styled?.unused ?? 0, sources.length)}
              {song && songEnd < end - toTicks(1) && ` ${t('Your song ends at {time}.', { time: formatTime(songEnd) })}`}
            </p>
          </>
        ),
        buttons: nextButton(isListening ? t('Listening to your song') : t('Make my video'), make, { icon: <Sparkles />, isDisabled: isListening || isAdding || !shown }),
      };
    },
  };

  const clipCount = getVideoClips(timeline).length;
  const summary = [formatTime(getLength(timeline)), clipCount === 1 ? t('1 clip') : t('{count} clips', { count: clipCount }), ...(song ? [song.name.replace(/\.[^.]+$/, '')] : [])].join(', ');
  const page = isDone
    ? {
        content: <p className="text-center text-sm tabular-nums text-slate-700 dark:text-slate-300">{summary}</p>,
        buttons: (
          <div className="flex w-full flex-col gap-2.5">
            <Button variant="primary-cta" className="h-14 w-full text-base" onClick={onExport}>
              <Share2 />
              {t('Save or share')}
            </Button>
            <Button variant="secondary-cta" className="h-[3.25rem] w-full text-base" onClick={onLeave}>
              <Pencil />
              {t('Change something')}
            </Button>
          </div>
        ),
      }
    : pages[step]();

  const header = (
    <header className="shrink-0 border-b border-slate-200 px-2 dark:border-slate-800 lg:px-3 [[data-guide-wide]_&]:col-span-2">
      <div className="flex h-14 items-center [[data-sideways]_&]:h-11">
        <Button variant="ghost" size="icon" className="h-10 w-10 shrink-0" onClick={() => !goBack() && onClose()} aria-label={t(isDone ? 'Close' : position === 0 ? 'All videos' : 'Back')}>
          {isDone ? <X className="!size-5" /> : <ArrowLeft className="!size-5" />}
        </Button>
        {isDone ? (
          <h1 className="flex-1 pr-10 text-center text-2xl font-bold [font-stretch:115%] [[data-sideways]_&]:text-lg">{t('Here it is')}</h1>
        ) : (
          <Button variant="ghost" className="ml-auto h-10 px-3" onClick={onLeave} disabled={isAdding}>
            {t('Do it myself')}
          </Button>
        )}
      </div>
      {!isDone && (
        <ol className="mx-auto flex max-w-3xl gap-1.5 px-2 pb-2.5 [[data-sideways]_&]:hidden">
          {STEPS.map((name, index) => (
            <li key={name} aria-current={index === position ? 'step' : undefined} className={cn('flex-1 text-xs', index === position ? 'font-semibold text-slate-950 dark:text-white' : 'text-slate-600 dark:text-slate-400')}>
              <span aria-hidden className={cn('mb-1.5 block h-1 rounded-full transition-colors duration-300', index < position ? 'bg-sky-600' : index === position ? 'bg-slate-950 dark:bg-white' : 'bg-slate-200 dark:bg-slate-800')} />
              {t(name)}
            </li>
          ))}
        </ol>
      )}
    </header>
  );

  const panel = (
    <section aria-label={isDone ? t('Here it is') : t(step)} className="flex min-h-0 shrink-0 flex-col border-slate-200 dark:border-slate-800 max-md:max-h-[52dvh] max-md:border-t [[data-guide-wide]_&]:col-start-2 [[data-guide-wide]_&]:row-start-2 [[data-guide-wide]_&]:max-h-none [[data-guide-wide]_&]:border-l [[data-guide-wide]_&]:border-t-0">
      <div ref={panelRef} className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden [scrollbar-width:thin]">
        <div className="space-y-3 px-4 py-3">{page.content}</div>
      </div>
      <div className="flex shrink-0 gap-2.5 px-4 pb-4 pt-1.5">{page.buttons}</div>
    </section>
  );

  /** In the middle of the video, where everyone looks for it. */
  const cover = isOpen && !isPlaying && !isWriting && getLength(shown ?? timeline) > 0 && (
    <span aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-center">
      <span className="flex h-16 w-16 items-center justify-center rounded-full bg-slate-950/70 text-white [[data-sideways]_&]:h-11 [[data-sideways]_&]:w-11">
        <Play className="ml-0.5 h-7 w-7 fill-current [[data-sideways]_&]:h-5 [[data-sideways]_&]:w-5" />
      </span>
    </span>
  );

  const written: WrittenTitle = { value: title.words, placeholder, onChange: (value) => setTitle((current) => ({ ...current, words: value })) };
  return {
    /** What the preview plays instead of the video. */
    timeline: isOpen && !isDone ? shown : null,
    header,
    panel,
    cover,
    titleClip,
    written,
    moveTitle: (next: Place) => setTitle((current) => ({ ...current, place: next })),
    goBack,
  };
};
