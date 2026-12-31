import { useStore } from '@nanostores/react';
import { FileUp } from 'lucide-react';
import EditorDialog from '@/components/Editor/EditorDialog';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import type { Lut } from '@/lib/videoEditor/cube';
import { $savePlaces } from '@/lib/videoEditor/savePlace';
import { removeLut, shareLut } from '@/lib/videoEditor/luts';
import OwnList from './OwnList';

interface LutsDialogProps {
  projectId: string;
  luts: Lut[];
  onAdd: () => void;
  onClose: () => void;
}

const LutsDialog = ({ projectId, luts, onAdd, onClose }: LutsDialogProps) => {
  const { t } = usePageText();
  const { lookLuts: place } = useStore($savePlaces);
  return (
    <EditorDialog title={t('My LUTs')} description={t(place === 'all' ? 'LUTs are color recipes in .cube files. They stay in this browser. New ones are for all your projects.' : 'LUTs are color recipes in .cube files. They stay in this browser. New ones are only for this project.')} onClose={onClose}>
      {luts.length > 0 && (
        <div className="mb-4 max-h-72 overflow-y-auto">
          <OwnList items={luts.map(({ id, name, projectIds }) => ({ id, name, isEverywhere: !projectIds }))} onShare={(id) => void shareLut(id)} onRemove={(id) => void removeLut(id, projectId)} />
        </div>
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
