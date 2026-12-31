import { useEffect, useRef, useState } from 'react';
import { useStore } from '@nanostores/react';
import { Bookmark, Equal, Palette, Wand } from 'lucide-react';
import { usePageText } from '@/i18n/usePageText';
import { readFilmedTime } from '@/lib/videoEditor/fileInfo';
import type { OpenMedia } from '@/lib/videoEditor/media';
import { changeAt, holdAt } from '@/lib/videoEditor/moves';
import type { Player } from '@/lib/videoEditor/player';
import { applyToAll, chooseReady, FRESH_LOOK, getOtherTitles, getUsedFonts } from '@/lib/videoEditor/textStyle';
import { $titleTemplates, addFromTemplate, fillWords, getSameTemplate, hasField, isTemplateFor, matchTitles, saveTemplate, type Filmed, type TitleTemplate } from '@/lib/videoEditor/titleTemplates';
import { changeClip, getLength, getMediaTime, getVideoClipAt, updateClip } from '@/lib/videoEditor/timeline';
import { getLook, getTitleDesign, loadTitleFonts } from '@/lib/videoEditor/titles';
import { toSeconds, toTicks, type Clip, type Media, type Timeline, type TitleText } from '@/lib/videoEditor/types';
import type { Tool } from './controls';
import TemplateDialog from './TemplateDialog';
import ReadyMade, { useSample } from './ReadyMade';
import TextSheet, { SheetTabs } from './TextSheet';
import TextStylePanel, { STYLE_TABS, useStyleTab } from './TextStylePanel';
import { DesignPicker, MOVE_TABS, TitleMoves, type MoveTab } from './TitleLook';
import type { HintedTool } from './ToolTabs';
import type { TitleSpot } from './useEditTools';
import { useOneStep } from './useOneStep';
import type { ChangeTimeline } from './useTimelineHistory';

interface TitleToolsOptions {
  projectId: string;
  timeline: Timeline;
  selected: Clip | undefined;
  byId: Record<string, Media | undefined>;
  getOpen: (id: string) => OpenMedia | undefined;
  player: Player | null;
  isPro: boolean;
  isPlaying: boolean;
  subscribeTime: (onTime: (time: number) => void) => () => void;
  change: ChangeTimeline;
  endStep: () => void;
  undo: () => void;
  onSelect: (id: string | null) => void;
  onMessage: (message: string) => void;
  /** Opens the window for a new title, where the saved ones are. */
  onWrite: () => void;
}

