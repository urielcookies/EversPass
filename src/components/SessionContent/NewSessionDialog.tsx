import { useState } from 'react';
import CreateAlbumForm from './CreateAlbumForm';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { usePageText } from '@/i18n/usePageText';
import type { User } from '@/types/user';

interface NewSessionDialogProps {
  isOpen: boolean;
  setIsOpen: (isOpen: boolean) => void;
  deviceId: string;
  user: User | null;
  onCreatingChange: (isCreating: boolean) => void;
}

/** Creates an album when the form doesn't fit next to the albums, like on phones. */
const NewSessionDialog = ({ isOpen, setIsOpen, deviceId, user, onCreatingChange }: NewSessionDialogProps) => {
  const { t } = usePageText();
  const [isCreating, setIsCreating] = useState(false);

  const handleCreatingChange = (isNowCreating: boolean) => {
    setIsCreating(isNowCreating);
    onCreatingChange(isNowCreating);
  };

  return (
    <Dialog open={isOpen} onOpenChange={(isNowOpen) => !isCreating && setIsOpen(isNowOpen)}>
      <DialogContent hideClose={isCreating} className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Create New Album')}</DialogTitle>
          <DialogDescription>
            {t('Give your album a name. The album and its photos are deleted after 24 hours.')}
          </DialogDescription>
        </DialogHeader>
        <CreateAlbumForm
          autoFocus
          deviceId={deviceId}
          user={user}
          onCreatingChange={handleCreatingChange}
        />
      </DialogContent>
    </Dialog>
  );
};

export default NewSessionDialog;
