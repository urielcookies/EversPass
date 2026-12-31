import { ChevronDown, Download, FolderInput, FolderPlus, Heart, HeartOff, Send, Star, Trash2, WandSparkles, type LucideIcon } from 'lucide-react';
import { DownloadChoices } from '@/components/Editor/ExportButton';
import type { FolderActions } from '@/components/Editor/FolderMenu';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useOffline } from '@/hooks/useOffline';
import { usePageText } from '@/i18n/usePageText';
import { MAX_RATING } from '@/lib/editor/library';
import type { EditorProject, PhotoDetails } from '@/lib/editor/storage';
import { cn } from '@/lib/utils';

export interface PhotoActionsProps extends FolderActions {
  /** The photos being shown. */
  projects: EditorProject[];
  openId: string | null;
  isDisabled: boolean;
  /** Null while not selecting. */
  selectedIds: ReadonlySet<string> | null;
  onSelectedChange: (ids: ReadonlySet<string> | null) => void;
  onRemove: (projects: EditorProject[]) => void;
  /** Missing while no photo is open, since there is no look to copy. */
  onApplyLook?: (projects: EditorProject[]) => void;
  /** Sets the light and color of each photo by looking at it. */
  onAuto: (projects: EditorProject[]) => void;
  onDownload: (projects: EditorProject[]) => void;
  onSend: (projects: EditorProject[]) => void;
  onDetailsChange: (projects: EditorProject[], details: PhotoDetails) => void;
  onMove: (projects: EditorProject[], folderId: string | undefined) => void;
}

interface Props extends PhotoActionsProps {
  /** Beside an open photo, above the list, or as icons at the bottom of a phone. */
  layout?: 'strip' | 'list' | 'bar';
}

interface ActionLabelProps {
  icon: LucideIcon;
  label: string;
  isBar: boolean;
}

const ActionLabel = ({ icon: Icon, label, isBar }: ActionLabelProps) => {
  if (!isBar) {
    return label;
  }
  return (
    <>
      <Icon className="h-5 w-5" strokeWidth={1.75} aria-hidden />
      <span className="max-w-full truncate">{label}</span>
    </>
  );
};

const menuItemClass = 'min-h-10 gap-2.5 px-2.5 sm:min-h-9';

const actionClass =
  'shrink-0 rounded-md text-sm font-medium text-slate-700 disabled:pointer-events-none disabled:opacity-40 dark:text-slate-200';

