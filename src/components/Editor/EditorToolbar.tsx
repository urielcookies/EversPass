import type { ReactNode } from 'react';
import { ArrowLeft, Columns2, Download, Ellipsis, Eye, Grid3x3, ImagePlus, Layers2, MessageCircle, Redo2, RotateCcw, Send, Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useOffline } from '@/hooks/useOffline';
import { usePageText } from '@/i18n/usePageText';
import { cn } from '@/lib/utils';
import { holdToSee } from './holdToSee';
import { GridChoices } from './PhotoGrid';

const menuClass = 'min-w-48 border-slate-200 bg-white text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100';
/** Large enough for a thumb on phones and tablets. */
const iconClass = 'h-10 w-10 shrink-0 lg:h-9 lg:w-9';

interface EditorToolbarProps {
  photoName: string;
  /** The album it came from, which the edited photo goes back to. */
  albumName?: string;
  isOpening: boolean;
  canUndo: boolean;
  canRedo: boolean;
  canReset: boolean;
  canSend: boolean;
  isComparing: boolean;
  isShowingOriginal: boolean;
  isCropping: boolean;
  onOpen: () => void;
  /** Goes back from the open photo to all of them. */
  onShowAll: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onReset: () => void;
  onSend: () => void;
  onDownload: () => void;
  onShowVersions: () => void;
  /** Set once the photo has more than one. */
  versionNumber: number | null;
  onToggleCompare: () => void;
  onShowOriginal: (isShowing: boolean) => void;
  exportButton: ReactNode;
  /** Only for people who saved a key for it. */
  chat: { isOpen: boolean; onToggle: () => void } | null;
  /** The AI is working, so nothing here can be pressed. */
  isLocked: boolean;
}

