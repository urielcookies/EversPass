import CreateSession from '@/components/SessionContent/CreateSession';
import LoadSession from '@/components/SessionContent/LoadSession';
import { useStore } from '@nanostores/react';
import { $sessions } from '@/stores/sessionsStore';
import { resumeAllUploads } from '@/stores/uploadsStore';
import { useEffect } from 'react';
import useIsFindingAccount from '@/hooks/useIsFindingAccount';
import useRealtimeSessions from '@/hooks/useRealtimeSessions';
import usePurgeExpiredLocalSessionData from '@/hooks/usePurgeExpiredLocalSessionData';
import { usePageText } from '@/i18n/usePageText';
import type { User } from '@/types/user';
import LogoLoader from '@/components/LogoLoader';


interface SessionContentProps {
  user?: User | null;
}

const SessionContent = ({ user = null }: SessionContentProps) => {
  const { t } = usePageText();
  const { sessions, deviceId: loadedDeviceId } = useStore($sessions);
  const {
    deviceId,
    isLoading,
    hasCreatedSessionBefore,
    setHasCreatedSessionTrueHandler
  } = useRealtimeSessions(user);

  usePurgeExpiredLocalSessionData(!!user);
  const isFindingAccount = useIsFindingAccount(user);

  useEffect(() => {
    // Photos picked without internet go on from here too, not only from inside their album
    const resume = () => void resumeAllUploads();
    resume();
    window.addEventListener('online', resume);
    return () => window.removeEventListener('online', resume);
  }, []);

  // Once loaded, the albums stay up while they are checked again, so deleting the last one doesn't flash.
  if (isFindingAccount || (isLoading && loadedDeviceId !== deviceId)) {
    return (
      <div className="text-center py-20">
        <LogoLoader label={t('Loading Albums...')} />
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
