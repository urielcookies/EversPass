import { useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { usePageText } from '@/i18n/usePageText';
import { GLIDE, useSoftly } from '@/lib/motion';
import { prefersLessMotion } from '@/lib/preferences';
import { useKeyboardRoom } from '@/lib/useKeyboardRoom';
import { cn } from '@/lib/utils';

interface EditorDialogProps {
  title: string;
  description: string;
  onClose: () => void;
  /** Off while something is being made, so a stray tap doesn't stop it. */
  canClose?: boolean;
  /** Uses the width of a phone held sideways, for what is laid out in two columns there. */
  isWide?: boolean;
  children: ReactNode;
}

/** Smaller changes, like a line of text, just happen. */
const NOTICEABLE_HEIGHT = 24;
const getBody = () => document.body;

/** Darkens what's behind, and lets go of it softly. */
const Backdrop = () => {
  const ref = useRef<HTMLDivElement>(null);
  useSoftly(ref, { from: { opacity: 0 }, duration: 260, parent: getBody });
  return <DialogPrimitive.Overlay ref={ref} className="fixed inset-0 z-[70] bg-black/70" />;
};

/** Comes up from below on phones, and out of the middle on bigger screens. Grows with what it holds. */
const useWindowMotion = (ref: RefObject<HTMLDivElement | null>) => {
  const isPhone = window.innerWidth < 640;
  useSoftly(ref, {
    from: isPhone ? { opacity: 0, translate: '0 72px' } : { opacity: 0, scale: '0.94' },
    to: isPhone ? { opacity: 0, translate: '0 40px' } : { opacity: 0, scale: '0.97' },
    duration: isPhone ? 420 : 300,
    parent: getBody,
  });
  const heightRef = useRef(0);
  useLayoutEffect(() => {
    const element = ref.current;
    const height = element?.offsetHeight ?? 0;
    const before = heightRef.current;
    heightRef.current = height;
    if (element && before > 0 && Math.abs(height - before) > NOTICEABLE_HEIGHT && !prefersLessMotion()) {
      element.animate(
        [
          { height: `${before}px`, overflow: 'hidden' },
          { height: `${height}px`, overflow: 'hidden' },
        ],
        { duration: 320, easing: GLIDE },
      );
    }
  });
};

/** What is in the window. It only exists while the window does. */
const DialogWindow = ({ isWide, children }: Pick<EditorDialogProps, 'isWide' | 'children'>) => {
  const ref = useRef<HTMLDivElement>(null);
  useWindowMotion(ref);
  const keyboardRoom = useKeyboardRoom();
  return (
    <DialogPrimitive.Content
      ref={ref}
      style={keyboardRoom}
      // Focus starts on the dialog, so the close button doesn't look selected.
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        (event.currentTarget as HTMLElement).focus();
      }}
      className={cn(
        'fixed left-1/2 top-1/2 z-[70] max-h-[90dvh] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 space-y-4 overflow-y-auto rounded-lg border border-slate-200 bg-white p-5 text-slate-900 dark:border-slate-800 focus:outline-none dark:bg-slate-900 dark:text-slate-100',
        isWide && '[@media(max-height:500px)_and_(min-width:640px)]:max-w-3xl [@media(max-height:500px)_and_(min-width:640px)]:space-y-2 [@media(max-height:500px)_and_(min-width:640px)]:p-4',
      )}
    >
      {children}
    </DialogPrimitive.Content>
  );
};

/** The shared dialog opens underneath the editor, which covers the whole site. */
const EditorDialog = ({ title, description, onClose, canClose = true, isWide, children }: EditorDialogProps) => {
  const { t } = usePageText('editor');
  return (
  <DialogPrimitive.Root open onOpenChange={(isOpen) => !isOpen && canClose && onClose()}>
    <DialogPrimitive.Portal>
      <Backdrop />
      <DialogWindow isWide={isWide}>
        <div className="space-y-1 pr-8">
          <DialogPrimitive.Title className="text-lg font-semibold">{title}</DialogPrimitive.Title>
          <DialogPrimitive.Description className="text-sm text-slate-600 dark:text-slate-400">
            {description}
          </DialogPrimitive.Description>
        </div>
        {children}
        {canClose && (
          <DialogPrimitive.Close className="absolute -top-0.5 right-1.5 p-3.5 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white">
            <X className="h-4 w-4" />
            <span className="sr-only">{t('Close')}</span>
          </DialogPrimitive.Close>
        )}
      </DialogWindow>
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>
  );
};

export default EditorDialog;
