import EditorDialog from '@/components/Editor/EditorDialog';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { formatBytes } from './formatBytes';

interface SpaceDialogProps {
  needed: number;
  free: number;
  onAdd: () => void;
  onClose: () => void;
}

/** Said before gigabytes are copied, and not after. */
const SpaceDialog = ({ needed, free, onAdd, onClose }: SpaceDialogProps) => {
  const { t } = usePageText();
  return (
    <EditorDialog
      title={t("These clips don't fit on this device")}
      description={t('They need {needed}, and this browser has room for about {free}.', { needed: formatBytes(needed), free: formatBytes(free) })}
      onClose={onClose}
    >
      <p className="text-sm">{t('Choose fewer clips, delete an old video here, or free up space on your device.')}</p>
      <Button variant="primary-cta" className="h-11 w-full" onClick={onClose}>
        {t('Got it')}
      </Button>
      <Button variant="ghost" className="h-11 w-full" onClick={onAdd}>
        {t("Add them anyway. They won't be here after I leave")}
      </Button>
    </EditorDialog>
  );
};

export default SpaceDialog;
