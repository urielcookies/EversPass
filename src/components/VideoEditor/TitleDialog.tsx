import { useMemo, useState, type ReactNode } from 'react';
import EditorDialog from '@/components/Editor/EditorDialog';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import type { TitleText } from '@/lib/videoEditor/types';
import { cn } from '@/lib/utils';
import { BehindLetters, ComesAndGoes, DesignPicker, TitleFont } from './TitleLook';
import TitlePreview from './TitlePreview';

export const TITLE_COLORS = ['#ffffff', '#111411', '#f4c95d', '#f08a6b', '#8fd0ac', '#8fb8e8'];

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
  /** What can be added with one tap. */
  children?: ReactNode;
  onSave: (text: TitleText) => void;
  onClose: () => void;
}

export const FIELD_CLASS =
  'w-full rounded-md border border-slate-300 bg-white px-3 py-2.5 text-base focus:outline-none focus:ring-2 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-950';

const TitleDialog = ({ text, picture = null, isSimple = false, children, onSave, onClose }: TitleDialogProps) => {
  const { t } = usePageText();
  const [draft, setDraft] = useState<TitleText>(text ?? { title: '', subtitle: '', design: 'basic', color: '#ffffff' });
  const update = (change: Partial<TitleText>) => setDraft((current) => ({ ...current, ...change }));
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
        {children}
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
        <DesignPicker text={draft} onChange={update} className="-mx-5 px-5" />
        <div className="space-y-1.5">
          <p className="text-sm">{t('Font')}</p>
          <TitleFont text={draft} canAdd={!isSimple} onChange={update} />
        </div>
        <ComesAndGoes text={draft} onChange={update} />
        {!isSimple && <BehindLetters text={draft} onChange={update} />}
        <ColorDots color={draft.color} onChange={(color) => update({ color })} />
        <Button type="submit" variant="primary-cta" className="h-11 w-full" disabled={isEmpty}>
          {text ? t('Save') : t('Add it')}
        </Button>
      </form>
    </EditorDialog>
  );
};

export default TitleDialog;
