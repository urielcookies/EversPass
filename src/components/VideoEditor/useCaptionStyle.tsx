import { useEffect, useMemo, useState } from 'react';
import { omit, pick, pickBy } from 'lodash-es';
import { usePageText } from '@/i18n/usePageText';
import { getShownCaption } from '@/lib/videoEditor/captionArt';
import { getCaptionAt, getCaptionLines, getCaptionPlace, getCaptionStyle, getLookOf, PLAIN_LOOK, setCaptionLook, setLookOfAll, type CaptionLine } from '@/lib/videoEditor/captions';
import type { Player } from '@/lib/videoEditor/player';
import { getUsedFonts } from '@/lib/videoEditor/textStyle';
import { getLength } from '@/lib/videoEditor/timeline';
import type { CaptionLook, Timeline } from '@/lib/videoEditor/types';
import { CaptionMovesPicker, ReadyCaptions } from './CaptionLooks';
import { Slider, toPercent } from './controls';
import TextSheet, { SheetTabs } from './TextSheet';
import TextStylePanel, { CAPTION_TABS, useStyleTab, type TextStyleChange } from './TextStylePanel';
import { useOneStep } from './useOneStep';
import type { ChangeTimeline } from './useTimelineHistory';

export interface CaptionStyleOptions {
  timeline: Timeline;
  /** The selected sentence. Without one, a change is for all of them. */
  line: CaptionLine | undefined;
  player: Player | null;
  isPro: boolean;
  isPlaying: boolean;
  subscribeTime: (onTime: (time: number) => void) => () => void;
  change: ChangeTimeline;
  endStep: () => void;
  undo: () => void;
  onMessage: (message: string) => void;
}

const STYLE_KEYS = ['style', ...(Object.keys(PLAIN_LOOK) as (keyof typeof PLAIN_LOOK)[])] as const;
const GROUP = 'caption-look';
const goOn = () => undefined;

/** The look of one caption, or of all of them, in the same panel as titles. */
export const useCaptionStyle = ({ timeline, line, player, isPro, isPlaying, subscribeTime, change, endStep, undo, onMessage }: CaptionStyleOptions) => {
  const { t } = usePageText();
  const [open, setOpen] = useState<{ id: string | null; before: Timeline } | null>(null);
  const [tab, setTab] = useStyleTab<(typeof CAPTION_TABS)[number]>();
  const { begin, changeStep, isAlone, cancel, finish } = useOneStep({ timeline, change, endStep, undo });
  const { captions } = timeline;
  const isOpen = open !== null && captions !== undefined && open.id === (line?.id ?? null);

  useEffect(() => {
    if (open && !isOpen) {
      setOpen(null);
      finish();
    }
  }, [finish, isOpen, open]);

  const look = useMemo(() => captions && omit(getLookOf(captions, line?.look), 'words', 'heard'), [captions, line?.look]);
  const setLook = (changes: CaptionLook) =>
    changeStep((current) => {
      if (!current.captions) {
        return current;
      }
      if (!line) {
        return setLookOfAll(current, changes);
      }
      const own = current.captions.words[line.mediaId]?.[line.first]?.look ?? line.look;
      const next: CaptionLook = { ...pick(getLookOf(current.captions, own), STYLE_KEYS), ...pick(own, 'y', 'size'), ...changes };
      return setCaptionLook(current, line, pickBy(next, (value) => value !== undefined));
    }, GROUP);

  const close = () => {
    setOpen(null);
    finish();
  };
  const openStyle = () => {
    player?.pause();
    begin();
    setOpen({ id: line?.id ?? null, before: timeline });
    const [first] = line ? [line] : getCaptionLines(timeline);
    if (player && first && !getCaptionAt(timeline, player.getTime())) {
      player.seek((first.start + first.end) / 2);
    }
  };
  const cancelStyle = () => {
    const before = open?.before.captions;
    cancel(() => change((current) => (line ? setCaptionLook(current, line, before?.words[line.mediaId]?.[line.first]?.look) : { ...current, captions: before })));
    setOpen(null);
  };
  const others = open ? getCaptionLines(open.before).filter((other) => other.look && other.id !== open.id).length : 0;
  const applyToAll = () => {
    if (line && look) {
      const words = open?.before.captions?.words;
      changeStep((current) => setLookOfAll(words && isAlone() && current.captions ? { ...current, captions: { ...current.captions, words } } : current, look), GROUP);
    } else if (others > 0) {
      changeStep((current) => setLookOfAll(current, {}), GROUP);
    }
    close();
    onMessage('All captions look the same now.');
  };

  const sheet = isOpen && look && (
    <TextSheet
      title={t('Style')}
      tabs={<SheetTabs tabs={CAPTION_TABS} tab={tab} onChange={setTab} />}
      note={others > 0 ? t(others === 1 ? 'One caption has a look of its own. All captions replaces it.' : '{count} captions have a look of their own. All captions replaces it.', { count: others }) : undefined}
      other={line && { name: t('Only this'), onClick: close }}
      doneName={t('All captions')}
      player={player}
      isPlaying={isPlaying}
      length={getLength(timeline)}
      subscribeTime={subscribeTime}
      onCancel={cancelStyle}
      onDone={applyToAll}
    >
      <TextStylePanel
        style={{ ...getShown(look), font: look.font, usualFont: getCaptionStyle(look.style).font }}
        accentName="Highlighted word"
        usedFonts={getUsedFonts(timeline)}
        canAddFonts={isPro}
        tab={tab}
        ready={<ReadyCaptions style={look.style} onChoose={(style) => setLook({ ...PLAIN_LOOK, style })} />}
        place={
          <>
            <Slider label={t('Size')} value={look.size ?? 1} min={0.5} max={2} step={0.01} usual={1} format={toPercent} onChange={(size) => setLook({ size })} onDone={goOn} />
            <Slider label={t('Up and down')} value={getCaptionPlace({ ...timeline, captions: { ...look, words: {} } })} min={0.08} max={0.94} step={0.005} usual={getCaptionPlace({ ...timeline, captions: undefined })} format={toPercent} onChange={(y) => setLook({ y })} onDone={goOn} />
          </>
        }
        moves={<CaptionMovesPicker look={look} onChoose={(moves) => setLook({ moves })} />}
        onChange={(next) => setLook(toLook(next))}
      />
    </TextSheet>
  );
  return { openStyle, sheet, isOpen, close };
};

const getShown = (look: Parameters<typeof getShownCaption>[0]) => {
  const { activeColor: accent, moves: _, ...shown } = getShownCaption(look);
  return { ...shown, accent, size: look.size ?? 1, isBold: false, isItalic: false, isUnderlined: false, align: 'middle' as const };
};

const toLook = ({ accent, ...rest }: TextStyleChange): CaptionLook => ({
  // Also a font that is gone, which means the one of the style
  ...pick(rest, 'font', 'color', 'background', 'outline', 'shadow'),
  ...(accent !== undefined && { activeColor: accent }),
});
