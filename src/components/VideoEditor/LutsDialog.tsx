import { useRef } from 'react';
import { FileUp, Trash2 } from 'lucide-react';
import EditorDialog from '@/components/Editor/EditorDialog';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { useGlide } from '@/lib/motion';
import type { Lut } from '@/lib/videoEditor/cube';
import { removeLut } from '@/lib/videoEditor/luts';

interface LutsDialogProps {
  luts: Lut[];
  onAdd: () => void;
  onClose: () => void;
}

const LutsDialog = ({ luts, onAdd, onClose }: LutsDialogProps) => {
  const { t } = usePageText();
  const listRef = useRef<HTMLUListElement>(null);
  useGlide(listRef, luts.map(({ id }) => id).join());
  return (
    <EditorDialog title={t('My LUTs')} description={t('LUTs are color recipes in .cube files. They stay in this browser, for all of your videos.')} onClose={onClose}>
      {luts.length > 0 && (
        <ul ref={listRef} className="relative mb-4 max-h-72 divide-y divide-slate-200 overflow-y-auto border-y border-slate-200 dark:divide-slate-800 dark:border-slate-800">
          {luts.map(({ id, name }) => (
            <li key={id} data-glide={id} className="flex h-12 items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-sm">{name}</span>
              <Button variant="ghost" size="icon" className="h-10 w-10 shrink-0" onClick={() => void removeLut(id)} aria-label={t('Remove {name}', { name })}>
                <Trash2 className="!size-4" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Button variant="primary-cta" className="h-11 w-full" onClick={onAdd}>
        <FileUp />
        {t('Add LUTs')}
      </Button>
      {luts.length > 0 && <p className="mt-3 text-sm text-slate-600 dark:text-slate-400">{t('Clips that use a LUT you remove go back to how they were.')}</p>}
    </EditorDialog>
  );
};

export default LutsDialog;
