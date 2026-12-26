import { useEffect, useState } from 'react';
import { Captions, PencilLine, RefreshCw, Trash2 } from 'lucide-react';
import { usePageText } from '@/i18n/usePageText';
import { addHeard, CAPTION_STYLES, getCaptionLines, getUnheard } from '@/lib/videoEditor/captions';
import { hasCaptionFiles } from '@/lib/videoEditor/captionFiles';
import type { SpokenPart } from '@/lib/videoEditor/listen';
import type { OpenMedia } from '@/lib/videoEditor/media';
import type { Player } from '@/lib/videoEditor/player';
import type { CaptionWord, Media, Timeline } from '@/lib/videoEditor/types';
import CaptionsDialog from './CaptionsDialog';
import CaptionWords from './CaptionWords';
import { Chips, type Tool } from './controls';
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
            <div className="flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none]">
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
              <div className="shrink-0">
                <Chips<string> isRow label={t('Captions')} items={CAPTION_STYLES.map((style) => ({ value: style.id, name: t(style.name) }))} value={captions.style} onChange={(style) => update({ style }, 'caption-style')} />
              </div>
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
  return { isShown: canMake || captions !== undefined, tool, tray, dialogs, open, edit: () => setIsEditing(true), update, closeTray: () => setIsTrayOpen(false), hasLines: getCaptionLines(timeline).length > 0 };
};

export type CaptionTools = ReturnType<typeof useCaptionTools>;
