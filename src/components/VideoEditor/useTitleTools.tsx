import { useRef, useState, type ReactNode } from 'react';
import { useStore } from '@nanostores/react';
import { Bookmark, CaseSensitive, Equal, LayoutTemplate, Palette, Wand } from 'lucide-react';
import { usePageText } from '@/i18n/usePageText';
import { readFilmedTime } from '@/lib/videoEditor/fileInfo';
import type { OpenMedia } from '@/lib/videoEditor/media';
import type { Player } from '@/lib/videoEditor/player';
import { $titleTemplates, addFromTemplate, fillWords, getSameTemplate, hasField, matchTitles, saveTemplate, type Filmed, type TitleTemplate } from '@/lib/videoEditor/titleTemplates';
import { getLength, getMediaTime, getVideoClipAt, updateClip } from '@/lib/videoEditor/timeline';
import { loadTitleFonts } from '@/lib/videoEditor/titles';
import { toSeconds, toTicks, type Clip, type Media, type Timeline } from '@/lib/videoEditor/types';
import type { Tool } from './controls';
import TemplateDialog from './TemplateDialog';
import { ColorDots } from './TitleDialog';
import { BehindLetters, ComesAndGoes, DesignPicker, TitleFont, type TitleLookChange } from './TitleLook';
import type { ToolTray } from './ToolTabs';
import type { TitleSpot } from './useEditTools';
import type { ChangeTimeline } from './useTimelineHistory';

interface TitleToolsOptions {
  timeline: Timeline;
  selected: Clip | undefined;
  byId: Record<string, Media | undefined>;
  getOpen: (id: string) => OpenMedia | undefined;
  player: Player | null;
  isPro: boolean;
  /** What was open the last time. */
  startTray?: string;
  change: ChangeTimeline;
  onSelect: (id: string | null) => void;
  onMessage: (message: string) => void;
}

const TITLE_TRAYS = ['design', 'font', 'color', 'comes'] as const;
type TitleTray = (typeof TITLE_TRAYS)[number];
/** Tells them from the trays of the other tools. */
const PREFIX = 'title-';

/** The look of a title next to the video, for where no window should cover it, and the templates. */
export const useTitleTools = ({ timeline, selected, byId, getOpen, player, isPro, startTray, change, onSelect, onMessage }: TitleToolsOptions) => {
  const { t, lang } = usePageText();
  const templates = useStore($titleTemplates);
  /** Reading the clip and its fonts takes a moment, and the video can change until then. */
  const timelineRef = useRef(timeline);
  timelineRef.current = timeline;
  const [openTray, setOpenTray] = useState<TitleTray | null>(() => TITLE_TRAYS.find((name) => `${PREFIX}${name}` === startTray) ?? null);
  const [filmed, setFilmed] = useState<Filmed | null>(null);
  const text = selected?.text && !selected.text.sticker ? selected.text : undefined;

  const setLook = (look: TitleLookChange) => {
    if (selected && text) {
      const next = { ...text, ...look };
      void loadTitleFonts(next);
      change((current) => updateClip(current, selected.id, { text: next }), look.color && !look.design ? `title-color-${selected.id}` : null);
    }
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

  const same = selected ? getSameTemplate(timeline, selected) : [];
  const templateTools: Tool[] =
    isPro && text && selected
      ? [
          { label: 'Save as template', icon: Bookmark, onClick: () => void readFilmed(selected.start).then((found) => setFilmed(found.filmed)) },
          ...(same.length > 0
            ? [
                {
                  label: 'Same look for all',
                  icon: Equal,
                  onClick: () => {
                    change((current) => matchTitles(current, selected));
                    onMessage(t(same.length === 1 ? 'The other title from this template looks the same now.' : 'The {count} other titles from this template look the same now.', { count: same.length }));
                  },
                },
              ]
            : []),
        ]
      : [];
  const lookTools: Tool[] = text
    ? [
        { label: 'Design', icon: LayoutTemplate, onClick: () => setOpenTray('design') },
        { label: 'Font', icon: CaseSensitive, onClick: () => setOpenTray('font') },
        { label: 'Text color', icon: Palette, onClick: () => setOpenTray('color') },
        { label: 'In and out', icon: Wand, onClick: () => setOpenTray('comes') },
      ]
    : [];

  const getTray = (): { title: string; content: ReactNode } | null => {
    if (!text) {
      return null;
    }
    switch (openTray) {
      case 'design':
        return { title: t('Design'), content: <DesignPicker text={text} onChange={setLook} isWrapped /> };
      case 'font':
        return { title: t('Font'), content: <TitleFont text={text} canAdd={isPro} onChange={setLook} /> };
      case 'color':
        return {
          title: t('Text color'),
          content: (
            <div className="space-y-3">
              <ColorDots color={text.color} onChange={(color) => setLook({ color })} />
              <BehindLetters text={text} onChange={setLook} />
            </div>
          ),
        };
      case 'comes':
        return {
          title: t('In and out'),
          content: (
            <div className="space-y-3">
              <ComesAndGoes text={text} onChange={setLook} />
            </div>
          ),
        };
      default:
        return null;
    }
  };
  const shown = getTray();
  const tray: ToolTray | null = shown && { ...shown, onClose: () => setOpenTray(null) };

  const from = templates.find(({ id }) => id === text?.template);
  const dialogs = filmed && selected && text && (
    <TemplateDialog
      text={text}
      from={from}
      filmed={filmed}
      onSave={(name, words, format) => {
        const saved = saveTemplate(name, selected, words, format, timeline);
        setFilmed(null);
        if (saved) {
          change((current) => updateClip(current, selected.id, { text: { ...text, template: saved.id } }));
          onMessage(saved.isKept ? 'Your template is under Title now.' : "This browser couldn't keep your template. It works until you close the page.");
        }
      }}
      onClose={() => setFilmed(null)}
    />
  );

  return { lookTools, templateTools, useTemplate, tray, trayName: tray ? `${PREFIX}${openTray}` : undefined, closeTray: () => setOpenTray(null), dialogs };
};
