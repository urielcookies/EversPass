import { useState, type ReactNode } from 'react';
import { AlignCenter, AlignLeft, AlignRight, Ban, Bold, Italic, Underline, type LucideIcon } from 'lucide-react';
import { usePageText } from '@/i18n/usePageText';
import type { FontId } from '@/lib/videoEditor/fonts';
import type { ShownLook } from '@/lib/videoEditor/titles';
import type { TextAlign, TextLook, TextShadow } from '@/lib/videoEditor/types';
import { cn } from '@/lib/utils';
import { TITLE_COLORS } from './ColorDots';
import { Chips, Slider, toPercent } from './controls';
import { FontGrid } from './FontPicker';

/** How words look right now, whoever decided it. */
export interface TextStyle extends ShownLook {
  /** Missing while the design decides. */
  font: string | undefined;
  usualFont: FontId;
  color: string;
  /** The other color of a finished title, for what has one. */
  accent?: string;
  /** 1 is the size it comes with. */
  size: number;
}

export type TextStyleChange = Partial<TextLook> & { font?: string; color?: string; accent?: string; size?: number };

interface TextStylePanelProps {
  style: TextStyle;
  usedFonts: readonly string[];
  canAddFonts: boolean;
  tab: StyleTab;
  /** Finished ones, with words. */
  ready?: ReactNode;
  /** The plain ones. */
  designs?: ReactNode;
  /** How large it is and where. */
  place?: ReactNode;
  /** How the words come. */
  moves?: ReactNode;
  /** What the other color is for. */
  accentName?: string;
  onChange: (change: TextStyleChange) => void;
}

export const STYLE_TABS = ['Ready made', 'Designs', 'Size', 'Font', 'Color', 'Background', 'Format', 'Outline', 'Shadow'] as const;
export const CAPTION_TABS = ['Ready made', 'Font', 'Color', 'Background', 'Outline', 'Shadow', 'Size and place', 'Moves'] as const;
export type StyleTab = (typeof STYLE_TABS)[number] | (typeof CAPTION_TABS)[number];

const COLORS = [TITLE_COLORS[0], TITLE_COLORS[1], '#c94b3b', ...TITLE_COLORS.slice(2)];
const SIZES = { min: 0.2, max: 3 };
const SHADOW_NAMES: Record<TextShadow['kind'], string> = { soft: 'Soft', hard: 'Hard', glow: 'Glow' };
/** Every change of the panel is one step, so letting go of a slider isn't the end of it. */
const goOn = () => undefined;

const DOT = 'relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:border-slate-600';
const CHOSEN_DOT = 'ring-2 ring-slate-900 ring-offset-2 ring-offset-slate-50 dark:ring-white dark:ring-offset-slate-900';

/** One row of colors, with any other one, and with none where that is possible. */
const ColorRow = ({ label = 'Color', color, onChange, onNone }: { label?: string; color: string | null; onChange: (color: string) => void; onNone?: () => void }) => {
  const { t } = usePageText();
  const isOther = color !== null && !COLORS.includes(color);
  return (
    <div role="group" aria-label={t(label)} className="-mx-4 flex gap-2.5 overflow-x-auto px-4 py-1.5 [scrollbar-width:none] [[data-beside]_&]:flex-wrap">
      {onNone && (
        <button type="button" aria-label={t('None')} aria-pressed={color === null} onClick={onNone} className={cn(DOT, 'text-slate-600 dark:text-slate-300', color === null && CHOSEN_DOT)}>
          <Ban className="h-5 w-5" aria-hidden />
        </button>
      )}
      <label className={cn(DOT, 'cursor-pointer overflow-hidden bg-[conic-gradient(red,yellow,lime,aqua,blue,magenta,red)] focus-within:ring-2 focus-within:ring-sky-500', isOther && CHOSEN_DOT)}>
        <input type="color" aria-label={t('Any color')} title={t('Any color')} value={color ?? COLORS[0]} onChange={(event) => onChange(event.target.value)} className="absolute inset-0 h-full w-full cursor-pointer opacity-0" />
      </label>
      {COLORS.map((item) => (
        <button key={item} type="button" aria-label={item} aria-pressed={color === item} onClick={() => onChange(item)} style={{ backgroundColor: item }} className={cn(DOT, color === item && CHOSEN_DOT)} />
      ))}
    </div>
  );
};

const FormatButton = ({ name, icon: Icon, isOn, onClick }: { name: string; icon: LucideIcon; isOn: boolean; onClick: () => void }) => {
  const { t } = usePageText();
  return (
    <button
      type="button"
      aria-label={t(name)}
      title={t(name)}
      aria-pressed={isOn}
      onClick={onClick}
      className={cn(
        'flex h-12 flex-1 items-center justify-center rounded-md border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500',
        isOn ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-950' : 'border-slate-300 dark:border-slate-700',
      )}
    >
      <Icon className="h-5 w-5" aria-hidden />
    </button>
  );
};

