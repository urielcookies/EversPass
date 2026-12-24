import { useMemo } from 'react';
import AlbumCard from './AlbumCard';
import { usePageText } from '@/i18n/usePageText';
import { getDataParam, setDataParam, updateLocalSessionData } from '@/lib/encryptRole';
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

  const removeAlbum = (sessionId: string) => {
    const remaining = { ...getDataParam('useLocalStorage')?.invitedSessions };
    delete remaining[sessionId];
    updateLocalSessionData({ invitedSessions: remaining });
    onChange();
  };

  return (
    <section data-slide="shared" aria-labelledby="shared-albums">
      <h2
        id="shared-albums"
        className="mb-5 text-xl font-bold text-slate-950 [font-stretch:112%] dark:text-white"
      >
        {t('Shared with you')}
      </h2>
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
          >
            <span className="pointer-events-none text-sm text-slate-600 dark:text-slate-400">
              {t(ACCESS_LABELS[roleId])}
            </span>
          </AlbumCard>
        ))}
      </ul>
    </section>
  );
};

export default InvitedSessions;
