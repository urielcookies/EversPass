import { useEffect, useState } from 'react';
import { isEqual } from 'lodash-es';
import { BACKEND_API } from '@/lib/constants';
import { fetchPhotoSession } from '@/stores/photoSessionStore';
import { usePageText } from '@/i18n/usePageText';
// import { toast } from 'sonner';

export interface NewlyCreated {
  id: string;
  originalFilename: string;
  session_id: string;
}

interface LiveEvent {
  collection: 'photos' | 'sessions';
  action: 'create' | 'update' | 'delete';
  record: NewlyCreated;
}

// declare global {
//   interface Window {
//     iziToast: any;
//   }
// }

declare global {
  interface Window {
    showLimitedToast?: (options: any) => void;
  }
}

const useSessionSubscription = (sessionId: string) => {
  const { t } = usePageText();
  const [newlyCreated, setNewlyCreated] = useState<NewlyCreated | null>(null);
  useEffect(() => {
    if (!sessionId) return;

    const position = window.innerWidth <= 768 ? 'topCenter' : 'topRight';
    const events = new EventSource(`${BACKEND_API}/photosession/${sessionId}/live`);
    let hasConnected = false;

    // Events sent while disconnected are lost, so a reconnect has to refetch
    events.addEventListener('connected', () => {
      if (hasConnected) {
        fetchPhotoSession(sessionId, 1);
      }
      hasConnected = true;
    });

    events.onmessage = ({ data }: MessageEvent<string>) => {
      const e: LiveEvent = JSON.parse(data);
      if (isEqual(e.collection, 'sessions')) {
        if (isEqual(e.action, 'delete')) {
          fetchPhotoSession(sessionId, 1);
        }
        return;
      }

      if (isEqual(e.action, 'create') && e.record) {
        const record = e.record as NewlyCreated;
        // toast.success(`Uploaded ${record.originalFilename}`)
        // window.showToast(`Uploaded ${record.originalFilename}`, 'success')
        // window.iziToast.success({
        //   title: 'Uploaded',
        //   message: `Uploaded ${record.originalFilename}`,
        //   position,
        // });
        window.showLimitedToast?.({
          title: t('Uploaded'),
          message: t('Uploaded {name}', { name: record.originalFilename }),
          position,
          color: 'green',
        });
        setNewlyCreated(record);
      }
      if (isEqual(e.action, 'delete') && e.record) {
        const record = e.record as NewlyCreated;
        // toast.success(`Photo deleted ${record.originalFilename}`);
        // window.showToast(`Photo deleted ${record.originalFilename}`, 'success');
        // window.iziToast.success({
        //   title: 'Deleted',
        //   message: `Photo deleted ${record.originalFilename}`,
        //   position,
        // });
        window.showLimitedToast?.({
          title: t('Deleted'),
          message: t('Photo deleted {name}', { name: record.originalFilename }),
          position,
          color: 'red',
        });
      }
      fetchPhotoSession(sessionId, 1);
    };

    return () => {
      events.close();
      setNewlyCreated(null);
    };
  }, []);

  return { createdRecordsState: { newlyCreated, setNewlyCreated } }
};

export default useSessionSubscription;
