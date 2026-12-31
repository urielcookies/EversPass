import { useState } from 'react';
import { useStore } from '@nanostores/react';
import { X } from 'lucide-react';
import { usePageText } from '@/i18n/usePageText';
import { $titleTemplates, isTemplateFor, removeTemplate, type TitleTemplate } from '@/lib/videoEditor/titleTemplates';
import TitlePreview from './TitlePreview';

/** The templates someone made. One tap adds a title like it, and nothing shows without any. */
const TemplateRow = ({ projectId, onUse }: { projectId: string; onUse: (template: TitleTemplate) => void }) => {
  const { t } = usePageText();
  const templates = useStore($titleTemplates).filter((template) => isTemplateFor(template, projectId));
  const [leavingId, setLeavingId] = useState<string | null>(null);
  if (templates.length === 0) {
    return null;
  }
  return (
    <div className="space-y-1.5">
      <p className="text-sm">{t('My text templates')}</p>
      <ul aria-label={t('My text templates')} className="flex gap-1.5 overflow-x-auto [scrollbar-width:none]">
        {templates.map((template) => {
          const { id, name, text } = template;
          const isLeaving = leavingId === id;
          return (
            <li key={id} className="relative shrink-0">
              <button
                type="button"
                aria-label={isLeaving ? t('Delete {name}?', { name }) : t('Add {name}', { name })}
                onClick={() => {
                  if (isLeaving) {
                    setLeavingId(null);
                    removeTemplate(id);
                  } else {
                    onUse(template);
                  }
                }}
                className="block w-36 rounded-md border border-slate-700 bg-slate-800 text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500"
              >
                {isLeaving ? <span className="flex h-14 items-center justify-center pr-8 text-sm font-semibold text-red-300">{t('Delete?')}</span> : <TitlePreview text={{ ...text, title: name, subtitle: '' }} className="h-14 pr-8" />}
              </button>
              <button
                type="button"
                aria-label={isLeaving ? t('Keep {name}', { name }) : t('Remove {name}', { name })}
                onClick={() => setLeavingId(isLeaving ? null : id)}
                className="absolute right-0 top-0 flex h-14 w-9 items-center justify-center rounded text-slate-400 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
};

export default TemplateRow;
