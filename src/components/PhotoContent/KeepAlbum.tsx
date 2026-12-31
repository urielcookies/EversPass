import { useState } from 'react';
import { showMessage } from '@/components/PhotoContent/AlbumMessage';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { isAccountId } from '@/lib/access';
import { mustStopOffline } from '@/lib/offline';
import keepAlbum from '@/services/keepAlbum';
import type { SessionRecord } from '@/stores/sessionsStore';
import { useMinutesLeft } from './GhostCountdown';

interface KeepAlbumProps {
  session: SessionRecord;
  onChange: (changes: Partial<SessionRecord>) => void;
}

const SHOWN_FROM_MINUTES = 60;

/** In a free album's last hour, its account can keep it longer. The email about it leads here. */
const KeepAlbum = ({ session, onChange }: KeepAlbumProps) => {
  const { t } = usePageText();
  const minutes = useMinutesLeft(session.expires_at);
  const [isSaving, setIsSaving] = useState(false);
  const [hasFailed, setHasFailed] = useState(false);
  const accountId = session.device_id;

  if (!accountId || !isAccountId(accountId) || session.pass_until || minutes >= SHOWN_FROM_MINUTES) {
    return null;
  }

  const handleKeep = async () => {
    if (mustStopOffline(t('Keeping an album needs internet.'))) {
      return;
    }
    setIsSaving(true);
    setHasFailed(false);
    try {
      onChange({ expires_at: await keepAlbum(session.id, accountId) });
      showMessage({ icon: 'ghost', title: t('Your album stays for 24 more hours') });
    } catch {
      setHasFailed(true);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-6 gap-y-3 px-3.5 py-3.5 text-[0.95rem] text-slate-700 dark:text-slate-300 sm:px-6 lg:px-8">
      <p className="min-w-0 flex-1 basis-64">
        {t('This album and all of its photos are about to be deleted.')}
        {hasFailed && (
          <span role="alert" className="mt-1 block text-sm text-red-700 dark:text-red-400">
            {t("The album couldn't be kept. Check your connection and try again.")}
          </span>
        )}
      </p>
      <Button variant="secondary-cta" className="h-11 md:h-9" loading={isSaving} onClick={() => void handleKeep()}>
        {t('Keep it 24 more hours')}
      </Button>
    </div>
  );
};

export default KeepAlbum;
