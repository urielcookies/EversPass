import EditorDialog from '@/components/Editor/EditorDialog';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { setPreview } from '@/lib/videoEditor/lightPreview';

interface ClosedDialogProps {
  onReport: () => void;
  onClose: () => void;
}

/** The page closed by itself the last time, which mostly happens when a device runs out of memory. */
const ClosedDialog = ({ onReport, onClose }: ClosedDialogProps) => {
  const { t } = usePageText();
  return (
    <EditorDialog title={t('EversPass closed by itself')} description={t('Your video is saved. Heavy clips can be too much for some devices.')} onClose={onClose}>
      <Button
        variant="primary-cta"
        className="h-11 w-full"
        onClick={() => {
          setPreview('light');
          onClose();
        }}
      >
        {t('Play lighter copies from now on')}
      </Button>
      <p className="text-sm text-slate-600 dark:text-slate-400">{t('The preview looks a little softer. Your finished video stays as sharp as always.')}</p>
      <Button variant="secondary-cta" className="h-11 w-full" onClick={onClose}>
        {t('Go on as before')}
      </Button>
      <Button variant="ghost" className="h-11 w-full" onClick={onReport}>
        {t('Report a problem')}
      </Button>
    </EditorDialog>
  );
};

export default ClosedDialog;
