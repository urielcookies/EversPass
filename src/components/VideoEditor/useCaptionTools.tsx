import { useEffect, useState } from 'react';
import { Captions, PencilLine, RefreshCw, Trash2 } from 'lucide-react';
import { usePageText } from '@/i18n/usePageText';
import { addHeard, CAPTION_STYLES, getCaptionLines, getCaptionPlace, getCaptionStyle, getUnheard } from '@/lib/videoEditor/captions';
import { hasCaptionFiles } from '@/lib/videoEditor/captionFiles';
import type { SpokenPart } from '@/lib/videoEditor/listen';
import type { OpenMedia } from '@/lib/videoEditor/media';
import type { Player } from '@/lib/videoEditor/player';
import type { CaptionWord, Media, Timeline } from '@/lib/videoEditor/types';
import CaptionsDialog from './CaptionsDialog';
import CaptionWords from './CaptionWords';
import { TITLE_COLORS } from './TitleDialog';
import { Chips, Slider, toPercent, type Tool } from './controls';
import type { ToolTray } from './ToolTabs';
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
}

/** Everything about what people say, written on the video. */
export const useCaptionTools = ({ timeline, name, byId, getOpen, player, isPro, change, endStep, onMessage }: CaptionToolsOptions) => {
  const { t } = usePageText();
  const [isTrayOpen, setIsTrayOpen] = useState(false);
  const [toHear, setToHear] = useState<SpokenPart[] | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [canMake, setCanMake] = useState(false);
  useEffect(() => void hasCaptionFiles().then(setCanMake), []);
  const { captions } = timeline;

  const findParts = (current: Timeline): SpokenPart[] =>
    getUnheard(current, (id) => byId[id]).flatMap((part) => {
      const track = getOpen(part.mediaId)?.audio;
      return track ? [{ ...part, track }] : [];
    });
  const hasNew = captions !== undefined && getUnheard(timeline, (id) => byId[id]).length > 0;

  const listen = (current: Timeline) => {
    const parts = findParts(current);
    if (parts.length === 0) {
      onMessage('There are no clips with sound to listen to. Clips at another speed play without sound.');
      return;
    }
    player?.pause();
    setToHear(parts);
  };
  const open = () => {
    if (captions) {
      setIsTrayOpen(true);
    } else {
      listen(timeline);
    }
  };
  const finish = (heard: Record<string, CaptionWord[]>) => {
    setToHear(null);
    change((current) => ({ ...current, captions: addHeard(current.captions, heard) }));
    endStep();
    setIsTrayOpen(true);
    onMessage('Your captions are ready. Tap Edit words to fix what it misheard.');
  };
  const update = (changes: Partial<NonNullable<Timeline['captions']>>, group: string) =>
    change((current) => (current.captions ? { ...current, captions: { ...current.captions, ...changes } } : current), group);

  const actionClass = 'flex h-9 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-sm font-semibold hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500 dark:hover:bg-slate-800';
  const tray: ToolTray | null =
    isTrayOpen && captions
      ? {
          title: t('Captions'),
          onClose: () => setIsTrayOpen(false),
          content: (
            <div className="flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [[data-tool-panel]_&]:flex-wrap">
              <button type="button" className={actionClass} onClick={() => setIsEditing(true)}>
                <PencilLine className="h-4 w-4" aria-hidden />
                {t('Edit words')}
              </button>
              {hasNew && (
                <button type="button" className={actionClass} onClick={() => listen(timeline)}>
                  <RefreshCw className="h-4 w-4" aria-hidden />
                  {t('Add new clips')}
                </button>
              )}
              <div className="shrink-0 [[data-tool-panel]_&]:w-full">
                <Chips<string> isRow label={t('Captions')} items={CAPTION_STYLES.map((style) => ({ value: style.id, name: t(style.name) }))} value={captions.style} onChange={(style) => update({ style }, 'caption-style')} />
              </div>
              <div role="group" aria-label={t('Color')} className="flex shrink-0 gap-1.5 px-1.5">
                {TITLE_COLORS.map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-label={value}
                    aria-pressed={(captions.color ?? '#ffffff') === value}
                    onClick={() => update({ color: value === '#ffffff' ? undefined : value }, 'caption-color')}
                    style={{ backgroundColor: value }}
                    className="h-7 w-7 rounded-full border border-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 aria-pressed:ring-2 aria-pressed:ring-inset aria-pressed:ring-sky-600 dark:border-slate-600"
                  />
                ))}
              </div>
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
                  setIsTrayOpen(false);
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

  const dialogs = (
    <>
      {toHear && <CaptionsDialog parts={toHear} onDone={finish} onClose={() => setToHear(null)} />}
      {isEditing && getCaptionLines(timeline).length > 0 && (
        <CaptionWords
          timeline={timeline}
          name={name}
          isPro={isPro}
          onChange={change}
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

  const tool: Tool = { label: 'Captions', icon: Captions, onClick: open, isDisabled: timeline.clips.length === 0 };
  return { isShown: canMake || captions !== undefined, tool, tray, dialogs, closeTray: () => setIsTrayOpen(false) };
};
