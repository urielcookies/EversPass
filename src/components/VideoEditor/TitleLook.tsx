import { useMemo } from 'react';
import { usePageText } from '@/i18n/usePageText';
import { getAwayOf, getBackingOf, getMotionOf, getTitleDesign, TITLE_DESIGNS } from '@/lib/videoEditor/titles';
import { TITLE_AWAYS, TITLE_BACKINGS, TITLE_MOTIONS, type TitleAway, type TitleBacking, type TitleMotion, type TitleText } from '@/lib/videoEditor/types';
import { cn } from '@/lib/utils';
import { Chips } from './controls';
import FontPicker from './FontPicker';
import TitlePreview from './TitlePreview';

const MOTION_NAMES: Record<TitleMotion, string> = { rise: 'Rises', open: 'Opens', pop: 'Pops', slam: 'Slams in', soft: 'Fades in', slow: 'Slow fade', focus: 'Out of the blur', slide: 'From the side', words: 'Word after word', type: 'Letter by letter', fast: 'Fast letters', letters: 'Letters fade in', drift: 'Drifts apart', none: 'Just there' };
const AWAY_NAMES: Record<TitleAway, string> = { soft: 'Fades out', cut: 'Hard cut', blur: 'Into the blur' };
const BACKING_NAMES: Record<TitleBacking, string> = { shadow: 'Shadow', outline: 'Outline', glow: 'Glow', box: 'Box', none: 'Nothing' };

interface DesignButtonProps {
  id: string;
  name: string;
  color: string;
  isChosen: boolean;
  onChoose: () => void;
}

/** A design shows its own name in its own letters. */
export const DesignButton = ({ id, name, color, isChosen, onChoose }: DesignButtonProps) => {
  const text = useMemo<TitleText>(() => ({ title: name, subtitle: '', design: id, color }), [color, id, name]);
  return (
    <button
      type="button"
      aria-label={name}
      aria-pressed={isChosen}
      onClick={onChoose}
      className={cn(
        'w-28 shrink-0 rounded-md border border-slate-700 bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500',
        isChosen && 'border-amber-400 ring-1 ring-inset ring-amber-400',
      )}
    >
      <TitlePreview text={text} className="h-12" />
    </button>
  );
};

/** Everything but its words. */
export type TitleLookChange = Partial<Omit<TitleText, 'title' | 'subtitle'>>;

interface LookProps {
  text: TitleText;
  onChange: (change: TitleLookChange) => void;
}

/** A design brings its own color, unless someone chose another. */
export const chooseDesign = ({ design: before, color }: TitleText, design: string): TitleLookChange => ({
  design,
  color: color === getTitleDesign(before).color ? getTitleDesign(design).color : color,
});

export const DesignPicker = ({ text, onChange, isWrapped, className }: LookProps & { isWrapped?: boolean; className?: string }) => {
  const { t } = usePageText();
  return (
    <div role="group" aria-label={t('Design')} className={cn('gap-1.5', isWrapped ? 'flex flex-wrap' : 'grid grid-flow-col grid-rows-2 justify-start overflow-x-auto [scrollbar-width:none]', className)}>
      {TITLE_DESIGNS.map(({ id, name, color }) => (
        <DesignButton key={id} id={id} name={t(name)} color={color} isChosen={text.design === id} onChoose={() => onChange(chooseDesign(text, id))} />
      ))}
    </div>
  );
};

export const TitleFont = ({ text, onChange, canAdd }: LookProps & { canAdd: boolean }) => (
  <FontPicker value={text.font} usual={getTitleDesign(text.design).title.font} canAdd={canAdd} onChange={(font) => onChange({ font })} />
);

/** Chips that say which one comes with the design. Choosing that one lets the design decide again. */
const useDefaults = () => {
  const { t } = usePageText();
  return {
    t,
    name: <T extends string>(names: Record<T, string>, value: T, usual: T) => (value === usual ? t('{name} (default)', { name: t(names[value]) }) : t(names[value])),
    choose: <T extends string>(value: T, usual: T): T | undefined => (value === usual ? undefined : value),
  };
};

export const ComesAndGoes = ({ text, onChange }: LookProps) => {
  const { t, name, choose } = useDefaults();
  const usualMotion = getMotionOf({ ...text, motion: undefined });
  const usualAway = getAwayOf({ ...text, away: undefined });
  return (
    <>
      <div className="space-y-1.5">
        <p className="text-sm">{t('How it comes in')}</p>
        <Chips<TitleMotion> isRow label={t('How it comes in')} items={TITLE_MOTIONS.map((value) => ({ value, name: name(MOTION_NAMES, value, usualMotion) }))} value={getMotionOf(text)} onChange={(motion) => onChange({ motion: choose(motion, usualMotion) })} />
      </div>
      <div className="space-y-1.5">
        <p className="text-sm">{t('How it goes away')}</p>
        <Chips<TitleAway> isRow label={t('How it goes away')} items={TITLE_AWAYS.map((value) => ({ value, name: name(AWAY_NAMES, value, usualAway) }))} value={getAwayOf(text)} onChange={(away) => onChange({ away: choose(away, usualAway) })} />
      </div>
    </>
  );
};

export const BehindLetters = ({ text, onChange }: LookProps) => {
  const { t, name, choose } = useDefaults();
  const usual = getBackingOf({ ...text, backing: undefined });
  return (
    <div className="space-y-1.5">
      <p className="text-sm">{t('Behind the letters')}</p>
      <Chips<TitleBacking> isRow label={t('Behind the letters')} items={TITLE_BACKINGS.map((value) => ({ value, name: name(BACKING_NAMES, value, usual) }))} value={getBackingOf(text)} onChange={(backing) => onChange({ backing: choose(backing, usual) })} />
    </div>
  );
};
