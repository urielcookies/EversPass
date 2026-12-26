import { usePageText } from '@/i18n/usePageText';
import { openReport, type ReportOptions } from '@/lib/report/openReport';
import { cn } from '@/lib/utils';

/** Quiet on purpose. Most people never need it, and the ones who do will look for it. */
const ReportLink = ({ area, kind, className }: ReportOptions & { className?: string }) => {
  const { t } = usePageText();
  return (
    <button
      type="button"
      onClick={() => openReport({ area, kind })}
      className={cn('rounded font-semibold underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500', className)}
    >
      {t('Report a problem')}
    </button>
  );
};

export default ReportLink;
