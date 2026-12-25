import { useEffect, useRef, useState } from 'react';
import { isEqual } from 'lodash-es';
import { BACKEND_API } from '@/lib/constants';
import { fetchPhotoSession, removePhoto } from '@/stores/photoSessionStore';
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

/** Told on every photo added, whether it should wait instead of moving what is on screen. */
const useSessionSubscription = (sessionId: string, shouldHoldNew: () => boolean) => {
  const { t } = usePageText();
  const [newlyCreated, setNewlyCreated] = useState<NewlyCreated | null>(null);
  const shouldHoldNewRef = useRef(shouldHoldNew);
  shouldHoldNewRef.current = shouldHoldNew;
  useEffect(() => {
    if (!sessionId) return;
    const refresh = () => fetchPhotoSession(sessionId, 1, { isHoldingNew: shouldHoldNewRef.current() });

    // The right side would cover the buttons of an open photo
    const position = 'topCenter';
    const events = new EventSource(`${BACKEND_API}/photosession/${sessionId}/live`);
    let hasConnected = false;

    // Events sent while disconnected are lost, so a reconnect has to refetch
    events.addEventListener('connected', () => {
      if (hasConnected) {
        refresh();
      }
      hasConnected = true;
    });

    events.onmessage = ({ data }: MessageEvent<string>) => {
      const e: LiveEvent = JSON.parse(data);
      if (isEqual(e.collection, 'sessions')) {
        if (isEqual(e.action, 'delete')) {
          refresh();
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
        setNewlyCreated(record);
      }
      if (isEqual(e.action, 'delete') && e.record) {
        const record = e.record as NewlyCreated;
        removePhoto(record.id);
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
      refresh();
    };

    return () => {
      events.close();
      setNewlyCreated(null);
    };
  }, []);

  return { createdRecordsState: { newlyCreated, setNewlyCreated } }
};

export default useSessionSubscription;
