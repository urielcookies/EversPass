import { Fragment } from 'react';
import type { LucideIcon } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { usePageText } from '@/i18n/usePageText';
import { cn } from '@/lib/utils';

export interface MenuAction {
  label: string;
  icon: LucideIcon;
  onSelect: () => void;
  /** Its key, or the one that goes with Command or Control. */
  shortcut?: { key: string; hasCommand?: boolean };
  isDisabled?: boolean;
  isRed?: boolean;
}

interface ClipMenuProps {
  /** Where someone clicked, on the screen. */
  x: number;
  y: number;
  /** What belongs together, with a line between the groups. */
  groups: MenuAction[][];
  onClose: () => void;
}

const isApple = (): boolean => /Mac|iPhone|iPad/.test(navigator.platform);
const showShortcut = ({ key, hasCommand }: NonNullable<MenuAction['shortcut']>): string => (hasCommand ? (isApple() ? `⌘${key}` : `Ctrl+${key}`) : key);

/** What someone can do with the thing they right clicked, or held their finger on. */
const ClipMenu = ({ x, y, groups, onClose }: ClipMenuProps) => {
  const { t } = usePageText();
  const filled = groups.filter(({ length }) => length > 0);
  return (
    <DropdownMenu open modal={false} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DropdownMenuTrigger asChild>
        <span aria-hidden aria-label={t('Options')} className="pointer-events-none fixed h-0 w-0" style={{ left: x, top: y }} />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        collisionPadding={8}
        className="z-[80] min-w-52"
        // Lifting the finger that opened it gives the clip the focus, which would close it again
        onFocusOutside={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        {filled.map((actions, index) => (
          <Fragment key={actions[0].label}>
            {index > 0 && <DropdownMenuSeparator />}
            {actions.map(({ label, icon: Icon, onSelect, shortcut, isDisabled, isRed }) => (
              <DropdownMenuItem
                key={label}
                disabled={isDisabled}
                onSelect={onSelect}
                className={cn('cursor-pointer gap-2.5 [@media(pointer:coarse)]:py-2.5', isRed && 'text-red-700 focus:text-red-700 dark:text-red-400 dark:focus:text-red-400')}
              >
                <Icon aria-hidden />
                {t(label)}
                {shortcut && <DropdownMenuShortcut className="pl-6 tracking-normal [@media(hover:none)]:hidden">{showShortcut(shortcut)}</DropdownMenuShortcut>}
              </DropdownMenuItem>
            ))}
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

export default ClipMenu;
