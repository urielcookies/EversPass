import type { ReactNode } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { usePageText } from '@/i18n/usePageText';

interface EditorDialogProps {
  title: string;
  description: string;
  onClose: () => void;
  /** Off while something is being made, so a stray tap doesn't stop it. */
  canClose?: boolean;
  children: ReactNode;
}

/** The shared dialog opens underneath the editor, which covers the whole site. */
const EditorDialog = ({ title, description, onClose, canClose = true, children }: EditorDialogProps) => {
  const { t } = usePageText('editor');
  return (
  <DialogPrimitive.Root open onOpenChange={(isOpen) => !isOpen && canClose && onClose()}>
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-[70] bg-black/70" />
      <DialogPrimitive.Content
        // Focus starts on the dialog, so the close button doesn't look selected.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement).focus();
        }}
        className="fixed left-1/2 top-1/2 z-[70] max-h-[90dvh] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 space-y-4 overflow-y-auto rounded-lg border border-slate-200 bg-white p-5 text-slate-900 dark:border-slate-800 focus:outline-none dark:bg-slate-900 dark:text-slate-100"
      >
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
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>
  );
};

export default EditorDialog;
