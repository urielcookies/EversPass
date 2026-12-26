import { useState } from 'react';
import EditorDialog from '@/components/Editor/EditorDialog';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import type { MissingFile } from './useProjectMedia';

interface MissingClipsProps {
  files: MissingFile[];
  /** Some of the files that were chosen last weren't the right ones. */
  hasWrongFiles: boolean;
  onAllow: () => Promise<void>;
  onChoose: () => void;
  onClose: () => void;
}

/** Clips whose files the browser can't read right now, and how to get them back. */
const MissingClips = ({ files, hasWrongFiles, onAllow, onChoose, onClose }: MissingClipsProps) => {
  const { t } = usePageText();
  const [isAsking, setIsAsking] = useState(false);
  const needsAccess = files.some(({ reason }) => reason === 'access');
  const shown = needsAccess ? files.filter(({ reason }) => reason === 'access') : files;

  const allow = async () => {
    setIsAsking(true);
    await onAllow();
    setIsAsking(false);
  };

  const title = shown.length === 1 ? t('1 clip needs its file') : t('{count} clips need their files', { count: shown.length });
  return (
    <EditorDialog
      title={needsAccess ? t('Open your clips again') : title}
      description={
        needsAccess
          ? t('This video uses the original files on your computer. Your browser asks before EversPass can read them again.')
          : t('Choose the same files again and everything goes back to its place. Your edits are safe.')
      }
      onClose={onClose}
    >
      {hasWrongFiles && !needsAccess && (
        <p role="alert" className="rounded-md bg-amber-100 px-3 py-2.5 text-sm text-amber-900">
          {t("Some of those weren't the same files. Look for these names.")}
        </p>
      )}
      <ul className="max-h-[40dvh] divide-y divide-slate-200 overflow-y-auto text-sm font-semibold dark:divide-slate-700">
        {shown.map(({ id, name }) => (
          <li key={id} className="truncate py-2.5">
            {name}
          </li>
        ))}
      </ul>
      <Button variant="primary-cta" className="h-11 w-full" disabled={isAsking} onClick={() => (needsAccess ? void allow() : onChoose())}>
        {needsAccess ? t('Open my clips') : t('Choose files')}
      </Button>
    </EditorDialog>
  );
};

export default MissingClips;
