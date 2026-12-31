import { useEffect, useRef, useState } from 'react';
import { MoreHorizontal, Plus, Share2 } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { usePageText } from '@/i18n/usePageText';
import { cn } from '@/lib/utils';

export type SortOption = 'newest' | 'oldest' | 'most-liked';

export const SORT_LABELS: Record<SortOption, string> = {
  newest: 'Newest',
  oldest: 'Oldest',
  'most-liked': 'Most Liked',
};

const buttonClasses =
  'inline-flex h-12 items-center justify-center gap-2 whitespace-nowrap rounded-md font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 md:h-11';
const mainClasses = 'bg-sky-600 px-5 text-white hover:bg-sky-700';

interface ActionProps {
  /** Left out for people who can only look, or when there is no space left. */
  onAdd?: () => void;
  onShare: () => void;
}

/** The computer's buttons, on the cover. */
export const CoverActions = ({ onAdd, onShare }: ActionProps) => {
  const { t } = usePageText();
  return (
    <>
      <button type="button" onClick={onShare} className={cn(buttonClasses, 'bg-slate-800/95 px-5 text-white hover:bg-slate-700')}>
        <Share2 className="h-[18px] w-[18px]" aria-hidden="true" />
        {t('Share')}
      </button>
      {onAdd && (
        <button type="button" onClick={onAdd} className={cn(buttonClasses, mainClasses)}>
          <Plus className="h-5 w-5" aria-hidden="true" />
          {t('Add photos')}
        </button>
      )}
    </>
  );
};

/** True while someone scrolls down, so the bar can get out of the way. */
const useIsScrollingDown = (isActive: boolean): boolean => {
  const [isDown, setIsDown] = useState(false);
  const lastY = useRef(0);
  useEffect(() => {
    if (!isActive) {
      setIsDown(false);
      return;
    }
    lastY.current = window.scrollY;
    const handleScroll = () => {
      const change = window.scrollY - lastY.current;
      if (Math.abs(change) > 8) {
        setIsDown(change > 0);
        lastY.current = window.scrollY;
      }
    };
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, [isActive]);
  return isDown;
};

/** The phone's buttons, by the thumb. In the feed they slide away while scrolling down. */
export const BottomActions = ({ onAdd, onShare, isFeed }: ActionProps & { isFeed: boolean }) => {
  const { t } = usePageText();
  const isHidden = useIsScrollingDown(isFeed);
  return (
    <div
      className={cn(
        'pointer-events-none sticky bottom-[var(--tabs-height)] z-30 flex gap-2.5 bg-gradient-to-t from-white from-60% to-transparent px-3.5 pb-[max(0.875rem,var(--safe-bottom))] pt-6 transition-transform duration-300 dark:from-slate-950 md:hidden',
        isHidden && 'translate-y-full',
      )}
      inert={isHidden}
    >
      <button
        type="button"
        onClick={onShare}
        aria-label={t('Share')}
        className={cn(
          buttonClasses,
          'pointer-events-auto',
          onAdd ? 'w-14 bg-slate-200 text-slate-900 dark:bg-slate-800 dark:text-white' : cn(mainClasses, 'flex-1'),
        )}
      >
        <Share2 className="h-5 w-5" aria-hidden="true" />
        {!onAdd && t('Share')}
      </button>
      {onAdd && (
        <button type="button" onClick={onAdd} className={cn(buttonClasses, mainClasses, 'pointer-events-auto flex-1')}>
          <Plus className="h-5 w-5" aria-hidden="true" />
          {t('Add your photos')}
        </button>
      )}
    </div>
  );
};

/** The site's own menu is hidden on phones here, but its buttons still work. */
const clickInSiteMenu = (selector: string) => document.querySelector<HTMLElement>(`#main-nav ${selector}`)?.click();

interface AlbumMenuProps {
  sort: SortOption;
  onSort: (sort: SortOption) => void;
  hasPhotos: boolean;
  onSelect: () => void;
  onDownloadAll: () => void;
}

/** The phone's menu, on the cover. */
export const AlbumMenu = ({ sort, onSort, hasPhotos, onSelect, onDownloadAll }: AlbumMenuProps) => {
  const { lang, t } = usePageText();
  const isSignedIn = document.documentElement.hasAttribute('data-signed-in');
  const itemClasses = 'py-2.5 text-base';
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={t('Options')}
          className="flex h-11 w-11 items-center justify-center rounded-full bg-slate-950/90 ring-1 ring-inset ring-white/25 focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          <MoreHorizontal className="h-6 w-6" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-56">
        {hasPhotos && (
          <>
            <DropdownMenuLabel className="text-slate-500 dark:text-slate-400">{t('Sort by')}</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={sort} onValueChange={(value) => onSort(value as SortOption)}>
              {(Object.keys(SORT_LABELS) as SortOption[]).map((option) => (
                <DropdownMenuRadioItem key={option} value={option} className={cn(itemClasses, 'pl-8')}>
                  {t(SORT_LABELS[option])}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onSelect} className={itemClasses}>{t('Select photos')}</DropdownMenuItem>
            <DropdownMenuItem onSelect={onDownloadAll} className={itemClasses}>{t('Download all')}</DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuItem onSelect={() => clickInSiteMenu('[data-lang-switch]')} className={itemClasses}>
          {lang === 'es' ? 'English' : 'Español'}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => clickInSiteMenu('[data-theme-toggle]')} className={itemClasses}>
          {document.documentElement.classList.contains('dark') ? t('Light mode') : t('Dark mode')}
        </DropdownMenuItem>
        {!isSignedIn && (
          <DropdownMenuItem onSelect={() => clickInSiteMenu('[data-when="signed-out"] button')} className={itemClasses}>
            {t('Login')}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
