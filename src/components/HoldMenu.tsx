import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { clamp } from 'lodash-es';
import type { LucideIcon } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';

interface HoldMenuItem {
  label: string;
  Icon: LucideIcon;
  onSelect: () => void;
  isDanger?: boolean;
  iconClassName?: string;
}

interface HoldMenuProps {
  /** The picture that was held. A copy of it comes forward. */
  element: Element;
  title?: string;
  items: HoldMenuItem[];
  /** Called once everything is back in place. */
  onClose: () => void;
}

const MOVE_MS = 200;
const LIFT = 1.05;
const EDGE = 12;
const ITEM_HEIGHT = 48;
const TITLE_HEIGHT = 36;

/** Where the picture goes, so all of it and the menu below it fit on the screen. */
const getPlace = ({ left, top, width, height }: DOMRect, menuHeight: number) => {
  const { innerWidth, innerHeight } = window;
  const maxHeight = innerHeight - menuHeight - EDGE * 3;
  const scale = Math.min(LIFT, (innerWidth - EDGE * 2) / width, maxHeight / height);
  const size = { width: width * scale, height: height * scale };
  return {
    ...size,
    scale,
    left: clamp(left + (width - size.width) / 2, EDGE, innerWidth - EDGE - size.width),
    top: clamp(top + (height - size.height) / 2, EDGE, EDGE + maxHeight - size.height),
  };
};

/** The page looks for photos and albums by these, and the copy isn't one of them. */
const copyPicture = (element: Element): Node => {
  const copy = element.cloneNode(true) as Element;
  [copy, ...Array.from(copy.querySelectorAll('*'))].forEach((part) => {
    Array.from(part.attributes)
      .filter(({ name }) => name === 'id' || name.startsWith('data-'))
      .forEach(({ name }) => part.removeAttribute(name));
  });
  return copy;
};

/** Options for a photo or an album, after holding a finger on it. */
const HoldMenu = ({ element, title, items, onClose }: HoldMenuProps) => {
  const [isOpen, setIsOpen] = useState(true);
  const [isLifted, setIsLifted] = useState(false);
  const [from] = useState(() => element.getBoundingClientRect());
  const [place] = useState(() => getPlace(from, items.length * ITEM_HEIGHT + (title ? TITLE_HEIGHT : 0) + 10));
  const copyRef = useRef<HTMLDivElement>(null);
  const chosenRef = useRef<HoldMenuItem | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    copyRef.current?.replaceChildren(copyPicture(element));
    const frame = requestAnimationFrame(() => setIsLifted(true));
    return () => cancelAnimationFrame(frame);
  }, [element]);

  useEffect(() => {
    if (isOpen) {
      return;
    }
    setIsLifted(false);
    const timer = setTimeout(() => {
      onCloseRef.current();
      chosenRef.current?.onSelect();
    }, MOVE_MS);
    return () => clearTimeout(timer);
  }, [isOpen]);

  const isOnLeft = place.left + place.width / 2 <= window.innerWidth / 2;

  return createPortal(
    <>
      <div
        aria-hidden="true"
        className={cn(
          'fixed inset-0 z-50 touch-none bg-slate-950/70 transition-opacity duration-200',
          !isLifted && 'opacity-0',
        )}
      />
      <div
        ref={copyRef}
        inert
        className="pointer-events-none fixed z-50 origin-top-left overflow-hidden rounded-md transition-transform duration-200 ease-out motion-reduce:transition-none"
        style={{
          left: from.left,
          top: from.top,
          width: from.width,
          height: from.height,
          transform: isLifted
            ? `translate(${place.left - from.left}px, ${place.top - from.top}px) scale(${place.scale})`
            : undefined,
        }}
      />
      <DropdownMenu open={isOpen} onOpenChange={setIsOpen} modal={false}>
        <DropdownMenuTrigger asChild>
          <span
            aria-hidden="true"
            className="pointer-events-none fixed"
            style={{ left: place.left, top: place.top, width: place.width, height: place.height }}
          />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align={isOnLeft ? 'start' : 'end'}
          sideOffset={EDGE}
          collisionPadding={EDGE}
          onCloseAutoFocus={(event) => event.preventDefault()}
          className="min-w-56 max-w-[calc(100vw-24px)] select-none"
        >
          {title && <DropdownMenuLabel className="truncate font-medium text-slate-500 dark:text-slate-400">{title}</DropdownMenuLabel>}
          {items.map((item) => (
            <DropdownMenuItem
              key={item.label}
              onSelect={() => {
                chosenRef.current = item;
              }}
              className={cn(
                'h-12 gap-3 px-3 text-base',
                item.isDanger &&
                  'text-red-600 focus:bg-red-50 focus:text-red-700 dark:text-red-300 dark:focus:bg-red-900/40 dark:focus:text-red-200',
              )}
            >
              <item.Icon className={cn('h-5 w-5', item.iconClassName)} aria-hidden="true" />
              {item.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </>,
    document.body,
  );
};

export default HoldMenu;
