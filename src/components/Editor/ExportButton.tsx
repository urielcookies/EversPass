import { useState } from 'react';
import { Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { downloadBlob, getEditedName } from '@/lib/editor/download';
import { exportPhoto } from '@/lib/editor/exportImage';
import type { Edits } from '@/lib/editor/types';

interface ExportButtonProps {
  file: Blob;
  name: string;
  edits: Edits;
  isDisabled: boolean;
  onMessage: (message: string | null) => void;
}

const ExportButton = ({ file, name, edits, isDisabled, onMessage }: ExportButtonProps) => {
  const { t } = usePageText('editor');
  const [isExporting, setIsExporting] = useState(false);

  const handleExport = async () => {
    setIsExporting(true);
    onMessage(null);
    try {
      const result = await exportPhoto(file, edits);
      downloadBlob(result.blob, getEditedName(name));
      if (result.wasDownscaled) {
        onMessage(
          t('This photo was too large for this device at full size, so it was saved at {width} × {height}.', {
            width: result.width,
            height: result.height,
          }),
        );
      }
    } catch (error) {
      onMessage(error instanceof Error ? error.message : 'The photo could not be exported.');
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <Button
      variant="primary-cta"
      className="shrink-0 px-3 max-[389px]:w-9 max-[389px]:px-0 lg:px-4"
      onClick={handleExport}
      loading={isExporting}
      disabled={isDisabled}
      aria-label={t('Download')}
      title={t('Download')}
    >
      <Download />
      <span className="max-[389px]:hidden">{t('Download')}</span>
    </Button>
  );
};

export default ExportButton;
