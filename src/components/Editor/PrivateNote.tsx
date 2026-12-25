import { Lock } from 'lucide-react';
import { usePageText } from '@/i18n/usePageText';
import { cn } from '@/lib/utils';

/** Says who can see the photos in the editor, since albums are shared and these aren't. */
const PrivateNote = ({ className }: { className?: string }) => {
  const { t } = usePageText('editor');
  return (
    <span className={cn('flex gap-2 text-left text-sm text-slate-800 dark:text-slate-200', className)}>
      <Lock className="mt-0.5 h-4 w-4 shrink-0 text-sky-700 dark:text-sky-300" strokeWidth={2} aria-hidden />
      <span>
        <strong className="font-semibold">{t('Only you can see these photos.')}</strong>{' '}
        {t('They stay on this device until you send them to an album.')}
      </span>
    </span>
  );
};

export default PrivateNote;
