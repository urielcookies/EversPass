import { useEffect, useMemo, useRef, useState } from 'react';
import { pickBy } from 'lodash-es';
import { Captions, Highlighter, MicVocal, Pencil, PencilLine, RefreshCw, Sparkles, SquareSplitHorizontal, Trash2, type LucideIcon } from 'lucide-react';
import ReportLink from '@/components/Report/ReportLink';
import { useAwake } from '@/hooks/useAwake';
import { useReadiness } from '@/hooks/useReadiness';
import { usePageText } from '@/i18n/usePageText';
import { FIRST_TIME, mustStopOffline } from '@/lib/offline';
import { addHeard, CAPTION_STYLES, getCaptionAt, getCaptionLines, getCaptionPlace, getCaptionStyle, getUnheard, splitCaption, toggleLit, editCaption, type CaptionLine } from '@/lib/videoEditor/captions';
import { getHighlight } from '@/lib/videoEditor/captionArt';
import { noteError, noteStep } from '@/lib/report/lastSteps';
import { LANGUAGES, listenTo, type Language, type ListenProgress, type SpokenPart } from '@/lib/videoEditor/listen';
import type { OpenMedia } from '@/lib/videoEditor/media';
import type { Player } from '@/lib/videoEditor/player';
import { getCaptionReadiness } from '@/lib/videoEditor/readiness';
import { getVideoClips } from '@/lib/videoEditor/timeline';
import type { CaptionWord, Clip, Media, Timeline } from '@/lib/videoEditor/types';
import { cn } from '@/lib/utils';
import CaptionsDialog, { type CaptionsDialogProps } from './CaptionsDialog';
import CaptionWords from './CaptionWords';
import FontPicker from './FontPicker';
import { ColorDots, TITLE_COLORS } from './ColorDots';
import { Chips, Slider, toPercent, type Tool } from './controls';
import type { HintedTool, ToolTray } from './ToolTabs';
import type { ChangeTimeline } from './useTimelineHistory';

interface CaptionToolsOptions {
  timeline: Timeline;
  name: string;
  byId: Record<string, Media | undefined>;
  getOpen: (id: string) => OpenMedia | undefined;
  player: Player | null;
  isPro: boolean;
  change: ChangeTimeline;
  endStep: () => void;
  onMessage: (message: string) => void;
  selected: Clip | undefined;
  /** The selected sentence. */
  line: CaptionLine | undefined;
  onSelectLine: (id: string | null) => void;
}