const ALIGNS: { value: TextAlign; name: string; icon: LucideIcon }[] = [
  { value: 'left', name: 'Left', icon: AlignLeft },
  { value: 'middle', name: 'Middle', icon: AlignCenter },
  { value: 'right', name: 'Right', icon: AlignRight },
];

/** The look of any words on a video. It only says what changed, so titles and captions can both use it. */
const TextStylePanel = ({ style, usedFonts, canAddFonts, tab, ready, designs, place, moves, accentName = 'Second color', onChange }: TextStylePanelProps) => {
  const { t } = usePageText();
  const { background, outline, shadow } = style;
  const strength = (value: number, change: (opacity: number) => void) => (
    <Slider label={t('Strength')} value={value} min={0} max={1} step={0.01} usual={1} format={toPercent} onChange={change} onDone={goOn} />
  );

  const topics: Record<StyleTab, () => ReactNode> = {
    'Ready made': () => ready,
    Designs: () => designs,
    'Size and place': () => place,
    Moves: () => moves,
    Size: () => <Slider label={t('Size')} value={style.size} {...SIZES} step={0.01} usual={1} format={toPercent} onChange={(size) => onChange({ size })} onDone={goOn} />,
    Font: () => <FontGrid value={style.font} usual={style.usualFont} used={usedFonts} canAdd={canAddFonts} onChange={(font) => onChange({ font })} />,
    Color: () => (
      <>
        <ColorRow color={style.color} onChange={(color) => onChange({ color })} />
        {style.accent !== undefined && (
          <div className="space-y-1">
            <p className="text-sm text-slate-600 dark:text-slate-400">{t(accentName)}</p>
            <ColorRow label={accentName} color={style.accent} onChange={(accent) => onChange({ accent })} />
          </div>
        )}
      </>
    ),
    Background: () => (
      <>
        <ColorRow color={background?.color ?? null} onChange={(color) => onChange({ background: { opacity: 1, round: 0.014, ...background, color } })} onNone={() => onChange({ background: null })} />
        {background && (
          <>
            {strength(background.opacity, (opacity) => onChange({ background: { ...background, opacity } }))}
            <Slider label={t('Round corners')} value={background.round} min={0} max={0.1} step={0.001} usual={0.014} format={(value) => String(Math.round(value * 1000))} onChange={(round) => onChange({ background: { ...background, round } })} onDone={goOn} />
          </>
        )}
      </>
    ),
    Format: () => (
      <>
        <div role="group" aria-label={t('Letters')} className="flex gap-2">
          <FormatButton name="Bold" icon={Bold} isOn={style.isBold} onClick={() => onChange({ isBold: !style.isBold })} />
          <FormatButton name="Italic" icon={Italic} isOn={style.isItalic} onClick={() => onChange({ isItalic: !style.isItalic })} />
          <FormatButton name="Underline" icon={Underline} isOn={style.isUnderlined} onClick={() => onChange({ isUnderlined: !style.isUnderlined })} />
        </div>
        <div role="group" aria-label={t('Side')} className="flex gap-2">
          {ALIGNS.map(({ value, name, icon }) => (
            <FormatButton key={value} name={name} icon={icon} isOn={style.align === value} onClick={() => onChange({ align: value })} />
          ))}
        </div>
      </>
    ),
    Outline: () => (
      <>
        <ColorRow color={outline?.color ?? null} onChange={(color) => onChange({ outline: { opacity: 1, width: 0.13, ...outline, color } })} onNone={() => onChange({ outline: null })} />
        {outline && (
          <>
            <Slider label={t('Thickness')} value={outline.width} min={0.02} max={0.3} step={0.01} usual={0.13} format={(value) => String(Math.round(value * 100))} onChange={(width) => onChange({ outline: { ...outline, width } })} onDone={goOn} />
            {strength(outline.opacity, (opacity) => onChange({ outline: { ...outline, opacity } }))}
          </>
        )}
      </>
    ),
    Shadow: () => (
      <>
        <ColorRow color={shadow?.color ?? null} onChange={(color) => onChange({ shadow: { opacity: 0.8, kind: 'soft', ...shadow, color } })} onNone={() => onChange({ shadow: null })} />
        {shadow && (
          <>
            <Chips<TextShadow['kind']> label={t('Kind of shadow')} items={(Object.keys(SHADOW_NAMES) as TextShadow['kind'][]).map((value) => ({ value, name: t(SHADOW_NAMES[value]) }))} value={shadow.kind} onChange={(kind) => onChange({ shadow: { ...shadow, kind } })} />
            {strength(shadow.opacity, (opacity) => onChange({ shadow: { ...shadow, opacity } }))}
          </>
        )}
      </>
    ),
  };
  return <div className="space-y-4">{topics[tab]()}</div>;
};

/** Which topic is open. It stays while someone goes from title to title. */
export const useStyleTab = <T extends StyleTab>() => useState<T | 'Ready made'>('Ready made');

export default TextStylePanel;
