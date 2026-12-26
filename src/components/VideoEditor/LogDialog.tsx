import { Clapperboard, FileUp } from 'lucide-react';
import EditorDialog from '@/components/Editor/EditorDialog';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import type { Lut } from '@/lib/videoEditor/cube';
import { STANDARD, toLookId } from '@/lib/videoEditor/luts';

interface LogDialogProps {
  luts: Lut[];
  onChoose: (lookId: string) => void;
  onAddLut: () => void;
  onLeave: () => void;
}

/** Log looks broken to people who don't know it, so the editor asks. */
const LogDialog = ({ luts, onChoose, onAddLut, onLeave }: LogDialogProps) => {
  const { t } = usePageText();
  return (
    <EditorDialog title={t('This looks like S-Log. Fix the color?')} description={t('Your camera filmed it gray on purpose, to keep more light and color. This brings the real colors back.')} onClose={onLeave}>
      <div className="space-y-2">
        <Button variant="primary-cta" className="h-12 w-full" onClick={() => onChoose(STANDARD)}>
          <Clapperboard />
          {t('Fix the color')}
        </Button>
        {luts.length > 0 && (
          <div className="pt-3">
            <p className="text-sm font-semibold">{t('Or use one of your LUTs')}</p>
            <div className="mt-2 flex max-h-44 flex-col gap-1 overflow-y-auto">
              {luts.map((lut) => (
                <Button key={lut.id} variant="secondary-cta" className="h-10 w-full shrink-0 justify-start" onClick={() => onChoose(toLookId(lut))}>
                  <span className="truncate">{lut.name}</span>
                </Button>
              ))}
            </div>
          </div>
        )}
        <Button variant="secondary-cta" className="h-11 w-full" onClick={onAddLut}>
          <FileUp />
          {t('Add my own LUT')}
        </Button>
        <Button variant="ghost" className="h-11 w-full" onClick={onLeave}>
          {t('Leave it gray')}
        </Button>
      </div>
      <p className="mt-3 text-sm text-slate-600 dark:text-slate-400">{t('You can change it later in Look, Camera.')}</p>
    </EditorDialog>
  );
};

export default LogDialog;