/** The look of a title, under or next to the video, and the templates. */
export const useTitleTools = ({ projectId, timeline, selected, byId, getOpen, player, isPro, isPlaying, subscribeTime, change, endStep, undo, onSelect, onMessage, onWrite }: TitleToolsOptions) => {
  const { t, lang } = usePageText();
  const templates = useStore($titleTemplates).filter((template) => isTemplateFor(template, projectId));
  /** Reading the clip and its fonts takes a moment, and the video can change until then. */
  const timelineRef = useRef(timeline);
  timelineRef.current = timeline;
  /** The title whose look is open. It closes when another one is selected. */
  const [open, setOpen] = useState<{ sheet: 'style' | 'comes'; id: string; before: Clip } | null>(null);
  const [tab, setTab] = useStyleTab<(typeof STYLE_TABS)[number]>();
  const getSample = useSample();
  const [moveTab, setMoveTab] = useState<MoveTab>('At the start');
  const step = useOneStep({ timeline, change, endStep, undo });
  const [filmed, setFilmed] = useState<Filmed | null>(null);
  const text = selected?.text;

  const isOpen = open !== null && selected?.id === open.id && text !== undefined;
  const group = `title-look-${selected?.id}`;

  useEffect(() => {
    if (open && !isOpen) {
      setOpen(null);
      step.finish();
    }
  }, [isOpen, open, step]);

  const openSheet = (sheet: 'style' | 'comes') => {
    if (selected) {
      player?.pause();
      step.begin();
      setOpen({ sheet, id: selected.id, before: selected });
    }
  };
  const changeOpen = (update: (current: Timeline) => Timeline) => step.changeStep(update, group);
  const setLook = ({ size, ...look }: Partial<TitleText> & { size?: number }) => {
    if (!selected || !text) {
      return;
    }
    void loadTitleFonts({ ...text, ...look });
    const time = player?.getTime() ?? selected.start;
    changeOpen((current) =>
      changeClip(current, selected.id, (clip) => ({
        ...(clip.text && { text: { ...clip.text, ...look } }),
        ...(size !== undefined && clip.place && changeAt(clip, time, { place: { ...(holdAt(clip, time).place ?? clip.place), size } })),
      })),
    );
  };
  const cancel = () => {
    if (open) {
      const { text: words, place, points, keys } = open.before;
      step.cancel(() => change((current) => updateClip(current, open.id, { text: words, place, points, keys })));
    }
    setOpen(null);
  };
  const finish = () => {
    setOpen(null);
    step.finish();
  };

  /** The clip under a moment, and when that very moment was filmed. */
  const readFilmed = async (at: number): Promise<{ filmed: Filmed; isSure: boolean }> => {
    const clip = getVideoClipAt(timeline, at);
    const media = clip && byId[clip.mediaId];
    if (!media) {
      return { filmed: {}, isSure: true };
    }
    const { time, isFilmed = false } = await readFilmedTime(media, getOpen(media.id));
    return { filmed: { camera: media.camera ?? undefined, time: time === undefined ? undefined : time + (media.kind === 'video' ? toSeconds(getMediaTime(clip, at)) * 1000 : 0) }, isSure: isFilmed };
  };

  const useTemplate = async (template: TitleTemplate, spot: TitleSpot | null) => {
    const length = getLength(timeline);
    const start = Math.min(spot?.start ?? player?.getTime() ?? 0, Math.max(0, length - toTicks(1)));
    const { filmed: known, isSure } = await readFilmed(start);
    const words = fillWords(template.text, known, template.format, lang === 'es' ? 'es-MX' : 'en-US');
    if (!words.title && !words.subtitle) {
      onMessage("This clip doesn't say when it was filmed, so there is nothing to write.");
      return;
    }
    await loadTitleFonts(words);
    const result = addFromTemplate(timelineRef.current, template, words, start, spot?.trackId);
    change(() => result.timeline);
    onSelect(result.newId);
    if (spot) {
      player?.seek(start);
    }
    if (!isSure && known.time !== undefined && hasField(template.text, 'date', 'time')) {
      onMessage("This clip doesn't say when it was filmed. This is the date of its file, so check it.");
    }
  };

  /** The title under the red line. The one on top wins. */
  const [underLineId, setUnderLineId] = useState<string | null>(null);
  useEffect(() => {
    const check = (time: number) =>
      setUnderLineId(timeline.clips.findLast(({ text: words, start, duration }) => words !== undefined && time >= start && time < start + duration)?.id ?? null);
    check(player?.getTime() ?? 0);
    return subscribeTime(check);
  }, [timeline, player, subscribeTime]);

  const startSaving = (clip: Clip) => {
    player?.pause();
    onSelect(clip.id);
    void readFilmed(clip.start).then((found) => setFilmed(found.filmed));
  };
  /** With nothing selected: it saves the title under the red line, or offers the saved ones where there is none. */
  const underLine = timeline.clips.find(({ id }) => id === underLineId);
  const lineTool: Tool | null = !isPro
    ? null
    : underLine
      ? { label: 'Save as text template', icon: Bookmark, onClick: () => startSaving(underLine) }
      : {
          label: 'My text templates',
          name: 'Save as text template',
          icon: Bookmark,
          onClick: () => (templates.length > 0 ? onWrite() : onMessage('You have no text templates yet. Put the red line on a title to save it as one.')),
          isDisabled: timeline.clips.length === 0,
        };

  const same = selected ? getSameTemplate(timeline, selected) : [];
  const templateTools: Tool[] =
    isPro && text && selected
      ? [
          { label: 'Save as text template', icon: Bookmark, onClick: () => startSaving(selected) },
          ...(same.length > 0
            ? [
                {
                  label: 'Same look for all',
                  icon: Equal,
                  onClick: () => {
                    change((current) => matchTitles(current, selected));
                    onMessage(t(same.length === 1 ? 'The other title from this text template looks the same now.' : 'The {count} other titles from this text template look the same now.', { count: same.length }));
                  },
                },
              ]
            : []),
        ]
      : [];
  const lookTools: HintedTool[] = text
    ? [
        { label: 'Style', icon: Palette, hint: 'Letters, colors and what is around them', onClick: () => openSheet('style') },
        { label: 'In and out', icon: Wand, hint: 'How it comes and goes', onClick: () => openSheet('comes') },
      ]
    : [];

  const others = selected && text ? getOtherTitles(timeline, selected).length : 0;
  const shared = { player, isPlaying, length: getLength(timeline), subscribeTime, onCancel: cancel, onDone: finish };
  const sheet = isOpen && selected && text && (
    open.sheet === 'style' ? (
      <TextSheet
        title={t('Style')}
        tabs={<SheetTabs tabs={STYLE_TABS} tab={tab} onChange={setTab} />}
        other={
          others > 0
            ? {
                name: t('Apply to all'),
                onClick: () => {
                  changeOpen((current) => {
                    const now = current.clips.find(({ id }) => id === selected.id);
                    return now ? applyToAll(current, now) : current;
                  });
                  onMessage(t(others === 1 ? 'The other title looks the same now.' : 'The {count} other titles look the same now.', { count: others }));
                },
              }
            : undefined
        }
        {...shared}
      >
        <TextStylePanel
          style={{ ...getLook(text), font: text.font, usualFont: getTitleDesign(text.design).title.font, color: text.color, accent: text.accent ?? getTitleDesign(text.design).accent, size: holdAt(selected, player?.getTime() ?? selected.start).place?.size ?? 1 }}
          usedFonts={getUsedFonts(timeline)}
          canAddFonts={isPro}
          tab={tab}
          ready={<ReadyMade design={text.design} onChoose={(ready) => setLook({ ...FRESH_LOOK, ...chooseReady(text, ready, getSample) })} />}
          designs={<DesignPicker text={text} onChange={setLook} />}
          onChange={setLook}
        />
      </TextSheet>
    ) : (
      <TextSheet title={t('In and out')} tabs={<SheetTabs tabs={MOVE_TABS} tab={moveTab} onChange={setMoveTab} />} {...shared}>
        <TitleMoves text={text} tab={moveTab} duration={toSeconds(selected.duration)} onChange={setLook} />
      </TextSheet>
    )
  );

  const from = templates.find(({ id }) => id === text?.template);
  const dialogs = filmed && selected && text && (
    <TemplateDialog
      text={text}
      from={from}
      filmed={filmed}
      onSave={(name, words, format) => {
        const saved = saveTemplate(name, selected, words, format, timeline, projectId);
        setFilmed(null);
        if (saved) {
          change((current) => updateClip(current, selected.id, { text: { ...text, template: saved.id } }));
          onMessage(saved.isKept ? 'Your text template is under Title now.' : "This browser couldn't keep your text template. It works until you close the page.");
        }
      }}
      onClose={() => setFilmed(null)}
    />
  );

  return { lookTools, templateTools, lineTool, useTemplate, isOpen, close: finish, dialogs: <>{sheet}{dialogs}</> };
};
