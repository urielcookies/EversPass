import { useMemo, useState } from 'react';
import EditorDialog from '@/components/Editor/EditorDialog';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { getAwayOf, getBackingOf, getMotionOf, getTitleDesign, TITLE_DESIGNS } from '@/lib/videoEditor/titles';
import { TITLE_AWAYS, TITLE_BACKINGS, TITLE_MOTIONS, type TitleAway, type TitleBacking, type TitleMotion, type TitleText } from '@/lib/videoEditor/types';
import { cn } from '@/lib/utils';
import { Chips } from './controls';
import TitlePreview from './TitlePreview';

export const TITLE_COLORS = ['#ffffff', '#111411', '#f4c95d', '#f08a6b', '#8fd0ac', '#8fb8e8'];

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

/** The colors to choose from, and any other one. */
export const ColorDots = ({ color, onChange }: { color: string | null; onChange: (color: string) => void }) => {
  const { t } = usePageText();
  return (
    <div role="group" aria-label={t('Color')} className="flex flex-wrap items-center gap-2">
      {TITLE_COLORS.map((item) => (
        <button
          key={item}
          type="button"
          aria-label={item}
          aria-pressed={color === item}
          onClick={() => onChange(item)}
          style={{ backgroundColor: item }}
          className={cn(
            'h-9 w-9 rounded-full border border-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:border-slate-600',
            color === item && 'ring-2 ring-sky-600 ring-offset-2 ring-offset-white dark:ring-sky-300 dark:ring-offset-slate-900',
          )}
        />
      ))}
      <input
        type="color"
        aria-label={t('Any color')}
        title={t('Any color')}
        value={color ?? TITLE_COLORS[0]}
        onChange={(event) => onChange(event.target.value)}
        className="h-9 w-12 cursor-pointer rounded border border-slate-400 bg-transparent dark:border-slate-600"
      />
    </div>
  );
};

interface TitleDialogProps {
  /** A title that is there already, or null for a new one. */
  text: TitleText | null;
  /** What the preview shows right now, to see the title on it. */
  picture?: HTMLCanvasElement | null;
  /** Leaves out what most titles don't need. */
  isSimple?: boolean;
  onSave: (text: TitleText) => void;
  onClose: () => void;
}

const FIELD_CLASS =
  'w-full rounded-md border border-slate-300 bg-white px-3 py-2.5 text-base focus:outline-none focus:ring-2 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-950';

const TitleDialog = ({ text, picture = null, isSimple = false, onSave, onClose }: TitleDialogProps) => {
  const { t } = usePageText();
  const [draft, setDraft] = useState<TitleText>(text ?? { title: '', subtitle: '', design: 'wide', color: '#ffffff' });
  const update = (change: Partial<TitleText>) => setDraft((current) => ({ ...current, ...change }));
  /** A design brings its own color and way of coming in, unless someone chose others. */
  const chooseDesign = (design: string) =>
    setDraft((current) => ({
      ...current,
      design,
      color: current.color === getTitleDesign(current.design).color ? getTitleDesign(design).color : current.color,
    }));
  const isEmpty = !draft.title.trim() && !draft.subtitle.trim();

  const shown = useMemo(() => (isEmpty ? { ...draft, title: t('Title') } : draft), [draft, isEmpty, t]);

  return (
    <EditorDialog title={text ? t('Edit the title') : t('Add a title')} description={t('It shows on top of your video. You can drag it to another place later.')} onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!isEmpty) {
            onSave(draft);
          }
        }}
      >
        {picture ? (
          <TitlePreview text={shown} isMoving picture={picture} />
        ) : (
          <div className="rounded-md bg-gradient-to-b from-slate-600 to-slate-800">
            <TitlePreview text={shown} isMoving className="h-28" />
          </div>
        )}
        <div className="space-y-2">
          <textarea
            value={draft.title}
            onChange={(event) => update({ title: event.target.value })}
            placeholder={t('Title')}
            aria-label={t('Title')}
            rows={draft.title.includes('\n') ? 2 : 1}
            autoFocus
            className={cn(FIELD_CLASS, 'resize-none font-semibold')}
          />
          <input
            value={draft.subtitle}
            onChange={(event) => update({ subtitle: event.target.value })}
            placeholder={t('Date, place or name')}
            aria-label={t('Date, place or name')}
            className={FIELD_CLASS}
          />
        </div>
        <div role="group" aria-label={t('Design')} className="-mx-5 grid grid-flow-col grid-rows-2 justify-start gap-1.5 overflow-x-auto px-5 [scrollbar-width:none]">
          {TITLE_DESIGNS.map(({ id, name, color }) => (
            <DesignButton key={id} id={id} name={t(name)} color={color} isChosen={draft.design === id} onChoose={() => chooseDesign(id)} />
          ))}
        </div>
        <div className="space-y-1.5">
          <p className="text-sm">{t('How it comes in')}</p>
          <Chips<TitleMotion> isRow label={t('How it comes in')} items={TITLE_MOTIONS.map((value) => ({ value, name: t(MOTION_NAMES[value]) }))} value={getMotionOf(draft)} onChange={(motion) => update({ motion })} />
        </div>
        <div className="space-y-1.5">
          <p className="text-sm">{t('How it goes away')}</p>
          <Chips<TitleAway> isRow label={t('How it goes away')} items={TITLE_AWAYS.map((value) => ({ value, name: t(AWAY_NAMES[value]) }))} value={getAwayOf(draft)} onChange={(away) => update({ away })} />
        </div>
        {!isSimple && (
          <div className="space-y-1.5">
            <p className="text-sm">{t('Behind the letters')}</p>
            <Chips<TitleBacking> isRow label={t('Behind the letters')} items={TITLE_BACKINGS.map((value) => ({ value, name: t(BACKING_NAMES[value]) }))} value={getBackingOf(draft)} onChange={(backing) => update({ backing })} />
          </div>
        )}
        <ColorDots color={draft.color} onChange={(color) => update({ color })} />
        <Button type="submit" variant="primary-cta" className="h-11 w-full" disabled={isEmpty}>
          {text ? t('Save') : t('Add it')}
        </Button>
      </form>
    </EditorDialog>
  );
};

export default TitleDialog;
