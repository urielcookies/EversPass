import { Grid3x3, Image as ImageIcon } from 'lucide-react';
import { usePageText } from '@/i18n/usePageText';
import { cn } from '@/lib/utils';

interface PhotoViewTabsProps {
  oneView: boolean;
  setOneView: (view: boolean) => void;
}

/** Stays below the album's name while scrolling. */
const PhotoViewTabs = ({ oneView, setOneView }: PhotoViewTabsProps) => {
  const { t } = usePageText();
  const tabs = [
    { label: t('Grid View'), Icon: Grid3x3, isActive: !oneView, onClick: () => setOneView(false) },
    { label: t('Single View'), Icon: ImageIcon, isActive: oneView, onClick: () => setOneView(true) },
  ];

  return (
    <div className="sticky top-14 z-30 flex border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950">
      {tabs.map(({ label, Icon, isActive, onClick }) => (
        <button
          key={label}
          type="button"
          onClick={onClick}
          aria-pressed={isActive}
          aria-label={label}
          className={cn(
            '-mb-px flex h-12 flex-1 items-center justify-center border-b-2 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500',
            isActive
              ? 'border-sky-600 text-sky-700 dark:border-sky-300 dark:text-sky-300'
              : 'border-transparent text-slate-500 dark:text-slate-400',
          )}
        >
          <Icon className="h-[22px] w-[22px]" />
        </button>
      ))}
    </div>
  );
};

export default PhotoViewTabs;