const EditorToolbar = ({
  photoName,
  albumName,
  isOpening,
  canUndo,
  canRedo,
  canReset,
  canSend,
  isComparing,
  isShowingOriginal,
  isCropping,
  onOpen,
  onShowAll,
  onUndo,
  onRedo,
  onReset,
  onSend,
  onDownload,
  onShowVersions,
  versionNumber,
  onToggleCompare,
  onShowOriginal,
  exportButton,
  chat,
  isLocked,
}: EditorToolbarProps) => {
  const { t } = usePageText('editor');
  const isAway = useOffline();
  const versionName = versionNumber === null ? t('Versions') : t('Version {number}', { number: versionNumber });
  const sendLabel = t(albumName === undefined ? 'Send to album' : 'Save to album');

  return (
    <header
      inert={isLocked}
      className={cn(
        'flex h-14 shrink-0 items-center gap-0.5 px-2 lg:gap-1 lg:px-3',
        // One more icon only fits on phones when all of them get a little narrower.
        chat && 'max-lg:gap-0 max-lg:[&>*]:min-w-0 max-lg:[&>*]:shrink max-lg:[&>div:first-child>button]:min-w-0 max-lg:[&>div:first-child>button]:shrink max-lg:[&>div:last-child]:shrink-0',
        isLocked && 'opacity-60 [&>div:last-child]:invisible',
      )}
    >
      <div className="flex min-w-0 items-center gap-1 lg:flex-1">
        <Button
          variant="ghost"
          size="icon"
          className={iconClass}
          onClick={onShowAll}
          disabled={isOpening}
          aria-label={t('All photos')}
          title={t('All photos')}
        >
          <ArrowLeft />
        </Button>
        <p className="hidden min-w-0 truncate text-sm text-slate-700 dark:text-slate-300 lg:block">{photoName}</p>
      </div>

      <Button
        variant="ghost"
        size="icon"
        className={iconClass}
        onClick={onUndo}
        disabled={!canUndo || isCropping}
        aria-label={t('Undo')}
        title={t('Undo')}
      >
        <Undo2 />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className={iconClass}
        onClick={onRedo}
        disabled={!canRedo || isCropping}
        aria-label={t('Redo')}
        title={t('Redo')}
      >
        <Redo2 />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className={cn(iconClass, 'max-sm:hidden')}
        onClick={onReset}
        disabled={!canReset || isCropping}
        aria-label={t('Reset all edits')}
        title={t('Reset all edits')}
      >
        <RotateCcw />
      </Button>
      <Button
        variant={isComparing ? 'primary-cta' : 'ghost'}
        size="icon"
        className={iconClass}
        aria-label={t('Compare')}
        aria-pressed={isComparing}
        title={t('Compare before and after')}
        onClick={onToggleCompare}
        disabled={isCropping}
      >
        <Columns2 />
      </Button>
      <Button
        variant={isShowingOriginal ? 'primary-cta' : 'ghost'}
        size="icon"
        className={cn(iconClass, 'touch-none select-none')}
        aria-label={t('Hold to see original')}
        aria-pressed={isShowingOriginal}
        title={t('Hold to see original')}
        disabled={isCropping}
        {...holdToSee(onShowOriginal)}
      >
        <Eye />
      </Button>
      {chat && (
        <Button
          variant="ghost"
          size="icon"
          data-chat-button
          className={cn(iconClass, chat.isOpen && 'bg-slate-200 dark:bg-slate-800')}
          aria-label={t('Ask AI')}
          aria-expanded={chat.isOpen}
          title={t('Ask AI')}
          disabled={isCropping}
          onClick={chat.onToggle}
        >
          <MessageCircle />
        </Button>
      )}
      {/* Smaller screens have it behind the three dots. */}
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="hidden lg:inline-flex" aria-label={t('Grid')} title={t('Grid')} disabled={isCropping}>
            <Grid3x3 />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent className={cn(menuClass, 'max-lg:hidden')}>
          <GridChoices />
        </DropdownMenuContent>
      </DropdownMenu>

      <div className="ml-auto flex items-center justify-end gap-1 lg:ml-0 lg:flex-1 lg:gap-2">
        <Button
          variant="ghost"
          className="hidden px-3 lg:inline-flex"
          disabled={!canSend}
          title={t('Try different edits on the same photo')}
          onClick={onShowVersions}
        >
          <Layers2 />
          {versionName}
        </Button>
        <Button
          variant="ghost"
          aria-disabled={isAway || undefined}
          className={cn('hidden px-3 lg:inline-flex', isAway && 'opacity-50')}
          disabled={!canSend}
          title={albumName === undefined ? t('Add this photo to one of your albums') : t('Add the edited photo to {name}', { name: albumName })}
          onClick={onSend}
        >
          <Send />
          {sendLabel}
        </Button>
        {albumName !== undefined && (
          <Button variant="primary-cta" className="h-10 shrink-0 px-3 lg:hidden" disabled={!canSend} aria-label={sendLabel} title={sendLabel} onClick={onSend}>
            {t('Save')}
          </Button>
        )}
        {/* Larger screens have these in the photo row and the panel. */}
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="h-10 w-10 shrink-0 lg:hidden" aria-label={t('More')} disabled={isCropping}>
              <Ellipsis />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            className={cn(menuClass, 'lg:hidden [&_[role=menuitem]]:h-11')}
          >
            <DropdownMenuItem onSelect={onReset} disabled={!canReset} className="sm:hidden">
              <RotateCcw />
              {t('Reset all edits')}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onOpen} disabled={isOpening}>
              <ImagePlus />
              {t('Open photos')}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onShowVersions} disabled={!canSend}>
              <Layers2 />
              {versionName}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onSend} disabled={!canSend} className={cn(isAway && 'opacity-50')}>
              <Send />
              {sendLabel}
            </DropdownMenuItem>
            {albumName !== undefined && (
              <DropdownMenuItem onSelect={onDownload} disabled={!canSend} className="sm:hidden">
                <Download />
                {t('Download')}
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator className="bg-slate-200 dark:bg-slate-700" />
            <GridChoices />
          </DropdownMenuContent>
        </DropdownMenu>
        {/* Phones only have room for one of the two. */}
        <div className={cn('contents', albumName !== undefined && 'max-sm:hidden')}>{exportButton}</div>
      </div>
    </header>
  );
};

export default EditorToolbar;
