import type { ReactNode } from 'react';
import { ArrowLeft, Columns2, Crop, Eye, ImagePlus, Redo2, RotateCcw, Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SITE_URL } from '@/lib/constants';

interface EditorToolbarProps {
  /** Null while no photo is open, which hides the editing buttons. */
  photoName: string | null;
  isOpening: boolean;
  canUndo: boolean;
  canRedo: boolean;
  canReset: boolean;
  isComparing: boolean;
  isShowingOriginal: boolean;
  isCropping: boolean;
  onOpen: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onReset: () => void;
  onCrop: () => void;
  onToggleCompare: () => void;
  onShowOriginal: (isShowing: boolean) => void;
  exportButton: ReactNode;
}

const EditorToolbar = ({
  photoName,
  isOpening,
  canUndo,
  canRedo,
  canReset,
  isComparing,
  isShowingOriginal,
  isCropping,
  onOpen,
  onUndo,
  onRedo,
  onReset,
  onCrop,
  onToggleCompare,
  onShowOriginal,
  exportButton,
}: EditorToolbarProps) => {
  const hideOriginal = () => onShowOriginal(false);

  return (
    <header className="flex h-14 shrink-0 items-center gap-1 border-b border-slate-200 px-2 dark:border-slate-800 lg:gap-2 lg:px-4">
      <Button asChild variant="ghost" size="icon" className="shrink-0">
        <a href={SITE_URL} data-astro-reload aria-label="Exit editor" title="Exit editor">
          <ArrowLeft />
        </a>
      </Button>
      <h1 className="sr-only">Photo Editor</h1>
      <p className="hidden min-w-0 flex-1 truncate text-sm text-slate-600 dark:text-slate-300 lg:block">
        {photoName ?? 'Photo Editor'}
      </p>

      {photoName !== null && (
        <>
          <Button
            variant="ghost"
            size="icon"
            onClick={onUndo}
            disabled={!canUndo || isCropping}
            aria-label="Undo"
            title="Undo"
          >
            <Undo2 />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={onRedo}
            disabled={!canRedo || isCropping}
            aria-label="Redo"
            title="Redo"
          >
            <Redo2 />
          </Button>
          {/* Phones reach this from the tabs below the photo. */}
          <Button
            variant={isCropping ? 'primary-cta' : 'ghost'}
            className="hidden lg:inline-flex lg:px-3"
            aria-pressed={isCropping}
            title="Crop, rotate and straighten"
            onClick={onCrop}
          >
            <Crop />
            Crop
          </Button>
          <Button
            variant={isComparing ? 'primary-cta' : 'ghost'}
            className="w-9 px-0 lg:w-auto lg:px-3"
            aria-label="Compare"
            aria-pressed={isComparing}
            title="Compare before and after"
            onClick={onToggleCompare}
            disabled={isCropping}
          >
            <Columns2 />
            <span className="hidden lg:inline">Compare</span>
          </Button>
          <Button
            variant={isShowingOriginal ? 'primary-cta' : 'ghost'}
            size="icon"
            className="touch-none select-none"
            aria-label="Hold to see original"
            aria-pressed={isShowingOriginal}
            title="Hold to see original"
            disabled={isCropping}
            onPointerDown={() => onShowOriginal(true)}
            onPointerUp={hideOriginal}
            onPointerLeave={hideOriginal}
            onPointerCancel={hideOriginal}
            onKeyDown={(event) => {
              if (event.key === ' ' || event.key === 'Enter') {
                onShowOriginal(true);
              }
            }}
            onKeyUp={hideOriginal}
            onBlur={hideOriginal}
            onContextMenu={(event) => event.preventDefault()}
          >
            <Eye />
          </Button>
          <Button
            variant="ghost"
            className="w-9 px-0 lg:w-auto lg:px-3"
            onClick={onReset}
            disabled={!canReset || isCropping}
            aria-label="Reset"
            title="Reset all edits"
          >
            <RotateCcw />
            <span className="hidden lg:inline">Reset</span>
          </Button>
        </>
      )}

      <div className="ml-auto flex gap-1 lg:ml-2 lg:gap-2">
        <Button
          variant={photoName === null ? 'primary-cta' : 'secondary-cta'}
          className={photoName === null ? undefined : 'w-9 px-0 lg:w-auto lg:px-4'}
          onClick={onOpen}
          loading={isOpening}
          aria-label="Open photos"
          title="Open one or more photos"
        >
          <ImagePlus />
          <span className={photoName === null ? undefined : 'hidden lg:inline'}>Open photos</span>
        </Button>
        {exportButton}
      </div>
    </header>
  );
};

export default EditorToolbar;
