import { useState } from 'react';
import EditorDialog from '@/components/Editor/EditorDialog';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import type { Clip, Media } from '@/lib/videoEditor/types';
import { ClipChoice } from './MatchCamerasDialog';

interface EvenOutDialogProps {
  clips: readonly Clip[];
  byId: Record<string, Media | undefined>;
  /** The clip someone is looking at. */
  first: Clip | undefined;
  onMatch: (model: Clip) => void;
  onClose: () => void;
}

/** Brings the light of every clip near the one that looks right. */
const EvenOutDialog = ({ clips, byId, first, onMatch, onClose }: EvenOutDialogProps) => {
  const { t } = usePageText();
  const [chosenId, setChosenId] = useState(first?.id ?? null);
  const model = clips.find(({ id }) => id === chosenId);
  return (
    <EditorDialog title={t('Even out clips')} description={t('For clips that are darker, brighter or warmer than the rest.')} onClose={onClose}>
      <ClipChoice label={t('Which clip looks right?')} clips={clips} byId={byId} value={model?.id ?? null} onChoose={setChosenId} />
      <Button
        variant="primary-cta"
        className="h-11 w-full"
        disabled={!model}
        onClick={() => {
          if (model) {
            onMatch(model);
            onClose();
          }
        }}
      >
        {t('Make the others look like this one')}
      </Button>
    </EditorDialog>
  );
};

export default EvenOutDialog;
