import { useEffect, useRef } from 'react';
import ReportLink from '@/components/Report/ReportLink';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import type { Area } from '@/lib/report/places';

interface LoadFailedProps {
  message: string;
  onRetry: () => void;
  /** Which part of the app it is, to report it. */
  area?: Area;
}

/** Stays on the page with a way to go on, and goes on by itself when the internet is back. */
const LoadFailed = ({ message, onRetry, area }: LoadFailedProps) => {
  const { t } = usePageText();
  const retryRef = useRef(onRetry);
  retryRef.current = onRetry;

  useEffect(() => {
    const handleOnline = () => retryRef.current();
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, []);

  return (
    <div className="px-4 pb-20 pt-36 text-center text-slate-600 dark:text-slate-400">
      <p role="alert">{t(message)}</p>
      <Button variant="secondary-cta" className="mt-5" onClick={onRetry}>
        {t('Try again')}
      </Button>
      <p className="mt-4 text-sm">
        <ReportLink area={area} kind={area === 'albums' ? 'load' : undefined} />
      </p>
    </div>
  );
};

export default LoadFailed;
