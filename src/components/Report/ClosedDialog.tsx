import EditorDialog from '@/components/Editor/EditorDialog';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { forgetSteps } from '@/lib/report/lastSteps';
import type { Area } from '@/lib/report/places';
import { setPreview } from '@/lib/videoEditor/lightPreview';

interface ClosedDialogProps {
  area: Area;
  onReport: () => void;
  onClose: () => void;
}

/** The page closed by itself the last time. It asks once, and no really means no. */
const ClosedDialog = ({ area, onReport, onClose }: ClosedDialogProps) => {
  const { t } = usePageText();
  const isVideo = area === 'video';
  const leave = () => {
    forgetSteps();
    onClose();
  };
  return (
    <EditorDialog
      title={t('EversPass closed by itself')}
      description={isVideo ? t('Your video is saved. Heavy clips can be too much for some devices.') : t('Sorry about that. What you saved is still here.')}
      onClose={leave}
    >
      <Button variant="primary-cta" className="h-11 w-full" onClick={onReport}>
        {t('Tell us what happened')}
      </Button>
      {isVideo && (
        <>
          <Button
            variant="secondary-cta"
            className="h-11 w-full"
            onClick={() => {
              setPreview('light');
              leave();
            }}
          >
            {t('Play lighter copies from now on')}
          </Button>
          <p className="text-sm text-slate-600 dark:text-slate-400">{t('The preview looks a little softer. Your finished video stays as sharp as always.')}</p>
        </>
      )}
      <Button variant="ghost" className="h-11 w-full" onClick={leave}>
        {t('Not now')}
      </Button>
    </EditorDialog>
  );
};

export default ClosedDialog;
