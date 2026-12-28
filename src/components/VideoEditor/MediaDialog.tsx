import EditorDialog from '@/components/Editor/EditorDialog';
import { usePageText } from '@/i18n/usePageText';
import MediaList, { type MediaListProps } from './MediaPanel';

interface MediaDialogProps extends Omit<MediaListProps, 'onDrag'> {
  onClose: () => void;
}

/** The list of files on a phone, where it can't stay next to the video. */
const MediaDialog = ({ onClose, ...list }: MediaDialogProps) => {
  const { t } = usePageText();
  return (
    <EditorDialog title={t('Media')} description={t('Tap a file to put it in your video.')} onClose={onClose}>
      <div className="-mx-3.5 flex flex-col">
        <MediaList {...list} className="max-h-[50dvh]" />
      </div>
    </EditorDialog>
  );
};

export default MediaDialog;
