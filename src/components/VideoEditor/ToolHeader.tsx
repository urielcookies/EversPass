import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';

interface ToolHeaderProps {
  title: string;
  /** What to do, or how it's going. */
  children: ReactNode;
  canFinish: boolean;
  finishLabel: string;
  onCancel: () => void;
  onFinish: () => void;
}

/** The top of a tool that takes over the bottom of the editor. */
const ToolHeader = ({ title, children, canFinish, finishLabel, onCancel, onFinish }: ToolHeaderProps) => {
  const { t } = usePageText();
  return (
    <div className="flex items-center gap-2">
      <div className="min-w-0 flex-1">
        <h2 className="font-bold leading-tight [font-stretch:112%]">{title}</h2>
        <p className="truncate text-sm text-slate-600 dark:text-slate-400" role="status">
          {children}
        </p>
      </div>
      <Button variant="ghost" className="h-11 px-3.5" onClick={onCancel}>
        {t('Cancel')}
      </Button>
      <Button variant="primary-cta" className="h-11 px-4" disabled={!canFinish} onClick={onFinish}>
        {finishLabel}
      </Button>
    </div>
  );
};

export default ToolHeader;
