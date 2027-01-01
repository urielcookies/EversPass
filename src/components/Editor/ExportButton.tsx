import { useState } from 'react';
import { useStore } from '@nanostores/react';
import { ChevronDown, Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { usePageText, type Translate } from '@/i18n/usePageText';
import {
  $downloadSettings,
  changeDownloadSettings,
  downloadBlob,
  getEditedName,
  type DownloadSettings,
} from '@/lib/editor/download';
import { exportDownload } from '@/lib/editor/exportImage';
import type { Edits } from '@/lib/editor/types';

interface ExportButtonProps {
  file: Blob;
  name: string;
  edits: Edits;
  /** For photos that don't say themselves. */
  takenAt?: number | null;
  isDisabled: boolean;
  onMessage: (message: string | null) => void;
}

interface Choice<Key extends keyof DownloadSettings> {
  value: DownloadSettings[Key];
  label: string;
  detail: string;
}

const SIZE_CHOICES: Choice<'size'>[] = [
  { value: 'full', label: 'Full size', detail: 'For printing and keeping' },
  { value: 'large', label: 'Large', detail: '2048 pixels, for sharing' },
  { value: 'social', label: 'Social media', detail: '1080 pixels wide' },
];

const TYPE_CHOICES: Choice<'type'>[] = [
  { value: 'jpeg', label: 'JPEG', detail: 'Smaller file, opens anywhere' },
  { value: 'png', label: 'PNG', detail: 'Much larger file, nothing lost' },
];

const QUALITY_CHOICES: Choice<'quality'>[] = [
  { value: 'high', label: 'High', detail: 'Looks the same on a screen' },
  { value: 'small', label: 'Small', detail: 'Smaller file, for sending' },
];

interface ChoiceListProps<Key extends keyof DownloadSettings> {
  title: string;
  setting: Key;
  choices: Choice<Key>[];
}

const ChoiceList = <Key extends keyof DownloadSettings>({ title, setting, choices }: ChoiceListProps<Key>) => {
  const { t } = usePageText('editor');
  const settings = useStore($downloadSettings);
  return (
    <>
      <DropdownMenuLabel className="pb-1 text-xs font-medium text-slate-600 dark:text-slate-400">{t(title)}</DropdownMenuLabel>
      <DropdownMenuRadioGroup value={settings[setting]} aria-label={t(title)}>
        {choices.map(({ value, label, detail }) => (
          <DropdownMenuRadioItem
            key={value}
            value={value}
            className="min-h-11 flex-col items-start justify-center gap-0 [&>span:first-child]:top-1/2 [&>span:first-child]:-translate-y-1/2"
            onSelect={(event) => {
              // Stays open, so the size and the file type can be picked together.
              event.preventDefault();
              changeDownloadSettings({ [setting]: value });
            }}
          >
            <span className="font-medium">{t(label)}</span>
            <span className="text-xs text-slate-600 dark:text-slate-400">{t(detail)}</span>
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </>
  );
};

/** The size, file type and quality of downloads, for inside a menu. */
export const DownloadChoices = () => {
  const { t } = usePageText('editor');
  const { type } = useStore($downloadSettings);
  return (
    <>
      <ChoiceList title="Size" setting="size" choices={SIZE_CHOICES} />
      <ChoiceList title="File type" setting="type" choices={TYPE_CHOICES} />
      {type === 'jpeg' && <ChoiceList title="JPEG quality" setting="quality" choices={QUALITY_CHOICES} />}
      <p className="max-w-60 px-2 pb-2 pt-1.5 text-xs text-slate-600 dark:text-slate-400">
        {t('Keeps the date and camera, never the location.')}
      </p>
    </>
  );
};

export const downloadPhoto = async ({ file, name, edits, takenAt, onMessage }: Omit<ExportButtonProps, 'isDisabled'>, t: Translate): Promise<void> => {
  onMessage(null);
  try {
    const settings = $downloadSettings.get();
    const result = await exportDownload(file, edits, settings, takenAt);
    downloadBlob(result.blob, getEditedName(name, settings.type));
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
  }
};

const ExportButton = ({ isDisabled, ...photo }: ExportButtonProps) => {
  const { t } = usePageText('editor');
  const [isExporting, setIsExporting] = useState(false);

  const handleExport = async () => {
    setIsExporting(true);
    await downloadPhoto(photo, t);
    setIsExporting(false);
  };

  return (
    <div className="flex shrink-0">
      <Button
        variant="primary-cta"
        className="h-10 shrink-0 rounded-r-none px-3 max-[399px]:w-9 max-[399px]:px-0 lg:h-9 lg:px-4"
        onClick={handleExport}
        loading={isExporting}
        disabled={isDisabled}
        aria-label={t('Download')}
        title={t('Download')}
      >
        <Download />
        <span className="max-[399px]:hidden">{t('Download')}</span>
      </Button>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="primary-cta"
            className="h-10 w-7 shrink-0 rounded-l-none lg:h-9 border-l border-white/30 px-0"
            disabled={isDisabled || isExporting}
            aria-label={t('Size and file type')}
            title={t('Size and file type')}
          >
            <ChevronDown />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          collisionPadding={12}
          className="w-64 border-slate-200 bg-white text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
        >
          <DownloadChoices />
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
};

export default ExportButton;