/** Everything that can be done to many saved photos at once. */
const PhotoActions = ({
  projects,
  openId,
  isDisabled,
  selectedIds,
  onSelectedChange,
  onRemove,
  onApplyLook,
  onAuto,
  onDownload,
  onSend,
  onDetailsChange,
  onMove,
  folders,
  onCreateFolder,
  layout = 'strip',
}: Props) => {
  const { t } = usePageText('editor');
  const isAway = useOffline();
  const isBar = layout === 'bar';
  const isLarge = layout !== 'strip';
  const isSelecting = selectedIds !== null;
  const targets = isSelecting ? projects.filter(({ id }) => selectedIds.has(id)) : projects;
  const others = targets.filter(({ id }) => id !== openId);
  const isOne = projects.length === 1;
  const isEmpty = targets.length === 0;
  // Next to an open photo there is only room for these once photos are being picked.
  const isCollapsed = !isLarge && !isSelecting;
  const areAllSelected = isSelecting && targets.length === projects.length;
  const className = cn(
    actionClass,
    layout === 'list' &&
      'h-9 border border-slate-300 px-3 hover:border-slate-400 dark:border-slate-700 dark:hover:border-slate-500',
    layout === 'strip' && 'h-9 px-2.5 hover:bg-slate-100 dark:hover:bg-slate-800',
    isBar &&
      'flex h-14 min-w-0 flex-1 flex-col items-center justify-center gap-1 text-[0.6875rem] active:bg-slate-100 dark:active:bg-slate-800',
  );
  const menuClassName = cn(className, !isBar && 'inline-flex items-center gap-1.5');

  const getSendLabel = (): string => {
    if (isOne) {
      return 'Send to album';
    }
    if (isSelecting) {
      return 'Send';
    }
    return 'Send all to album';
  };

  return (
    <>
      {isSelecting && !isLarge && (
        <button
          type="button"
          className={className}
          onClick={() => onSelectedChange(new Set(areAllSelected ? [] : projects.map(({ id }) => id)))}
        >
          {t(areAllSelected ? 'Select none' : 'Select all')}
        </button>
      )}
      {onApplyLook && !isOne && !isCollapsed && (
        <button
          type="button"
          className={className}
          disabled={isDisabled || others.length === 0}
          title={t("Copy this photo's light and color to the others. Crops stay as they are.")}
          onClick={() => onApplyLook(others)}
        >
          {t('Apply look')}
        </button>
      )}
      {isSelecting && (
        <button
          type="button"
          className={className}
          disabled={isDisabled || isEmpty}
          title={t('Sets the light and color of each photo by looking at it.')}
          onClick={() => onAuto(targets)}
        >
          <ActionLabel icon={WandSparkles} label={t('Auto')} isBar={isBar} />
        </button>
      )}
      {(!isOne || isLarge) && !isCollapsed && (
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger disabled={isDisabled || isEmpty} className={menuClassName}>
            <ActionLabel icon={Download} label={t(isSelecting || isOne ? 'Download' : 'Download all')} isBar={isBar} />
            {/* Phones have just enough room for this and the next button side by side. */}
            {!isBar && <ChevronDown className="h-4 w-4 opacity-60 max-sm:hidden" />}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" collisionPadding={16} className="w-64">
            <DownloadChoices />
            <DropdownMenuItem
              className="min-h-11 justify-center bg-sky-600 font-semibold text-white focus:bg-sky-700 focus:text-white"
              onSelect={() => onDownload(targets)}
            >
              <Download />
              {t(targets.length === 1 ? 'Download 1 photo' : 'Download {count} photos', { count: targets.length })}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {!isCollapsed && (
        <button
          type="button"
          aria-disabled={isAway || undefined}
          className={cn(className, isAway && 'opacity-50')}
          disabled={isDisabled || isEmpty}
          title={t('Add these photos to one of your albums')}
          onClick={() => onSend(targets)}
        >
          <ActionLabel icon={Send} label={t(isBar ? 'Send' : getSendLabel())} isBar={isBar} />
        </button>
      )}
      {isSelecting && (
        <>
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger
              disabled={isDisabled || isEmpty}
              className={menuClassName}
            >
              <ActionLabel icon={Star} label={t('Rate')} isBar={isBar} />
              {!isBar && <ChevronDown className="h-4 w-4 opacity-60" />}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" collisionPadding={16} className="w-56">
              <DropdownMenuItem className={menuItemClass} onSelect={() => onDetailsChange(targets, { isFavorite: true })}>
                <Heart strokeWidth={1.75} />
                {t('Add to favorites')}
              </DropdownMenuItem>
              <DropdownMenuItem className={menuItemClass} onSelect={() => onDetailsChange(targets, { isFavorite: false })}>
                <HeartOff strokeWidth={1.75} />
                {t('Not a favorite')}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              {Array.from({ length: MAX_RATING }, (_, index) => MAX_RATING - index).map((rating) => (
                <DropdownMenuItem
                  key={rating}
                  aria-label={t(rating === 1 ? '1 star' : '{count} stars', { count: rating })}
                  className={cn(menuItemClass, 'gap-0.5 text-amber-500 focus:text-amber-500 dark:text-amber-300 dark:focus:text-amber-300')}
                  onSelect={() => onDetailsChange(targets, { rating })}
                >
                  {Array.from({ length: rating }, (_, star) => (
                    <Star key={star} className="fill-current" />
                  ))}
                </DropdownMenuItem>
              ))}
              <DropdownMenuItem className={menuItemClass} onSelect={() => onDetailsChange(targets, { rating: 0 })}>
                {t('No stars')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger
              disabled={isDisabled || isEmpty}
              className={menuClassName}
            >
              <ActionLabel icon={FolderInput} label={t('Move')} isBar={isBar} />
              {!isBar && <ChevronDown className="h-4 w-4 opacity-60" />}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" collisionPadding={16} className="w-56">
              {folders.map(({ id, name }) => (
                <DropdownMenuItem key={id} className={menuItemClass} onSelect={() => onMove(targets, id)}>
                  <span className="truncate">{name}</span>
                </DropdownMenuItem>
              ))}
              {folders.length > 0 && (
                <DropdownMenuItem className={menuItemClass} onSelect={() => onMove(targets, undefined)}>
                  {t('No folder')}
                </DropdownMenuItem>
              )}
              {folders.length > 0 && <DropdownMenuSeparator />}
              <DropdownMenuItem className={menuItemClass} onSelect={() => onCreateFolder(targets)}>
                <FolderPlus strokeWidth={1.75} />
                {t('New folder')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      )}
      {isSelecting && (
        <button
          type="button"
          className={className}
          disabled={isDisabled || isEmpty}
          onClick={() => onRemove(targets)}
        >
          <ActionLabel icon={Trash2} label={t('Remove')} isBar={isBar} />
        </button>
      )}
      {!isBar && (!isOne || isLarge || isSelecting) && (
        <button
          type="button"
          // First on phones, where the row can be wider than the screen.
          className={cn(className, isSelecting && !isLarge && 'max-lg:order-first')}
          aria-pressed={isSelecting}
          onClick={() => onSelectedChange(isSelecting ? null : new Set())}
        >
          {t(isSelecting ? 'Cancel' : 'Select')}
        </button>
      )}
    </>
  );
};

export default PhotoActions;
