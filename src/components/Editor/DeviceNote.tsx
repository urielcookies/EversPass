import { HardDrive } from 'lucide-react';
import ReportLink from '@/components/Report/ReportLink';
import { usePageText } from '@/i18n/usePageText';

interface DeviceNoteProps {
  area: 'photo' | 'video';
  /** How much is used, and how much room is left. */
  usage: string;
  /** How to keep what matters. */
  advice: string;
}

/** Safari deletes what a site keeps when nobody uses it for a week, except from the Home Screen. */
const isForgetful = () => navigator.vendor.startsWith('Apple') && !window.matchMedia('(display-mode: standalone)').matches;

/** The end of both editors' start pages. */
const DeviceNote = ({ area, usage, advice }: DeviceNoteProps) => {
  const { t } = usePageText(area === 'photo' ? 'editor' : undefined);
  return (
    <section data-device-note data-glide="note" className="mt-10 max-w-xl border-t border-slate-200 pt-5 text-sm leading-relaxed text-slate-600 dark:border-slate-800 dark:text-slate-400">
      <h2 className="flex items-center gap-2 font-semibold text-slate-950 dark:text-white">
        <HardDrive className="h-4 w-4 shrink-0" aria-hidden />
        {t('Saved on this device, not in the cloud')}
      </h2>
      {usage && <p className="mt-1.5">{usage}</p>}
      <p className="mt-1.5">
        {advice}
        {isForgetful() && ` ${t("Safari can also delete them if you don't open EversPass for a week.")}`}
      </p>
      <ReportLink area={area} className="mt-3 h-11 text-sky-700 dark:text-sky-300" />
    </section>
  );
};

export default DeviceNote;