const ColorRow = ({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) => (
  <div role="group" aria-label={label} className="flex shrink-0 gap-1.5 px-1.5">
    {TITLE_COLORS.map((color) => (
      <button
        key={color}
        type="button"
        aria-label={color}
        aria-pressed={value === color}
        onClick={() => onChange(color)}
        style={{ backgroundColor: color }}
        className="h-7 w-7 shrink-0 rounded-full border border-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 aria-pressed:ring-2 aria-pressed:ring-inset aria-pressed:ring-sky-600 dark:border-slate-600"
      />
    ))}
  </div>
);

/** Everything about what people say, written on the video. */
export const useCaptionTools = ({ timeline, name, byId, getOpen, player, isPro, change, endStep, onMessage, selected, line, onSelectLine }: CaptionToolsOptions) => {
  const { t } = usePageText();
  const [openTray, setOpenTray] = useState<'style' | 'highlight' | null>(null);
  const [toHear, setToHear] = useState<Pick<CaptionsDialogProps, 'whole' | 'clip'> | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const readiness = useReadiness(getCaptionReadiness);
  const isLater = readiness === 'later';
  const { captions } = timeline;

  const findParts = (current: Timeline, clipId?: string): SpokenPart[] =>
    getUnheard(current, (id) => byId[id], false, clipId).flatMap((part) => {
      const track = getOpen(part.mediaId)?.audio;
      return track ? [{ ...part, track }] : [];
    });
  const hasNew = captions !== undefined && getUnheard(timeline, (id) => byId[id]).length > 0;

  const listen = (current: Timeline) => {
    if (isLater && mustStopOffline(t(FIRST_TIME))) {
      return;
    }
    const parts = findParts(current);
    if (parts.length === 0) {
      onMessage('There are no clips with sound to listen to. Clips at another speed play without sound.');
      return;
    }
    player?.pause();
    const own = selected ? findParts(current, selected.id) : [];
    setToHear({ whole: { parts, clips: getVideoClips(current).length }, ...(selected && own.length > 0 && { clip: { parts: own, length: selected.duration } }) });
  };
  const open = () => {
    if (captions && !(selected && findParts(timeline, selected.id).length > 0)) {
      setOpenTray('style');
    } else {
      listen(timeline);
    }
  };
  const finish = (heard: Record<string, CaptionWord[]>, parts: SpokenPart[]) => {
    setToHear(null);
    change((current) => ({ ...current, captions: addHeard(current.captions, heard, parts) }));
    endStep();
    setOpenTray('style');
    onMessage('Your captions are ready. Tap Edit words to fix what it misheard.');
  };
  const update = (changes: Partial<NonNullable<Timeline['captions']>>, group: string) =>
    change((current) => (current.captions ? { ...current, captions: { ...current.captions, ...changes } } : current), group);

  const actionClass = 'flex h-9 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-sm font-semibold hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500 dark:hover:bg-slate-800';
  const isLineGone = line === undefined;
  useEffect(() => {
    if (isLineGone) {
      setOpenTray((current) => (current === 'highlight' ? null : current));
    }
  }, [isLineGone]);
  const closeTray = () => setOpenTray(null);
  const highlightTray: ToolTray | null =
    openTray === 'highlight' && captions && line
      ? {
          title: t('Highlight'),
          onClose: closeTray,
          content: (
            <div className="space-y-2">
              <div role="group" aria-label={t('Tap the words to highlight')} className="flex gap-1.5 overflow-x-auto [scrollbar-width:none] [[data-tool-panel]_&]:flex-wrap">
                {line.words.map(({ text, isLit }, index) => (
                  <button
                    key={index}
                    type="button"
                    aria-pressed={isLit === true}
                    onClick={() => {
                      change((current) => toggleLit(current, line, index));
                      endStep();
                    }}
                    className="h-9 shrink-0 rounded-md border border-slate-300 px-3 text-sm font-semibold transition-colors hover:border-slate-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500 aria-pressed:border-amber-500 aria-pressed:bg-amber-500/20 dark:border-slate-700 dark:aria-pressed:border-amber-300 dark:aria-pressed:bg-amber-300/20"
                  >
                    {text}
                  </button>
                ))}
              </div>
              <div className="overflow-x-auto [scrollbar-width:none]">
                <ColorRow label={t('Highlighted word')} value={getHighlight(getCaptionStyle(captions.style), captions.activeColor)} onChange={(activeColor) => update({ activeColor }, 'caption-lit')} />
              </div>
            </div>
          ),
        }
      : null;
  const tray: ToolTray | null =
    openTray === 'style' && captions
      ? {
          title: t('Captions'),
          onClose: closeTray,
          content: (
            <div className="flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [[data-tool-panel]_&]:flex-wrap">
              <button type="button" className={actionClass} onClick={() => setIsEditing(true)}>
                <PencilLine className="h-4 w-4" aria-hidden />
                {t('Edit words')}
              </button>
              {hasNew && (
                <button type="button" aria-disabled={isLater || undefined} className={cn(actionClass, isLater && 'opacity-50')} onClick={() => listen(timeline)}>
                  <RefreshCw className="h-4 w-4" aria-hidden />
                  {t('Add new clips')}
                </button>
              )}
              <div className="shrink-0 [[data-tool-panel]_&]:w-full">
                <Chips<string> isRow label={t('Captions')} items={CAPTION_STYLES.map((style) => ({ value: style.id, name: t(style.name) }))} value={captions.style} onChange={(style) => update({ style }, 'caption-style')} />
              </div>
              <div className="max-w-[26rem] shrink-0 [[data-tool-panel]_&]:w-full [[data-tool-panel]_&]:max-w-none">
                <FontPicker value={captions.font} usual={getCaptionStyle(captions.style).font} canAdd={isPro} onChange={(font) => update({ font }, 'caption-font')} />
              </div>
              <ColorRow label={t('Color')} value={captions.color ?? '#ffffff'} onChange={(value) => update({ color: value === '#ffffff' ? undefined : value }, 'caption-color')} />
              {!isPro && (
                <div className="shrink-0">
                  <Chips<number>
                    isRow
                    label={t('Size')}
                    items={[
                      { value: 0.8, name: 'S' },
                      { value: 1, name: 'M' },
                      { value: 1.3, name: 'L' },
                    ]}
                    value={captions.size ?? 1}
                    onChange={(size) => update({ size: size === 1 ? undefined : size }, 'caption-size')}
                  />
                </div>
              )}
              {isPro && (
                <div className="w-44 shrink-0 space-y-3 [[data-tool-panel]_&]:w-full">
                  <label className="flex items-center justify-between gap-3 text-sm">
                    {t('Any color')}
                    <input type="color" value={captions.color ?? getCaptionStyle(captions.style).color} onChange={(event) => update({ color: event.target.value }, 'caption-color')} onBlur={endStep} className="h-9 w-14 cursor-pointer rounded border border-slate-300 bg-transparent dark:border-slate-700" />
                  </label>
                  <Slider label={t('Size')} value={captions.size ?? 1} min={0.5} max={2} step={0.01} usual={1} format={toPercent} onChange={(size) => update({ size: size === 1 ? undefined : size }, 'caption-size')} onDone={endStep} />
                  <Slider label={t('Up and down')} value={getCaptionPlace(timeline)} min={0.08} max={0.94} step={0.005} usual={0.86} format={toPercent} onChange={(y) => update({ y }, 'caption-place')} onDone={endStep} />
                </div>
              )}
              <button
                type="button"
                className={`${actionClass} text-red-600 dark:text-red-400`}
                onClick={() => {
                  closeTray();
                  onSelectLine(null);
                  change((current) => ({ ...current, captions: undefined }));
                  onMessage('The captions are gone. Undo brings them back.');
                }}
              >
                <Trash2 className="h-4 w-4" aria-hidden />
                {t('Remove')}
              </button>
            </div>
          ),
        }
      : null;

  /** A change before the selected sentence gives it another place among the words. */
  const changeWords: ChangeTimeline = (next, group) => {
    if (line) {
      const { start, clipId } = line;
      onSelectLine(getCaptionLines(next(timeline)).find((other) => other.clipId === clipId && other.start === start)?.id ?? null);
    }
    change(next, group);
  };
  const removeLine = () => {
    if (line) {
      change((current) => editCaption(current, line, ''));
      endStep();
      onSelectLine(null);
    }
  };
  const splitLine = () => {
    if (!line) {
      return;
    }
    if (line.words.length < 2) {
      onMessage("A caption with one word can't be split.");
      return;
    }
    change((current) => splitCaption(current, line, player?.getTime() ?? line.start));
    endStep();
    navigator.vibrate?.(8);
  };
  const editWords = () => {
    player?.pause();
    setIsEditing(true);
  };
  const lineTools: HintedTool[] = [
    { label: 'Split', icon: SquareSplitHorizontal, hint: 'Two captions, at the word on the red line', onClick: splitLine, isDisabled: (line?.words.length ?? 0) < 2 },
    { label: 'Edit words', icon: Pencil, hint: 'Fix what it misheard', onClick: editWords },
    { label: 'Highlight', icon: Highlighter, hint: 'Give words another color', onClick: () => setOpenTray('highlight') },
    { label: 'Style', icon: Sparkles, hint: 'Letters, colors and size of all captions', onClick: () => setOpenTray('style') },
    { label: 'Delete', icon: Trash2, onClick: removeLine, isRed: true },
  ];

  const dialogs = (
    <>
      {toHear && <CaptionsDialog {...toHear} onDone={finish} onClose={() => setToHear(null)} />}
      {isEditing && getCaptionLines(timeline).length > 0 && (
        <CaptionWords
          timeline={timeline}
          name={name}
          isPro={isPro}
          startId={line?.id}
          onGo={({ start }) => {
            player?.pause();
            player?.seek(start);
          }}
          onChange={changeWords}
          onDone={endStep}
          onListen={(time) => {
            player?.seek(time);
            void player?.play();
          }}
          onClose={() => {
            player?.pause();
            setIsEditing(false);
          }}
        />
      )}
    </>
  );

  const tool: Tool = { label: 'Captions', icon: Captions, onClick: open, isDisabled: timeline.clips.length === 0, needsInternet: isLater && !captions };
  return { isShown: readiness !== 'never' || captions !== undefined, tool, tray: highlightTray ?? tray, dialogs, closeTray, line, lineTools, isHighlighting: highlightTray !== null, editWords, splitLine, removeLine };
};

/** The captions of the guide, with which part of each file was listened to, in seconds. */
export interface GuideCaptions {
  isOn: boolean;
  hasLyrics: boolean;
  /** Until someone chooses a look, the style of the video decides. */
  style: string | null;
  /** Without these, the look decides. */
  color?: string;
  activeColor?: string;
  y?: number;
  language: Language;
  lyricsLanguage: Language;
  words: Record<string, CaptionWord[]>;
  heard: Record<string, { from: number; to: number }>;
}

interface GuideCaptionsOptions {
  saved?: GuideCaptions;
  /** The look that goes with the style of the video. */
  usualStyle?: string;
  /** The video as it is now, without captions. */
  timeline: Timeline | null;
  byId: Record<string, Media | undefined>;
  getOpen: (id: string) => OpenMedia | undefined;
  /** Someone looks at them, or waits for them. */
  isNeeded: boolean;
  /** There was nothing to write, or it didn't work. */
  onProblem: () => void;
  /** From where on there is something to see. */
  onShow: (time: number) => void;
  onListen: () => void;
  onStop: () => void;
  /** Where the video stands still, or null while it plays. */
  getStillTime: () => number | null;
  /** Stays at a moment, to see what changes. */
  onStay: (time: number) => void;
}

/** Cuts are never exactly where they were. */
const NEARLY = 0.05;

interface SwitchRowProps {
  name: string;
  hint?: string;
  icon: LucideIcon;
  iconColor?: string;
  isChecked: boolean;
  isDisabled?: boolean;
  /** Dimmed, but a tap says that it needs internet. */
  needsInternet?: boolean;
  onChange: () => void;
}

export const SwitchRow = ({ name, hint, icon: Icon, iconColor, isChecked, isDisabled, needsInternet, onChange }: SwitchRowProps) => (
  <button
    type="button"
    role="switch"
    aria-checked={isChecked}
    disabled={isDisabled}
    aria-disabled={needsInternet || undefined}
    onClick={onChange}
    className={cn('group flex w-full items-center gap-3 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 disabled:opacity-50', needsInternet && 'opacity-50')}
  >
    <Icon className={cn('h-5 w-5 shrink-0', iconColor)} strokeWidth={1.75} aria-hidden />
    <span className="min-w-0 flex-1">
      <span className="block font-semibold leading-tight">{name}</span>
      {hint && <span className="block text-sm text-slate-600 dark:text-slate-400">{hint}</span>}
    </span>
    <span aria-hidden className="flex h-7 w-12 shrink-0 rounded-full bg-slate-300 p-0.5 transition-colors group-aria-checked:bg-sky-600 dark:bg-slate-700 dark:group-aria-checked:bg-sky-600">
      <span className="h-6 w-6 rounded-full bg-white transition-transform group-aria-checked:translate-x-5" />
    </span>
  </button>
);

/** Whether someone writes right now, and nothing may move or play by itself. */
const isTyping = (): boolean => document.activeElement instanceof HTMLTextAreaElement || (document.activeElement instanceof HTMLInputElement && document.activeElement.type === 'text');

/** Captions for the guide. They listen by themselves, also when another part of a clip is used later. */
export const useGuideCaptions = ({ saved, usualStyle = CAPTION_STYLES[0].id, timeline, byId, getOpen, isNeeded, onProblem, onShow, onListen, onStop, getStillTime, onStay }: GuideCaptionsOptions) => {
  const { t, lang } = usePageText();
  const [captions, setCaptions] = useState<GuideCaptions>(() => {
    const usual: Language = lang === 'es' ? 'spanish' : 'english';
    return { isOn: false, hasLyrics: false, style: null, language: usual, lyricsLanguage: usual, words: {}, heard: {}, ...saved };
  });
  const [progress, setProgress] = useState<ListenProgress | null>(null);
  const [hasFailed, setHasFailed] = useState(false);
  const [isFixing, setIsFixing] = useState(false);
  const readiness = useReadiness(getCaptionReadiness);
  const isLater = readiness === 'later';
  useAwake(progress !== null);
  const { isOn, hasLyrics, color, activeColor, y, language, lyricsLanguage, words, heard } = captions;
  const style = captions.style ?? usualStyle;
  const stopRef = useRef<AbortController | null>(null);
  useEffect(() => () => stopRef.current?.abort(), []);

  const [spoken, sung] = useMemo(() => {
    const find = (isSong: boolean) => (timeline ? getUnheard({ ...timeline, captions: undefined }, (id) => byId[id], isSong) : []);
    return [find(false), find(true)];
  }, [byId, timeline]);
  const isUnheard = ({ mediaId, from, to }: { mediaId: string; from: number; to: number }) => {
    const part = heard[mediaId];
    return getOpen(mediaId)?.audio && !(part && part.from <= from + NEARLY && part.to >= to - NEARLY);
  };
  const missing = [...(isOn ? spoken : []), ...(hasLyrics ? sung : [])].filter(isUnheard);
  const isBusy = readiness === 'ready' && !hasFailed && (progress !== null || missing.length > 0);

  const optionsRef = useRef({ onProblem, onShow, onListen });
  optionsRef.current = { onProblem, onShow, onListen };
  /** Files that were just listened to, which someone wants to see the words of. */
  const [newIds, setNewIds] = useState<string[]>([]);

  const listen = async () => {
    const stop = new AbortController();
    stopRef.current = stop;
    setProgress({ is: 'loading', done: 0 });
    optionsRef.current.onListen();
    noteStep('started captions');
    const parts = missing.flatMap((part): SpokenPart[] => {
      const track = getOpen(part.mediaId)?.audio;
      const isSong = sung.some(({ mediaId }) => mediaId === part.mediaId);
      return track ? [{ ...part, track, isSong, language: isSong ? lyricsLanguage : language }] : [];
    });
    try {
      const found = await listenTo({ parts, language, signal: stop.signal, onProgress: (next) => !stop.signal.aborted && setProgress(next) });
      if (stop.signal.aborted) {
        return;
      }
      noteStep('finished captions');
      setCaptions((current) => ({ ...current, words: { ...current.words, ...found }, heard: { ...current.heard, ...Object.fromEntries(parts.map(({ mediaId, from, to }) => [mediaId, { from, to }])) } }));
      setProgress(null);
      if (Object.values(found).every(({ length }) => length === 0)) {
        optionsRef.current.onProblem();
      } else {
        setNewIds(Object.keys(found));
      }
    } catch (error) {
      if (!stop.signal.aborted) {
        noteError(error);
        noteStep('something failed');
        setProgress(null);
        setHasFailed(true);
        optionsRef.current.onProblem();
      }
    }
  };
  const listenRef = useRef(listen);
  listenRef.current = listen;
  const shouldListen = isBusy && isNeeded && progress === null;
  useEffect(() => {
    if (shouldListen) {
      void listenRef.current();
    }
  }, [shouldListen]);

  /** Another question, so what it's listening to right now can be the wrong thing. */
  const answer = (changes: Partial<GuideCaptions>) => {
    stopRef.current?.abort();
    setProgress(null);
    setHasFailed(false);
    setCaptions((current) => ({ ...current, ...changes }));
  };
  const mustWait = () => isLater && mustStopOffline(t(FIRST_TIME));
  const forget = (parts: { mediaId: string }[]): Pick<GuideCaptions, 'words' | 'heard'> => {
    const isKept = (_: unknown, id: string) => !parts.some(({ mediaId }) => mediaId === id);
    return { words: pickBy(words, isKept), heard: pickBy(heard, isKept) };
  };

  const canMake = readiness !== 'never';
  const shown = useMemo(() => {
    if (!timeline) {
      return null;
    }
    const used = new Set([...(isOn ? spoken : []), ...(hasLyrics ? sung : [])].map(({ mediaId }) => mediaId));
    return { ...timeline, captions: canMake && (isOn || hasLyrics) ? { style, color, activeColor, y, words: pickBy(words, (_, id) => used.has(id)) } : undefined };
  }, [activeColor, canMake, color, hasLyrics, isOn, spoken, style, sung, timeline, words, y]);

  const lines = shown ? getCaptionLines(shown) : [];
  useEffect(() => {
    if (newIds.length > 0) {
      setNewIds([]);
      const first = lines.find(({ mediaId }) => newIds.includes(mediaId));
      if (first && !isTyping()) {
        optionsRef.current.onShow(first.start);
      }
    }
  }, [lines, newIds]);

  /** Colors and places are easier to choose while words show and nothing moves. */
  const stay = () => {
    const time = getStillTime();
    if (shown && lines.length > 0 && (time === null || !getCaptionAt(shown, time))) {
      onStay((lines[0].start + lines[0].end) / 2);
    }
  };

  /** Phones only have room for a part of this, and what happens is at the end of it. */
  const panelRef = useRef<HTMLDivElement>(null);
  const isListening = progress !== null;
  const wasListeningRef = useRef(false);
  useEffect(() => {
    if ((isListening || wasListeningRef.current) && !isTyping()) {
      const panelNow = panelRef.current;
      const place = panelNow?.querySelector(isListening ? '[data-progress]' : '[role=alert]') ?? panelNow?.querySelector('[data-words]');
      place?.scrollIntoView({ block: 'nearest', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    }
    wasListeningRef.current = isListening;
  }, [isListening]);

  const percent = Math.floor((progress?.done ?? 0) * 100);
  const hintClass = 'text-sm text-slate-600 dark:text-slate-400';
  const isAnyOn = isOn || hasLyrics;
  /** It listened, and there was nothing. */
  const isSilent = (parts: { mediaId: string }[]) => parts.length > 0 && parts.every(({ mediaId }) => heard[mediaId] && !words[mediaId]?.length);
  const makeLanguages = (label: string, value: Language, onChange: (next: Language) => void) => (
    <Chips<Language> isRow label={t(label)} items={LANGUAGES.map(({ id, name }) => ({ value: id, name }))} value={value} onChange={(next) => next !== value && !mustWait() && onChange(next)} />
  );
  const makeProblem = (text: string) => (
    <p role="alert" className="scroll-mb-3 rounded-md bg-amber-100 px-3 py-2.5 text-sm text-amber-900">
      {t(text)}
    </p>
  );
  const makeColors = (label: string, value: string, getChanges: (next: string) => Partial<GuideCaptions>) => (
    <div role="group" aria-label={t(label)}>
      <p className="mb-1.5 text-sm">{t(label)}</p>
      <ColorDots
        color={value}
        onChange={(next) => {
          setCaptions((current) => ({ ...current, ...getChanges(next) }));
          stay();
        }}
      />
    </div>
  );
  const { active, activeBox, activeColor: activeLetters } = getCaptionStyle(style);
  const litColor = active === 'box' ? activeBox : active === 'color' ? activeLetters : undefined;
  const hasClipSound = timeline?.clips.some(({ mediaId }) => byId[mediaId]?.kind === 'video' && byId[mediaId]?.hasSound);
  const areWordsAway = isLater && !isOn && spoken.some(isUnheard);
  const areLyricsAway = isLater && !hasLyrics && sung.some(isUnheard);
  const panel = canMake && (hasClipSound || sung.length > 0) && (
    <div ref={panelRef} className="space-y-3 border-t border-slate-200 pt-3 dark:border-slate-800">
      {hasClipSound && <SwitchRow name={t('Captions')} hint={t('Write what people say')} icon={Captions} isChecked={isOn} isDisabled={spoken.length === 0} needsInternet={areWordsAway} onChange={() => !(areWordsAway && mustWait()) && answer({ isOn: !isOn })} />}
      {hasClipSound && spoken.length === 0 && <p className={hintClass}>{t('Your clips have no sound in this video, so there is nothing to write.')}</p>}
      {isOn && spoken.length > 0 && makeLanguages('What language do they speak?', language, (next) => answer({ language: next, ...forget(spoken) }))}
      {isOn && isSilent(spoken) && makeProblem('Nobody seems to talk in these clips. If someone does, try another language.')}
      {sung.length > 0 && <SwitchRow name={t('Lyrics')} hint={t('Write the words of your song')} icon={MicVocal} isChecked={hasLyrics} needsInternet={areLyricsAway} onChange={() => !(areLyricsAway && mustWait()) && answer({ hasLyrics: !hasLyrics })} />}
      {hasLyrics && sung.length > 0 && makeLanguages('What language is the song in?', lyricsLanguage, (next) => answer({ lyricsLanguage: next, ...forget(sung) }))}
      {hasLyrics && isSilent(sung) && makeProblem('No words were found in this part of the song. Try another part, or another language.')}
      {!isAnyOn && Object.keys(heard).length === 0 && <p className={hintClass}>{t('Your sound stays on this device. The first time it downloads about 140 MB, so Wi-Fi is best.')}</p>}
      {isLater && missing.length > 0 && <p className={hintClass}>{t(FIRST_TIME)}</p>}
      {progress && (
        <div data-progress className="scroll-mb-3">
          <p role="status" className="text-sm font-semibold tabular-nums">
            {t(progress.is === 'loading' ? 'Getting ready to listen' : missing.every(({ mediaId }) => sung.some((part) => part.mediaId === mediaId)) ? 'Listening to your song' : 'Listening to your clips')} {percent}%
          </p>
          <div role="progressbar" aria-label={t('Captions')} aria-valuenow={percent} className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
            <div className="h-full origin-left bg-sky-600 transition-transform duration-300 dark:bg-sky-300" style={{ transform: `scaleX(${progress.done})` }} />
          </div>
        </div>
      )}
      {hasFailed && isAnyOn && (
        <p role="alert" className="scroll-mb-3 rounded-md bg-amber-100 px-3 py-2.5 text-sm text-amber-900">
          {t("The captions couldn't be made. Check your internet and try again.")}{' '}
          <button type="button" className="font-semibold underline" onClick={() => setHasFailed(false)}>
            {t('Try again')}
          </button>{' '}
          <ReportLink area="video" className="underline" />
        </p>
      )}
      {shown && lines.length > 0 && (
        <div data-words className="scroll-mb-3 space-y-3">
          <Chips<string>
            isRow
            label={t('Look')}
            items={CAPTION_STYLES.map((item) => ({ value: item.id, name: t(item.name) }))}
            value={style}
            onChange={(next) => {
              setCaptions((current) => ({ ...current, style: next }));
              onShow(lines[0].start);
            }}
          />
          {makeColors('Text color', color ?? getCaptionStyle(style).color, (next) => ({ color: next }))}
          {litColor && makeColors('Highlighted word', activeColor ?? litColor, (next) => ({ activeColor: next }))}
          <Slider
            label={t('Up and down')}
            value={getCaptionPlace(shown)}
            min={0.08}
            max={0.94}
            step={0.005}
            usual={getCaptionPlace({ ...shown, captions: undefined })}
            format={toPercent}
            onChange={(next) => {
              setCaptions((current) => ({ ...current, y: next }));
              stay();
            }}
            onDone={() => undefined}
          />
          <button
            type="button"
            onClick={() => {
              onStop();
              setIsFixing(true);
            }}
            className="flex h-11 w-full items-center justify-center gap-2 rounded-md bg-slate-100 text-sm font-semibold hover:bg-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:bg-slate-800 dark:hover:bg-slate-700"
          >
            <PencilLine className="h-4 w-4" aria-hidden />
            {t('Fix wrong words')}
          </button>
        </div>
      )}
      {isFixing && shown && (
        <CaptionWords
          timeline={shown}
          name=""
          isPro={false}
          onChange={(update) => {
            const next = update(shown).captions?.words;
            setCaptions((current) => ({ ...current, words: { ...current.words, ...next } }));
          }}
          onDone={() => undefined}
          onListen={onShow}
          onClose={() => {
            onStop();
            setIsFixing(false);
          }}
        />
      )}
    </div>
  );

  return { answers: captions, timeline: shown, isBusy, panel };
};
