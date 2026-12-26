import { useMemo, useState } from 'react';
import AlbumCard from './AlbumCard';
import SharePageModal from '@/components/PhotoContent/SharePageModal';
import { usePageText } from '@/i18n/usePageText';
import { getShareKey } from '@/lib/access';
import { moveAlbums } from '@/lib/albumTransition';
import { getDataParam, setDataParam, updateLocalSessionData } from '@/lib/encryptRole';
import findSession from '@/services/findSession';
import type { SessionRecord } from '@/services/loadSessions';
import type { User } from '@/types/user';

interface InvitedSession {
  sessionName: string;
  albumKey?: string;
  roleId: 'VIEWER' | 'EDITOR' | 'OWNER';
  expire_at: string;
}

interface InvitedSessionsProps {
  invitedSessions: Record<string, InvitedSession>;
  /** Called after an album is taken off the list. */
  onChange: () => void;
  user: User | null;
}

const ACCESS_LABELS: Record<InvitedSession['roleId'], string> = {
  VIEWER: 'Can view',
  EDITOR: 'Can add photos',
  OWNER: 'Full access',
};

const InvitedSessions = ({ invitedSessions, onChange, user }: InvitedSessionsProps) => {
  const { t, localize } = usePageText();
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [sharedSession, setSharedSession] = useState<SessionRecord | null>(null);
  const [isShareOpen, setIsShareOpen] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);

  // Links are encrypted differently every time, so they are only made again when the albums change.
  const albums = useMemo(
    () =>
      Object.entries(invitedSessions).map(([sessionId, session]) => {
        const data = setDataParam({ sessionId, roleId: session.roleId, albumKey: session.albumKey });
        const path = user ? '/app/albums/invited' : localize('/albums/photos');
        return { sessionId, ...session, href: `${path}?data=${data}` };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [JSON.stringify(invitedSessions), localize, Boolean(user)],
  );

  const handleShare = async (sessionId: string) => {
    setShareError(null);
    setLoadingId(sessionId);
    // Also loads the album's keys, which full access needs to let others add photos
    const found = await findSession(sessionId, { userId: user?.id, albumKey: invitedSessions[sessionId]?.albumKey });
    setLoadingId(null);
    if (!found) {
      setShareError("The album couldn't be shared. Check your connection and try again.");
    } else if (!found.exists) {
      setShareError('That album no longer exists.');
    } else {
      setSharedSession(found.record);
      setIsShareOpen(true);
    }
  };

  const removeAlbum = (sessionId: string) => {
    const remaining = { ...getDataParam('useLocalStorage')?.invitedSessions };
    delete remaining[sessionId];
    void moveAlbums(() => {
      updateLocalSessionData({ invitedSessions: remaining });
      onChange();
    }, sessionId);
  };

  return (
    <section data-slide="shared" aria-labelledby="shared-albums">
      <h2
        id="shared-albums"
        className="mb-5 text-xl font-bold text-slate-950 [font-stretch:112%] dark:text-white"
      >
        {t('Shared with you')}
      </h2>
      {shareError && (
        <p role="alert" className="mb-5 text-sm text-red-700 dark:text-red-400">
          {t(shareError)}
        </p>
      )}
      <ul className="grid gap-x-6 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
        {albums.map(({ sessionId, sessionName, roleId, expire_at: expiresAt, href }) => (
          <AlbumCard
            key={sessionId}
            sessionId={sessionId}
            name={sessionName}
            href={href}
            expiresAt={expiresAt}
            canAddPhotos={roleId !== 'VIEWER'}
            removeLabel={t('Remove from this list')}
            onRemove={() => removeAlbum(sessionId)}
            accessLabel={t(ACCESS_LABELS[roleId])}
            isShareDisabled={loadingId !== null}
            onShare={() => void handleShare(sessionId)}
          />
        ))}
      </ul>
      {sharedSession && (
        <SharePageModal
          isOpen={isShareOpen}
          onClose={() => setIsShareOpen(false)}
          sessionId={sharedSession.id}
          sessionName={sharedSession.name}
          expireAt={sharedSession.expires_at}
          roleId={getShareKey(sharedSession.id, 'OWNER') ? 'OWNER' : 'VIEWER'}
        />
      )}
    </section>
  );
};

export default InvitedSessions;
