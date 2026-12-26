import { useState } from 'react';
import EditorDialog from '@/components/Editor/EditorDialog';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { TITLE_DESIGNS } from '@/lib/videoEditor/titles';
import type { TitleText } from '@/lib/videoEditor/types';
import { cn } from '@/lib/utils';
import { Chips } from './controls';

export const TITLE_COLORS = ['#ffffff', '#111411', '#f4c95d', '#f08a6b', '#8fd0ac', '#8fb8e8'];

interface TitleDialogProps {
  /** A title that is there already, or null for a new one. */
  text: TitleText | null;
  onSave: (text: TitleText) => void;
  onClose: () => void;
}

const FIELD_CLASS =
  'w-full rounded-md border border-slate-300 bg-white px-3 py-2.5 text-base focus:outline-none focus:ring-2 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-950';

const TitleDialog = ({ text, onSave, onClose }: TitleDialogProps) => {
  const { t } = usePageText();
  const [draft, setDraft] = useState<TitleText>(text ?? { title: '', subtitle: '', design: 'wide', color: '#ffffff' });
  const update = (change: Partial<TitleText>) => setDraft((current) => ({ ...current, ...change }));
  const isEmpty = !draft.title.trim() && !draft.subtitle.trim();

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
        <Chips label={t('Design')} items={TITLE_DESIGNS.map(({ id, name }) => ({ value: id, name: t(name) }))} value={draft.design} onChange={(design) => update({ design })} />
        <div role="group" aria-label={t('Color')} className="flex gap-2">
          {TITLE_COLORS.map((color) => (
            <button
              key={color}
              type="button"
              aria-label={color}
              aria-pressed={draft.color === color}
              onClick={() => update({ color })}
              style={{ backgroundColor: color }}
              className={cn(
                'h-9 w-9 rounded-full border border-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:border-slate-600',
                draft.color === color && 'ring-2 ring-sky-600 ring-offset-2 ring-offset-white dark:ring-sky-300 dark:ring-offset-slate-900',
              )}
            />
          ))}
        </div>
        <Button type="submit" variant="primary-cta" className="h-11 w-full" disabled={isEmpty}>
          {text ? t('Save') : t('Add it')}
        </Button>
      </form>
    </EditorDialog>
  );
};

export default TitleDialog;
