import { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import type { EditorProject, PhotoVersion } from '@/lib/editor/storage';
import { cn } from '@/lib/utils';
import EditorDialog from './EditorDialog';
import Thumbnail from './Thumbnail';

interface VersionsDialogProps {
  /** With the latest edits already saved. */
  project: EditorProject;
  isBusy: boolean;
  onAdd: () => void;
  onOpen: (version: PhotoVersion) => void;
  onRemove: (version: PhotoVersion) => void;
  onClose: () => void;
}

const pictureClass = 'h-full w-full object-contain';

const SavedPicture = ({ picture, alt }: { picture: Blob; alt: string }) => {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const next = URL.createObjectURL(picture);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [picture]);
  return <img src={url} alt={alt} draggable={false} className={pictureClass} />;
};

const VersionsDialog = ({ project, isBusy, onAdd, onOpen, onRemove, onClose }: VersionsDialogProps) => {
  const { t } = usePageText('editor');
  const versions = project.versions ?? [];
  const count = Math.max(1, versions.length);

  const renderPicture = (version: PhotoVersion | null, name: string) =>
    version?.picture && version.id !== project.versionId ? (
      <SavedPicture picture={version.picture} alt={name} />
    ) : (
      <Thumbnail project={version && version.id !== project.versionId ? { ...project, ...version.edits } : project} className={pictureClass} />
    );

  const renderCard = (version: PhotoVersion | null, number: number) => {
    const isOpen = version === null || version.id === project.versionId;
    const name = t('Version {number}', { number });
    return (
      <li key={version?.id ?? 'only'} className="relative">
        <button
          type="button"
          aria-pressed={isOpen}
          disabled={isBusy}
          onClick={() => (version && !isOpen ? onOpen(version) : onClose())}
          className="group block w-full text-left focus:outline-none"
        >
          <span
            className={cn(
              'block aspect-square overflow-hidden rounded-md bg-slate-200 p-1.5 ring-offset-2 ring-offset-white group-focus-visible:ring-2 group-focus-visible:ring-slate-500 dark:bg-slate-950 dark:ring-offset-slate-900',
              isOpen && 'ring-2 ring-sky-600 dark:ring-sky-300',
            )}
          >
            {renderPicture(version, name)}
          </span>
          <span className="mt-2 flex h-6 items-center text-sm font-medium">{name}</span>
        </button>
        {version && !isOpen && (
          <button
            type="button"
            disabled={isBusy}
            aria-label={t('Delete {name}', { name })}
            title={t('Delete')}
            onClick={() => onRemove(version)}
            className="absolute -bottom-2 right-0 flex h-10 w-9 items-center justify-center rounded-md text-slate-500 hover:text-slate-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:text-slate-400 dark:hover:text-white"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        )}
      </li>
    );
  };

  return (
    <EditorDialog
      title={t('Versions')}
      description={t('Try different edits on the same photo. Downloads and albums use the version that is open.')}
      onClose={onClose}
    >
      <ul className="grid grid-cols-2 gap-4 p-1 sm:grid-cols-3">
        {versions.length > 0 ? versions.map((version) => renderCard(version, version.number)) : renderCard(null, 1)}
      </ul>
      <Button variant="secondary-cta" className="w-full" disabled={isBusy} onClick={onAdd}>
        <Plus />
        {t(count === 1 ? 'Add a version' : 'Add another version')}
      </Button>
    </EditorDialog>
  );
};

export default VersionsDialog;
