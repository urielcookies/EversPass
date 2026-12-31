import { useMemo } from 'react';
import { usePageText } from '@/i18n/usePageText';
import { getAwayOf, getAwayTime, getComeTime, getMotionOf, getTitleDesign, MOST_COMING, MOST_GOING, MOVE_TIMES, TITLE_DESIGNS } from '@/lib/videoEditor/titles';
import { TITLE_AWAYS, TITLE_MOTIONS, type TitleAway, type TitleMotion, type TitleText } from '@/lib/videoEditor/types';
import { cn } from '@/lib/utils';
import { Slider } from './controls';
import TitlePreview from './TitlePreview';

const MOTION_NAMES: Record<TitleMotion, string> = { rise: 'Rises', open: 'Opens', pop: 'Pops', slam: 'Slams in', soft: 'Fades in', slow: 'Slow fade', focus: 'Out of the blur', slide: 'From the side', words: 'Word after word', type: 'Letter by letter', fast: 'Fast letters', letters: 'Letters fade in', drift: 'Drifts apart', none: 'Just there' };
const AWAY_NAMES: Record<TitleAway, string> = { soft: 'Fades out', cut: 'Hard cut', blur: 'Into the blur' };

const MOVES = 'grid grid-cols-[repeat(auto-fill,minmax(6rem,1fr))] gap-x-2 gap-y-3';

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
        'min-w-28 shrink-0 rounded-md border border-slate-700 bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500',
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
  accent: undefined,
  color: color === getTitleDesign(before).color ? getTitleDesign(design).color : color,
});

export const DesignPicker = ({ text, onChange }: LookProps) => {
  const { t } = usePageText();
  return (
    <div role="group" aria-label={t('Design')} className="grid grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] gap-2">
      {TITLE_DESIGNS.map(({ id, name, color }) => (
        <DesignButton key={id} id={id} name={t(name)} color={color} isChosen={text.design === id} onChoose={() => onChange(chooseDesign(text, id))} />
      ))}
    </div>
  );
};

interface MoveButtonProps {
  text: TitleText;
  moves: 'start' | 'end';
  name: string;
  /** The one that comes with the design. */
  isUsual: boolean;
  isChosen: boolean;
  onChoose: () => void;
}

/** A title that shows how it moves, instead of only saying it. */
const MoveButton = ({ text, moves, name, isUsual, isChosen, onChoose }: MoveButtonProps) => {
  const { t } = usePageText();
  const { design, font, color, motion, away } = text;
  const words = t('Your title');
  // Only what can be seen, or the pictures would begin again with every change
  const sample = useMemo<TitleText>(() => ({ title: words, subtitle: '', design, font, color, motion, away }), [away, color, design, font, motion, words]);
  return (
    <button type="button" aria-label={isUsual ? t('{name} (default)', { name }) : name} aria-pressed={isChosen} onClick={onChoose} className="group min-w-0 space-y-1 focus-visible:outline-none">
      <span className={cn('block overflow-hidden rounded-md border border-slate-700 bg-slate-800 group-focus-visible:ring-2 group-focus-visible:ring-inset group-focus-visible:ring-sky-500', isChosen && 'border-amber-400 ring-1 ring-inset ring-amber-400')}>
        <TitlePreview text={sample} moves={moves} className="h-14" />
      </span>
      <span className={cn('block truncate text-center text-xs', isChosen ? 'font-semibold' : 'text-slate-600 dark:text-slate-400')}>{name}</span>
    </button>
  );
};

export const MOVE_TABS = ['At the start', 'At the end'] as const;
export type MoveTab = (typeof MOVE_TABS)[number];

interface TitleMovesProps extends LookProps {
  tab: MoveTab;
  /** How long the title is there, in seconds. */
  duration: number;
}

/** How a title comes in and goes away, and how long that takes. */
export const TitleMoves = ({ text, tab, duration, onChange }: TitleMovesProps) => {
  const { t } = usePageText();
  const time = (value: number, usual: number, most: number, change: (seconds: number) => void) => (
    <Slider label={t('How long it takes')} value={value} min={MOVE_TIMES.min} max={Math.max(MOVE_TIMES.min * 2, Math.min(MOVE_TIMES.max, duration * most))} step={0.1} usual={usual} format={(seconds) => t('{count} s', { count: seconds.toFixed(1) })} onChange={change} onDone={() => undefined} />
  );
  // Another way to move has its own time, and choosing the one of the design lets the design decide again
  if (tab === 'At the start') {
    const motion = getMotionOf(text);
    const usual = getMotionOf({ ...text, motion: undefined });
    return (
      <div className="space-y-4">
        {motion !== 'none' && time(getComeTime(text, motion, duration), getComeTime({ ...text, comeTime: undefined }, motion, duration), MOST_COMING, (comeTime) => onChange({ comeTime }))}
        <div role="group" aria-label={t('How it comes in')} className={MOVES}>
          {TITLE_MOTIONS.map((value) => (
            <MoveButton key={value} text={{ ...text, motion: value }} moves="start" name={t(MOTION_NAMES[value])} isUsual={value === usual} isChosen={value === motion} onChoose={() => onChange({ motion: value === usual ? undefined : value, comeTime: undefined })} />
          ))}
        </div>
      </div>
    );
  }
  const away = getAwayOf(text);
  const usual = getAwayOf({ ...text, away: undefined });
  return (
    <div className="space-y-4">
      {away !== 'cut' && time(getAwayTime(text, duration), getAwayTime({ ...text, awayTime: undefined }, duration), MOST_GOING, (awayTime) => onChange({ awayTime }))}
      <div role="group" aria-label={t('How it goes away')} className={MOVES}>
        {TITLE_AWAYS.map((value) => (
          <MoveButton key={value} text={{ ...text, away: value }} moves="end" name={t(AWAY_NAMES[value])} isUsual={value === usual} isChosen={value === away} onChoose={() => onChange({ away: value === usual ? undefined : value, awayTime: undefined })} />
        ))}
      </div>
    </div>
  );
};
