import CreateSession from '@/components/SessionContent/CreateSession';
import LoadSession from '@/components/SessionContent/LoadSession';
import { useStore } from '@nanostores/react';
import { $sessions } from '@/stores/sessionsStore';
import useRealtimeSessions from '@/hooks/useRealtimeSessions';
import usePurgeExpiredLocalSessionData from '@/hooks/usePurgeExpiredLocalSessionData';
import { usePageText } from '@/i18n/usePageText';
import type { User } from '@/types/user';


interface SessionContentProps {
  user?: User | null;
}

const SessionContent = ({ user = null }: SessionContentProps) => {
  const { t } = usePageText();
  const { sessions } = useStore($sessions);
  const {
    deviceId,
    isLoading,
    hasCreatedSessionBefore,
    setHasCreatedSessionTrueHandler
  } = useRealtimeSessions(user);

  usePurgeExpiredLocalSessionData(!!user);

  if (isLoading) {
    return (
      <div className="text-center py-20">
        <p className="text-slate-600 dark:text-slate-400">{t('Loading Sessions...')}</p>
      </div>
    );
  }

  return user || hasCreatedSessionBefore
    ? <LoadSession user={user} deviceId={deviceId} sessions={sessions} />
    : <CreateSession
      deviceId={deviceId}
      setHasCreatedSessionTrueHandler={setHasCreatedSessionTrueHandler} />;
};

export default SessionContent;
