import { useState } from 'react';
import { Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { exportPhoto } from '@/lib/editor/exportImage';
import type { Adjustments } from '@/lib/editor/types';

interface ExportButtonProps {
  file: Blob;
  name: string;
  adjustments: Adjustments;
  onMessage: (message: string | null) => void;
}

const downloadBlob = (blob: Blob, filename: string): void => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  // Safari starts the download after the click returns, so the URL has to outlive it.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
};

const ExportButton = ({ file, name, adjustments, onMessage }: ExportButtonProps) => {
  const [isExporting, setIsExporting] = useState(false);

  const handleExport = async () => {
    setIsExporting(true);
    onMessage(null);
    try {
      const result = await exportPhoto(file, adjustments);
      downloadBlob(result.blob, `${name.replace(/\.[^.]+$/, '')}-edited.jpg`);
      if (result.wasDownscaled) {
        onMessage(
          `This photo was too large for this device at full size, so it was saved at ${result.width} × ${result.height}.`,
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
      className="w-9 px-0 lg:w-auto lg:px-4"
      onClick={handleExport}
      loading={isExporting}
      aria-label="Download"
      title="Download"
    >
      <Download />
      <span className="hidden lg:inline">Download</span>
    </Button>
  );
};

export default ExportButton;
