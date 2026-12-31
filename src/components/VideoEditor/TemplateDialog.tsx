import { useRef, useState } from 'react';
import EditorDialog from '@/components/Editor/EditorDialog';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { DATE_KINDS, FIELD_NAMES, FIELD_WORDS, fillWords, formatDate, hasField, type DateKind, type FieldName, type Filmed, type HourKind, type TemplateFormat } from '@/lib/videoEditor/titleTemplates';
import type { TitleText } from '@/lib/videoEditor/types';
import { Chips } from './controls';
import TitlePreview from './TitlePreview';

const FIELD_CLASS =
  'w-full rounded-md border border-slate-300 bg-white px-3 py-2.5 text-base focus:outline-none focus:ring-2 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-950';

const FIELD_LABELS: Record<FieldName, string> = { date: 'Date filmed', time: 'Time filmed', zone: 'Time zone', camera: 'Camera' };
type Line = 'title' | 'subtitle';

interface TemplateDialogProps {
  text: TitleText;
  /** The template it came from, if there is one. */
  from?: { name: string; text: TitleText; format: TemplateFormat };
  /** The clip under the title, to show real values. */
  filmed: Filmed;
  onSave: (name: string, words: Pick<TitleText, Line>, format: TemplateFormat) => void;
  onClose: () => void;
}

const USUAL_FORMAT: TemplateFormat = { hours: 12, date: 'words' };
/** For the preview, when nothing is known about a clip. */
const EXAMPLE: Required<Filmed> = { time: new Date(2026, 6, 4, 9, 5).getTime(), camera: 'Sony ILCE-7SM3' };

/** Keeps a title to use it again, with fields that every clip fills in by itself. */
const TemplateDialog = ({ text, from, filmed, onSave, onClose }: TemplateDialogProps) => {
  const { t, lang } = usePageText();
  const locale = lang === 'es' ? 'es-MX' : 'en-US';
  const [name, setName] = useState(from?.name ?? '');
  const [words, setWords] = useState<Pick<TitleText, Line>>(from && hasField(from.text, ...FIELD_NAMES) ? from.text : text);
  const [format, setFormat] = useState(from?.format ?? USUAL_FORMAT);
  const lineRef = useRef<Line>('title');
  const inputRefs = { title: useRef<HTMLInputElement | HTMLTextAreaElement>(null), subtitle: useRef<HTMLInputElement | HTMLTextAreaElement>(null) };
  const known = { time: filmed.time ?? EXAMPLE.time, camera: filmed.camera ?? EXAMPLE.camera };
  const canSave = name.trim() !== '' && `${words.title}${words.subtitle}`.trim() !== '';

  /** Where the cursor was the last time. */
  const addField = (field: FieldName) => {
    const line = lineRef.current;
    const input = inputRefs[line].current;
    const before = words[line].slice(0, input?.selectionStart ?? undefined);
    const after = words[line].slice(input?.selectionEnd ?? words[line].length);
    const word = `{${FIELD_WORDS[lang === 'es' ? 'es' : 'en'][field]}}`;
    const start = `${before}${before && !/\s$/.test(before) ? ' ' : ''}${word}`;
    setWords({ ...words, [line]: `${start}${after && !/^\s/.test(after) ? ' ' : ''}${after}` });
    // The next one goes after this one
    requestAnimationFrame(() => input?.setSelectionRange(start.length, start.length));
  };

  return (
    <EditorDialog title={t('Save as text template')} description={t('It keeps the design, size, place and length. One tap adds it at the red line.')} onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (canSave) {
            onSave(name.trim(), { title: words.title, subtitle: words.subtitle }, format);
          }
        }}
      >
        <input value={name} onChange={(event) => setName(event.target.value)} placeholder={t('Name of the text template')} aria-label={t('Name of the text template')} className={FIELD_CLASS} />
        <div className="space-y-2">
          <p className="text-sm">{t('Words')}</p>
          {(['title', 'subtitle'] as const).map((line) => {
            const props = {
              value: words[line],
              onChange: (event: { target: { value: string } }) => setWords({ ...words, [line]: event.target.value }),
              onFocus: () => {
                lineRef.current = line;
              },
              placeholder: t(line === 'title' ? 'Title' : 'Date, place or name'),
              'aria-label': t(line === 'title' ? 'Title' : 'Date, place or name'),
              className: FIELD_CLASS,
            };
            return line === 'title' ? <textarea key={line} {...props} ref={inputRefs.title as React.RefObject<HTMLTextAreaElement>} rows={words.title.includes('\n') ? 2 : 1} className={`${FIELD_CLASS} resize-none`} /> : <input key={line} {...props} ref={inputRefs.subtitle as React.RefObject<HTMLInputElement>} />;
          })}
        </div>
        <div className="space-y-1.5">
          <p className="text-sm">{t('Fills itself in from the clip')}</p>
          <div role="group" aria-label={t('Fills itself in from the clip')} className="flex flex-wrap gap-1.5">
            {FIELD_NAMES.map((field) => (
              <Button key={field} type="button" variant="secondary-cta" className="h-9 px-3" onClick={() => addField(field)}>
                + {t(FIELD_LABELS[field])}
              </Button>
            ))}
          </div>
        </div>
        {hasField(words, 'date') && <Chips<DateKind> isRow label={t('Date')} items={DATE_KINDS.map((value) => ({ value, name: formatDate(known.time, value, locale) }))} value={format.date} onChange={(date) => setFormat({ ...format, date })} />}
        {hasField(words, 'time') && (
          <Chips<HourKind>
            label={t('Time')}
            items={[
              { value: 12, name: t('12 hours') },
              { value: 24, name: t('24 hours') },
            ]}
            value={format.hours}
            onChange={(hours) => setFormat({ ...format, hours })}
          />
        )}
        <div className="rounded-md bg-gradient-to-b from-slate-600 to-slate-800">
          <TitlePreview text={fillWords({ ...text, ...words }, known, format, locale)} className="h-20" />
        </div>
        <Button type="submit" variant="primary-cta" className="h-11 w-full" disabled={!canSave}>
          {t('Save')}
        </Button>
      </form>
    </EditorDialog>
  );
};

export default TemplateDialog;
