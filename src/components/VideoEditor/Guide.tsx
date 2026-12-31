import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { countBy, isEmpty, minBy, omit, partition, sumBy, uniq, without } from 'lodash-es';
import { ArrowLeft, Ear, LoaderCircle, Music, Pause, Pencil, Play, RectangleHorizontal, RectangleVertical, Share2, Sparkles, Type, Wand2, VolumeX, X, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { arrive } from '@/lib/motion';
import { noteStep } from '@/lib/report/lastSteps';
import { getTitlePlace } from '@/lib/videoEditor/layerBox';
import type { OpenMedia } from '@/lib/videoEditor/media';
import type { Player } from '@/lib/videoEditor/player';
import { addStyleTitle, applyStyle, BLANK_STYLE, getStyleSources, readMyStyles, VIDEO_STYLES, type StyledVideo, type VideoStyle } from '@/lib/videoEditor/styles';
import { getLength, getVideoClips, removeClips, setShape, updateClip, type VideoPart } from '@/lib/videoEditor/timeline';
import { getTitleDesign, loadTitleFonts, TITLE_DESIGNS } from '@/lib/videoEditor/titles';
import { isSongFile, toSeconds, toTicks, type Media, type Place, type Shape, type Timeline } from '@/lib/videoEditor/types';
import { cn } from '@/lib/utils';
import { NumberField, Slider } from './controls';
import { formatTime } from './formatTime';
import GuideClips from './GuideClips';
import SongPartFrame from './SongPartFrame';
import { ColorDots } from './TitleDialog';
import { DesignButton } from './TitleLook';
import { SwitchRow, useGuideCaptions, type GuideCaptions } from './useCaptionTools';
import { PictureCards } from './useColorTools';
import type { ChangeTimeline } from './useTimelineHistory';

type MediaById = Record<string, Media | undefined>;

const USUAL_STYLE = 'family';
const LENGTHS = [15, 30, 60];
const SHORTEST_LENGTH = 3;
/** Photos can stay forever, so it needs an end. */
const LONGEST_WITH_PHOTOS = 300;
/** In ticks, or all of every clip. */
export type WantedLength = number | 'all';

const hasPhotos = (sources: VideoPart[], byId: MediaById): boolean => sources.some(({ mediaId, isFrozen }) => isFrozen || byId[mediaId]?.kind === 'picture');

/** Whether there's enough to fill that much time. Photos can stay as long as they need to. */
const canFill = (seconds: number, sources: VideoPart[], byId: MediaById): boolean => hasPhotos(sources, byId) || sumBy(sources, 'duration') >= toTicks(seconds);

/** Half a minute is what most people watch to the end. Less than that stays as it is. */
export const getUsualLength = (sources: VideoPart[], byId: MediaById): WantedLength => (sumBy(sources, 'duration') > toTicks(30) ? toTicks(30) : 'all');

/** Clips shorter than this play in full, or a very short one would make all of them short. */
const SHORTEST_EVEN = toTicks(2);

/** The longest video in which all clips play as long as each other. */
const getEvenLength = (sources: VideoPart[]): number => {
  const each = Math.max(SHORTEST_EVEN, Math.min(...sources.map(({ duration }) => duration)));
  const total = sumBy(sources, ({ duration }) => Math.min(duration, each));
  return toTicks(Math.max(SHORTEST_LENGTH, Math.floor(toSeconds(total))));
};

const CHOICE_CLASS =
  'rounded-lg border text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500 disabled:pointer-events-none disabled:opacity-35 border-slate-300 hover:border-slate-500 dark:border-slate-700 dark:hover:border-slate-500 aria-pressed:border-slate-900 aria-pressed:bg-slate-900 aria-pressed:text-white dark:aria-pressed:border-slate-100 dark:aria-pressed:bg-slate-100 dark:aria-pressed:text-slate-950';

interface LengthChoicesProps {
  value: WantedLength;
  sources: VideoPart[];
  byId: MediaById;
  onChange: (length: WantedLength) => void;
  /** All of them next to each other. */
  isRow?: boolean;
  /** To make the video as long as its song. */
  song?: { duration: number; isChosen: boolean; onChoose: () => void };
}

const toHalf = (seconds: number): number => Math.round(seconds * 2) / 2;

/** The longest it can be in seconds. Photos can stay as long as they need to. */
const getLongest = (sources: VideoPart[], byId: MediaById): number => {
  const total = Math.floor(toSeconds(sumBy(sources, 'duration')));
  return hasPhotos(sources, byId) ? Math.max(LONGEST_WITH_PHOTOS, total) : total;
};

/** Any length in seconds. The video only changes once someone lets go. */
const CustomLength = ({ value, max, onChange }: { value: number; max: number; onChange: (seconds: number) => void }) => {
  const { t } = usePageText();
  const [seconds, setSeconds] = useState(value);
  useEffect(() => setSeconds(value), [value]);
  const save = (next: number) => {
    if (next !== value) {
      onChange(next);
    }
  };
  return (
    <div className="space-y-2 rounded-lg border border-slate-300 px-3 py-2.5 dark:border-slate-700">
      <Slider label={t('Video length')} value={seconds} min={SHORTEST_LENGTH} max={max} step={0.5} usual={value} format={(count) => formatTime(toTicks(count), count % 1 !== 0)} onChange={setSeconds} onDone={() => save(seconds)} />
      <NumberField label={t('Or type it')} value={seconds} min={SHORTEST_LENGTH} max={max} unit={t('seconds')} onChange={(count) => save(toHalf(count))} />
    </div>
  );
};

/** How long the finished video should be. */
export const LengthChoices = ({ value, sources, byId, onChange, isRow = false, song }: LengthChoicesProps) => {
  const { t } = usePageText();
  const isPreset = value === 'all' || LENGTHS.some((seconds) => toTicks(seconds) === value);
  const isWholeSong = song?.isChosen === true;
  const [wantsCustom, setWantsCustom] = useState(!isPreset && !isWholeSong);
  const isCustom = value !== 'all' && !isWholeSong && (wantsCustom || !isPreset);
  const total = Math.floor(toSeconds(sumBy(sources, 'duration')));
  const longest = getLongest(sources, byId);
  const choose = (length: WantedLength) => {
    setWantsCustom(false);
    onChange(length);
  };
  const choices = (
    <div role="group" aria-label={t('How long should your video be?')} className={cn('grid', isRow ? (song ? 'grid-cols-3 gap-1.5' : 'grid-cols-[1fr_1fr_1fr_1.7fr_1.4fr] gap-1.5') : 'grid-cols-2 gap-2.5')}>
      {LENGTHS.map((seconds) => (
        <button key={seconds} type="button" aria-pressed={!isCustom && !isWholeSong && value === toTicks(seconds)} disabled={!canFill(seconds, sources, byId)} onClick={() => choose(toTicks(seconds))} className={cn(CHOICE_CLASS, 'text-center font-semibold', isRow ? 'h-12 text-sm' : 'h-14')}>
          {seconds === 60 ? t('1 min') : t('{count} s', { count: seconds })}
        </button>
      ))}
      <button type="button" aria-pressed={value === 'all'} onClick={() => choose('all')} className={cn(CHOICE_CLASS, 'flex items-center justify-center font-semibold', isRow ? 'h-12 flex-col text-sm leading-tight' : 'h-14 gap-2')}>
        {t('Everything')}
        <span className={cn('font-normal tabular-nums opacity-75', isRow ? 'text-xs' : 'text-sm')}>{formatTime(sumBy(sources, 'duration'))}</span>
      </button>
      {song && (
        <button
          type="button"
          aria-pressed={isWholeSong}
          disabled={!canFill(toSeconds(song.duration), sources, byId)}
          onClick={() => {
            setWantsCustom(false);
            song.onChoose();
          }}
          className={cn(CHOICE_CLASS, 'flex h-12 flex-col items-center justify-center text-sm font-semibold leading-tight')}
        >
          {t('Whole song')}
          <span className="text-xs font-normal tabular-nums opacity-75">{formatTime(song.duration)}</span>
        </button>
      )}
      <button
        type="button"
        aria-pressed={isCustom}
        disabled={longest <= SHORTEST_LENGTH}
        onClick={() => {
          setWantsCustom(true);
          if (value === 'all') {
            onChange(toTicks(Math.max(SHORTEST_LENGTH, Math.min(total, longest))));
          } else if (isWholeSong) {
            onChange(toTicks(Math.max(SHORTEST_LENGTH, Math.min(Math.floor(toSeconds(value)), longest))));
          }
        }}
        className={cn(CHOICE_CLASS, 'text-center font-semibold', isRow ? 'h-12 text-sm' : 'col-span-2 h-12')}
      >
        {t('Custom')}
      </button>
    </div>
  );
  return (
    <div className="space-y-2.5">
      {choices}
      {isCustom && longest > SHORTEST_LENGTH && <CustomLength value={Math.min(longest, toHalf(toSeconds(value)))} max={longest} onChange={(seconds) => onChange(toTicks(seconds))} />}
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
  const isMine = ({ id }: VideoStyle) => ![BLANK_STYLE, ...VIDEO_STYLES].some((style) => style.id === id);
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

const WAVE = Array.from({ length: 40 }, (_, index) => 25 + 55 * Math.abs(Math.sin(index * 0.9) * Math.cos(index * 0.35)));

/** Takes the place of the song's part until the song is ready, so nothing jumps. */
const ListeningWave = () => (
  <div aria-hidden className="flex h-16 items-center gap-1 rounded-md bg-slate-100 px-2 dark:bg-slate-900">
    {WAVE.map((height, index) => (
      <span key={index} className="flex-1 rounded-full bg-sky-700 motion-safe:animate-pulse dark:bg-sky-300" style={{ height: `${height}%`, animationDelay: `${index * 60 - 2400}ms`, animationDuration: '1.2s' }} />
    ))}
  </div>
);

/** How many of the clips are in the video, in words. */
export const describeFit = (t: ReturnType<typeof usePageText>['t'], unused: number, count: number): string =>
  unused === 0 ? t('All of your clips fit.') : t('{used} of your {count} clips fit. The others stay in Media.', { used: count - unused, count });

const STEPS = ['Style', 'Song', 'Clips', 'Title'] as const;
type GuideStep = (typeof STEPS)[number] | 'done';
/** Videos from before the captions still have the old name saved. */
const getStepName = (step: GuideStep): string => (step === 'Title' ? 'Text' : step);

/** Puts these in, each one instead of the nearest one that nobody asked for. */
const swapIn = (all: string[], used: string[], wanted: string[]): string[] =>
  without(wanted, ...used).reduce((ids, id) => {
    const nearest = minBy(without(ids, ...wanted), (other) => Math.abs(all.indexOf(other) - all.indexOf(id)));
    return [...without(ids, nearest ?? ''), id];
  }, used);

interface GuideTitle {
  words: string;
  /** Nobody wants one. The words stay, in case someone does later. */
  isOff?: boolean;
  /** Without one, the style decides. */
  design: string | null;
  color: string | null;
  place: Place | null;
}

/** A short text that is only the same for the same video, to tell whether someone changed it. */
export const getMark = (timeline: Timeline): string => {
  const all = JSON.stringify(timeline);
  let sum = 7;
  for (let index = 0; index < all.length; index += 1) {
    sum = (sum * 31 + all.charCodeAt(index)) | 0;
  }
  return `${all.length}:${sum}`;
};

/** What someone writes right now, on the video itself. */
export interface WrittenTitle {
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
}

/** What someone answered so far, so it's still there after leaving in the middle. */
export interface GuideAnswers {
  step: GuideStep;
  styleId: string;
  keepsSound: boolean;
  /** As long as the song stays that way when there's another song. */
  wantedLength: WantedLength | 'song' | null;
  title: GuideTitle;
  chosenShape: Shape | null;
  songOffset: { mediaId: string; offset: number } | null;
  moments: Record<string, number>;
  lengths: Record<string, number>;
  isEven: boolean;
  leftOut: string[];
  putIn: string[];
  /** How far someone got, so those questions can be opened again. */
  furthest: number;
  madeFrom: VideoPart[] | null;
  captions?: GuideCaptions;
  /** Someone left the questions, and this is how the video was then. See getMark. */
  leftAt?: string;
}

interface GuideOptions {
  isOpen: boolean;
  /** From the last time this video was open. */
  saved?: Partial<GuideAnswers>;
  onAnswers: (answers: GuideAnswers) => void;
  timeline: Timeline;
  byId: MediaById;
  getOpen: (id: string) => OpenMedia | undefined;
  player: Player | null;
  isPlaying: boolean;
  /** Clips are still being added. */
  isAdding: boolean;
  change: ChangeTimeline;
  onAddSong: () => void;
  onAddClips: () => void;
  /** The video is made. The words of its title are its name too. */
  onMade: (title: string) => void;
  onLeave: () => void;
  onClose: () => void;
  onExport: () => void;
}

/** Four questions that turn clips into a finished video. */
export const useGuide = ({ isOpen, saved, onAnswers, timeline, byId, getOpen, player, isPlaying, isAdding, change, onAddSong, onAddClips, onMade, onLeave, onClose, onExport }: GuideOptions) => {
  const { t } = usePageText();
  const [step, setStep] = useState<GuideStep>(() => {
    // The page can close before the finished video is saved
    const last = saved?.step === 'done' && !timeline.styledFrom ? 'Title' : saved?.step;
    return last ?? 'Style';
  });
  const [styleId, setStyleId] = useState(saved?.styleId ?? USUAL_STYLE);
  const [keepsSound, setKeepsSound] = useState(saved?.keepsSound ?? true);
  const [wantedLength, setWantedLength] = useState<GuideAnswers['wantedLength']>(saved?.wantedLength ?? null);
  const [title, setTitle] = useState<GuideTitle>(() => {
    const last = saved?.title ?? { words: '', design: null, color: null, place: null };
    // Titles from before there was a switch are on when they have words
    return { ...last, isOff: last.isOff ?? !last.words.trim() };
  });
  /** The shape someone chose instead of the one their clips have. */
  const [chosenShape, setChosenShape] = useState<Shape | null>(saved?.chosenShape ?? null);
  /** Where in the song it begins, in ticks. Until someone chooses, the style decides. */
  const [songOffset, setSongOffset] = useState<GuideAnswers['songOffset']>(saved?.songOffset ?? null);
  const [moments, setMoments] = useState<Record<string, number>>(saved?.moments ?? {});
  /** The one that was chosen last comes last. */
  const [lengths, setLengths] = useState<Record<string, number>>(saved?.lengths ?? {});
  const [isEven, setIsEven] = useState(saved?.isEven ?? false);
  const [leftOut, setLeftOut] = useState<string[]>(saved?.leftOut ?? []);
  const [putIn, setPutIn] = useState<string[]>(saved?.putIn ?? []);
  const [furthest, setFurthest] = useState(saved?.furthest ?? Math.max(0, STEPS.findIndex((name) => name === step)));
  /** All of the clips as they were, once the video is made of them. */
  const [madeFrom, setMadeFrom] = useState<VideoPart[] | null>(saved?.madeFrom ?? null);
  /** The video is made, and only its style changes. */
  const [isRestyling, setIsRestyling] = useState(false);
  /** Someone wants the video, but the captions aren't there yet. */
  const [isWaiting, setIsWaiting] = useState(false);
  const [fontsFor, setFontsFor] = useState<string | null>(null);
  const [styles] = useState(() => {
    // The one that is chosen already goes next to Blank, so both show without scrolling
    const [usual, others] = partition(VIDEO_STYLES, ({ id }) => id === USUAL_STYLE);
    return [BLANK_STYLE, ...usual, ...others, ...readMyStyles()];
  });
  const panelRef = useRef<HTMLDivElement>(null);
  const isDone = step === 'done';

  const style = styles.find(({ id }) => id === styleId) ?? VIDEO_STYLES[0];
  // Small pictures and copies arrive all the time, and none of them changes the video
  const filesKey = timeline.clips.map(({ mediaId }) => `${mediaId}:${byId[mediaId]?.duration}:${byId[mediaId]?.beats ? 1 : 0}`).join();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const files = useMemo(() => byId, [filesKey]);
  const sources = useMemo(() => (isOpen ? (madeFrom ?? getStyleSources(timeline, files)) : []), [files, isOpen, madeFrom, timeline]);
  const included = useMemo(() => sources.filter(({ mediaId }) => !leftOut.includes(mediaId)), [leftOut, sources]);
  const usualLength = getUsualLength(included, files);
  // Everything means all of every clip, and those are never the same length
  const defaultLength = style.isEven && usualLength === 'all' && included.length > 1 ? getEvenLength(included) : usualLength;
  const songClip = timeline.clips.find(({ mediaId }) => isSongFile(byId[mediaId]));
  const song = songClip && byId[songClip.mediaId];
  const isWholeSong = wantedLength === 'song' && song !== undefined && canFill(toSeconds(song.duration), included, files);
  const length = isWholeSong ? song.duration : wantedLength === 'song' ? defaultLength : (wantedLength ?? defaultLength);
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

  const chosenOffset = isWholeSong ? 0 : songOffset && songOffset.mediaId === songClip?.mediaId ? Math.min(songOffset.offset, Math.max(0, (byId[songOffset.mediaId]?.duration ?? 0) - (length === 'all' ? 0 : length))) : undefined;
  const styled = useMemo<StyledVideo | null>(() => {
    if (!isOpen || isDone || included.length === 0) {
      return null;
    }
    const make = (parts: VideoPart[]) =>
      applyStyle(timeline, parts, files, style, { title: '', subtitle: '', pace: 1, length, keepsSound: hasClipSound ? keepsSound : false, songOffset: chosenOffset, moments, lengths, isEven, mustUse: putIn });
    const first = make(included);
    const used = uniq(getVideoClips(first.timeline).map(({ mediaId }) => mediaId));
    const wanted = putIn.filter((id) => included.some(({ mediaId }) => mediaId === id));
    if (without(wanted, ...used).length === 0) {
      return first;
    }
    const ids = swapIn(included.map(({ mediaId }) => mediaId), used, wanted);
    return make(included.filter(({ mediaId }) => ids.includes(mediaId)));
  }, [chosenOffset, files, hasClipSound, included, isDone, isEven, isOpen, keepsSound, length, lengths, moments, putIn, style, timeline]);

  const design = title.design ?? style.title;
  const color = title.color ?? getTitleDesign(design).color;
  useEffect(() => {
    if (isOpen) {
      let isCurrent = true;
      void loadTitleFonts({ design }).then(() => isCurrent && setFontsFor(design));
      return () => {
        isCurrent = false;
      };
    }
  }, [design, isOpen]);

  const isWriting = isOpen && step === 'Title';
  const hasTitle = isWriting && !title.isOff;
  const words = title.isOff ? '' : title.words.trim();
  const placeholder = t('Your title');
  const titled = useMemo(() => {
    if (!styled || (!words && !hasTitle)) {
      return null;
    }
    const text = { title: words || placeholder, subtitle: '', design, color };
    const next = addStyleTitle(styled.timeline, files, style, text, getTitlePlace(text, styled.timeline.shape));
    return { timeline: next, id: next.clips.find((clip) => clip.isFromStyle && clip.text)?.id ?? '' };
    // The fonts change how wide it is
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [color, design, files, fontsFor, hasTitle, placeholder, style, styled, words]);

  const { place } = title;
  const withTitle = useMemo(() => {
    if (!titled) {
      return styled?.timeline ?? null;
    }
    return place ? updateClip(titled.timeline, titled.id, { place }) : titled.timeline;
  }, [place, styled, titled]);
  const titleClip = hasTitle ? withTitle?.clips.find(({ id }) => id === titled?.id) : undefined;
  // An example of a title isn't in the video
  const withoutCaptions = useMemo(() => (withTitle && titled && !words ? removeClips(withTitle, [titled.id]) : withTitle), [titled, withTitle, words]);
  const captions = useGuideCaptions({
    saved: saved?.captions,
    usualStyle: style.captions,
    timeline: withoutCaptions,
    byId: files,
    getOpen,
    isNeeded: isWriting || isWaiting,
    onProblem: () => !isRestyling && setIsWaiting(false),
    onShow: (time) => isWriting && !isWaiting && playFrom(time),
    onListen: () => player?.pause(),
    onStop: () => player?.pause(),
    getStillTime: () => (isPlaying ? null : (player?.getTime() ?? null)),
    onStay: (time) => {
      player?.pause();
      player?.seek(time);
    },
  });
  const shown = captions.timeline;

  const answersRef = useRef(onAnswers);
  answersRef.current = onAnswers;
  useEffect(() => {
    // Another style only counts once it's used
    if (isOpen && !isRestyling) {
      answersRef.current({ step, styleId, keepsSound, wantedLength, title, chosenShape, songOffset, moments, lengths, isEven, leftOut, putIn, furthest, madeFrom, captions: captions.answers });
    }
  }, [captions.answers, chosenShape, furthest, isEven, isOpen, isRestyling, keepsSound, leftOut, lengths, madeFrom, moments, putIn, songOffset, step, styleId, title, wantedLength]);

  // Nobody can place a title that doesn't show
  const titleStart = titleClip?.start;
  const titleDuration = titleClip?.duration ?? 0;
  const showTitle = useCallback(() => {
    if (isWriting && titleStart !== undefined) {
      player?.pause();
      player?.seek(titleStart + Math.min(titleDuration / 2, toTicks(1)));
    }
  }, [isWriting, player, titleDuration, titleStart]);
  useEffect(showTitle, [showTitle]);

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
    setIsWaiting(false);
    setStep(next);
    setFurthest((current) => Math.max(current, STEPS.findIndex((name) => name === next)));
  };
  const goOn = () => goTo(STEPS[position + 1] ?? 'done');
  /** Says whether there was a question to go back to. */
  const goBack = (): boolean => {
    if (isOpen && isRestyling) {
      setIsRestyling(false);
      goTo('done');
      return true;
    }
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
    setMadeFrom(sources);
    setIsRestyling(false);
    player?.pause();
    player?.seek(0);
    setStep('done');
    onMade(words.split('\n').join(' '));
  };
  // The captions can take a while
  useEffect(() => {
    if (isWaiting && shown && !captions.isBusy) {
      setIsWaiting(false);
      make();
    }
  });

  const chooseClip = (mediaId: string, isUsed: boolean) => {
    setLeftOut((ids) => (isUsed ? without(ids, mediaId) : [...ids, mediaId]));
    setPutIn((ids) => (isUsed ? [...ids, mediaId] : without(ids, mediaId)));
  };

  /** The clips there were before someone added more. */
  const knownRef = useRef<string[] | null>(null);
  const [newId, setNewId] = useState<string | null>(null);
  useEffect(() => {
    const known = knownRef.current;
    const added = known ? without(uniq(sources.map(({ mediaId }) => mediaId)), ...known) : [];
    if (known && added.length > 0) {
      knownRef.current = [...known, ...added];
      // Nobody adds a clip to leave it out
      setPutIn((ids) => uniq([...ids, ...added]));
      setNewId(added[0]);
    }
  }, [sources]);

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

  const end = shown ? getLength(shown) : 0;
  const placedSong = shown?.clips.find(({ mediaId }) => mediaId === song?.id);
  const songEnd = placedSong ? placedSong.start + placedSong.duration : 0;
  const pages: Record<(typeof STEPS)[number], () => { content: ReactNode; buttons: ReactNode }> = {
    Style: () => ({
      content: (
        <>
          {!isRestyling && (
            <div role="group" aria-label={t('Shape')} className="flex justify-center gap-2">
              {(['portrait', 'landscape'] as const).map(shapeButton)}
            </div>
          )}
          <p className="text-balance text-center text-sm text-slate-600 dark:text-slate-400">{t('Sets the pace, colors and title. You can change it later.')}</p>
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
      buttons: isRestyling ? nextButton(t(isWaiting ? 'Almost ready' : 'Use this style'), () => setIsWaiting(true), { isDisabled: !shown || isWaiting }) : nextButton(t('Next'), goOn, { isDisabled: isAdding || sources.length === 0 }),
    }),
    Song: () => ({
      content: (
        <>
          <h2 className={headingClass}>{t('Add a song?')}</h2>
          <button type="button" onClick={onAddSong} disabled={isAdding} className={cn(CHOICE_CLASS, 'flex w-full items-center gap-3 p-2.5')}>
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-sky-600/15 text-sky-700 dark:bg-sky-600/40 dark:text-sky-200">
              {isListening ? <LoaderCircle className="h-5 w-5 animate-spin" aria-hidden /> : <Music className="h-5 w-5" strokeWidth={1.75} aria-hidden />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold">{song ? song.name.replace(/\.[^.]+$/, '') : t('Choose a song')}</span>
              <span className="block text-sm text-slate-600 dark:text-slate-400">{song ? (isListening ? t('Listening to your song') : t('From your device, {time}', { time: formatTime(song.duration) })) : t('From the music on this device')}</span>
            </span>
            {song && <span className="shrink-0 px-1.5 text-sm font-semibold text-sky-700 dark:text-sky-300">{t('Change')}</span>}
          </button>
          {isListening && <ListeningWave />}
          {song?.peaks && !isListening && styled && (
            <SongPartFrame
              song={song}
              offset={toSeconds(styled.timeline.clips.find(({ mediaId }) => mediaId === song.id)?.offset ?? 0)}
              length={toSeconds(getLength(styled.timeline))}
              shortest={SHORTEST_LENGTH}
              longest={getLongest(included, files)}
              onLength={(seconds, offset) => {
                setWantedLength(toTicks(seconds));
                setSongOffset({ mediaId: song.id, offset: toTicks(offset) });
                playFrom(0);
              }}
              onPause={() => player?.pause()}
              onChange={(offset) => {
                setSongOffset({ mediaId: song.id, offset: toTicks(offset) });
                playFrom(0);
              }}
            />
          )}
          <h2 className={cn(headingClass, 'pt-2')}>{t('How long should your video be?')}</h2>
          <LengthChoices isRow value={length} sources={included} byId={byId} onChange={setWantedLength} song={song && { duration: song.duration, isChosen: isWholeSong, onChoose: () => setWantedLength('song') }} />
          {song && songEnd < end - toTicks(1) && <p className="text-sm text-slate-600 dark:text-slate-400">{t('Your song ends at {time}.', { time: formatTime(songEnd) })}</p>}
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
    Clips: () => ({
      content: styled && (
        <>
          <p role="status" className="text-sm text-slate-600 dark:text-slate-400">
            {describeFit(t, sources.length - getVideoClips(styled.timeline).length, sources.length)} {t('Your video is {time} long.', { time: formatTime(getLength(styled.timeline), typeof wantedLength === 'number' && toSeconds(wantedLength) % 1 !== 0) })}
          </p>
          <GuideClips
            sources={sources}
            timeline={styled.timeline}
            byId={byId}
            isWhole={length === 'all'}
            onPause={() => player?.pause()}
            onShow={({ start }) => {
              player?.pause();
              player?.seek(start);
            }}
            onMoment={({ mediaId, start }, offset) => {
              player?.pause();
              setMoments((current) => ({ ...current, [mediaId]: offset }));
              player?.seek(start);
            }}
            onMomentDone={({ start }) => playFrom(start)}
            onUse={chooseClip}
            newId={newId}
            isAdding={isAdding}
            onAdd={() => {
              knownRef.current = sources.map(({ mediaId }) => mediaId);
              onAddClips();
            }}
            beat={styled.beat}
            onLength={({ mediaId }, duration) => setLengths((current) => ({ ...omit(current, mediaId), [mediaId]: duration }))}
            isEven={(isEven || style.isEven === true) && isEmpty(lengths)}
            onEven={() => {
              setIsEven(true);
              setLengths({});
            }}
            onReset={(isEven && !style.isEven) || !isEmpty(lengths) ? () => {
              setIsEven(false);
              setLengths({});
            } : null}
          />
        </>
      ),
      buttons: nextButton(t('Next'), goOn, { isDisabled: !styled || isAdding }),
    }),
    Title: () => ({
      content: (
        <>
          <SwitchRow name={t('Title')} hint={t('Write it here, drag it in the video')} icon={Type} isChecked={!title.isOff} onChange={() => setTitle((current) => ({ ...current, isOff: !current.isOff }))} />
          {!title.isOff && (
            <>
              <textarea
                value={title.words}
                onChange={(event) => setTitle((current) => ({ ...current, words: event.target.value }))}
                onFocus={showTitle}
                placeholder={placeholder}
                aria-label={t('Title')}
                rows={1}
                maxLength={120}
                autoComplete="off"
                className="block min-h-11 w-full resize-none rounded-md border border-slate-300 bg-white px-3 py-2.5 text-base leading-normal [field-sizing:content] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:border-slate-700 dark:bg-slate-900"
              />
              <p className="text-sm text-slate-600 dark:text-slate-400">{t('Want more text? You can add it after your video is made.')}</p>
              <div role="group" aria-label={t('Design')} className="-mx-4 flex gap-1.5 overflow-x-auto px-4 [scrollbar-width:none] md:flex-wrap">
                {TITLE_DESIGNS.map((item) => (
                  <DesignButton key={item.id} id={item.id} name={t(item.name)} color={item.color} isChosen={design === item.id} onChoose={() => setTitle((current) => ({ ...current, design: item.id, color: null, place: null }))} />
                ))}
              </div>
              <div className="flex justify-center">
                <ColorDots color={color} onChange={(next) => setTitle((current) => ({ ...current, color: next }))} />
              </div>
            </>
          )}
          {captions.panel}
        </>
      ),
      buttons: nextButton(t(isListening ? 'Listening to your song' : isWaiting ? 'Almost ready' : 'Make my video'), () => setIsWaiting(true), { icon: <Sparkles />, isDisabled: isListening || isAdding || isWaiting || !shown }),
    }),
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
            <div className="flex gap-2.5">
              <Button
                variant="secondary-cta"
                className="h-[3.25rem] flex-1 px-2 text-base"
                onClick={() => {
                  setIsRestyling(true);
                  goTo('Style');
                }}
              >
                <Wand2 />
                {t('Change style')}
              </Button>
              <Button variant="secondary-cta" className="h-[3.25rem] flex-1 px-2 text-base" onClick={onLeave}>
                <Pencil />
                {t('Change something')}
              </Button>
            </div>
          </div>
        ),
      }
    : pages[step]();

  const header = (
    <header className="shrink-0 border-b border-slate-200 px-2 dark:border-slate-800 lg:px-3 [[data-guide-wide]_&]:col-span-2">
      <div className="flex h-14 items-center [[data-sideways]_&]:h-11">
        <Button variant="ghost" size="icon" className="h-10 w-10 shrink-0" onClick={() => !goBack() && onClose()} aria-label={t(isDone ? 'Close' : position === 0 && !isRestyling ? 'All projects' : 'Back')}>
          {isDone ? <X className="!size-5" /> : <ArrowLeft className="!size-5" />}
        </Button>
        {!isDone && !isRestyling && position > 0 && (
          <Button variant="ghost" className="h-10 px-3" onClick={onClose}>
            {t('All projects')}
          </Button>
        )}
        {isDone || isRestyling ? (
          <h1 className="flex-1 pr-10 text-center text-2xl font-bold [font-stretch:115%] [[data-sideways]_&]:text-lg">{t(isRestyling ? 'Change style' : 'Here it is')}</h1>
        ) : (
          <Button variant="ghost" className="ml-auto h-10 px-3" onClick={onLeave} disabled={isAdding}>
            {t('Do it myself')}
          </Button>
        )}
      </div>
      {!isDone && !isRestyling && (
        <ol className="mx-auto flex max-w-3xl gap-1.5 px-2 [[data-sideways]_&]:hidden">
          {STEPS.map((name, index) => (
            <li key={name} aria-current={index === position ? 'step' : undefined} className="flex-1">
              <button
                type="button"
                disabled={index > furthest + 1 || (index > position && (isAdding || sources.length === 0))}
                onClick={() => index !== position && goTo(name)}
                className={cn(
                  'block w-full rounded-sm pb-2.5 pt-2 text-left text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500',
                  index === position ? 'font-semibold text-slate-950 dark:text-white' : 'text-slate-600 enabled:hover:text-slate-950 dark:text-slate-400 dark:enabled:hover:text-white',
                )}
              >
                <span aria-hidden className={cn('mb-1.5 block h-1 rounded-full transition-colors duration-300', index === position ? 'bg-slate-950 dark:bg-white' : index <= furthest ? 'bg-sky-600' : 'bg-slate-200 dark:bg-slate-800')} />
                {t(getStepName(name))}
              </button>
            </li>
          ))}
        </ol>
      )}
    </header>
  );

  const panel = (
    <section aria-label={isDone ? t('Here it is') : t(getStepName(step))} className="flex min-h-0 shrink-0 flex-col border-slate-200 dark:border-slate-800 max-md:max-h-[56dvh] max-md:border-t [[data-guide-wide]_&]:col-start-2 [[data-guide-wide]_&]:row-start-2 [[data-guide-wide]_&]:max-h-none [[data-guide-wide]_&]:border-l [[data-guide-wide]_&]:border-t-0">
      <div ref={panelRef} className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden [scrollbar-width:thin]">
        <div className="space-y-3 px-4 py-3">{page.content}</div>
      </div>
      <div className="flex shrink-0 gap-2.5 px-4 pb-4 pt-1.5">{page.buttons}</div>
    </section>
  );

  /** In the middle of the video, where everyone looks for it. */
  const hasVideo = isOpen && getLength(shown ?? timeline) > 0;
  const cover = hasVideo && isDone && !isPlaying && (
    <span aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-center">
      <span className="flex h-16 w-16 items-center justify-center rounded-full bg-slate-950/70 text-white [[data-sideways]_&]:h-11 [[data-sideways]_&]:w-11">
        <Play className="ml-0.5 h-7 w-7 fill-current [[data-sideways]_&]:h-5 [[data-sideways]_&]:w-5" />
      </span>
    </span>
  );

  const PlayIcon = isPlaying ? Pause : Play;
  /** Beside the video while there are questions, so nobody has to know that a tap plays it. */
  const playButton = hasVideo && !(isDone && !isPlaying) && (
    <button
      type="button"
      onClick={() => player?.toggle()}
      aria-label={t(isPlaying ? 'Pause' : 'Play')}
      title={t(isPlaying ? 'Pause' : 'Play')}
      className="absolute bottom-3 right-3 z-10 flex h-12 w-12 items-center justify-center rounded-full bg-slate-900 text-white shadow-lg transition-colors hover:bg-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:ring-offset-2 dark:bg-slate-100 dark:text-slate-950 dark:hover:bg-white [[data-sideways]_&]:h-10 [[data-sideways]_&]:w-10"
    >
      <PlayIcon className={cn('h-5 w-5 fill-current', !isPlaying && 'ml-0.5')} aria-hidden />
    </button>
  );

  const written: WrittenTitle = { value: title.words, placeholder, onChange: (value) => setTitle((current) => ({ ...current, words: value })) };
  return {
    /** What the preview plays instead of the video. */
    timeline: isOpen && !isDone ? shown : null,
    header,
    panel,
    cover,
    playButton,
    titleClip,
    written,
    moveTitle: (next: Place) => setTitle((current) => ({ ...current, place: next })),
    goBack,
  };
};
