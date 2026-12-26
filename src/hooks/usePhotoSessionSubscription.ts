import { useEffect, useRef } from 'react';
import { isEqual } from 'lodash-es';
import { BACKEND_API } from '@/lib/constants';
import { isShowingSaved } from '@/lib/offline';
import { movePhotos } from '@/lib/albumTransition';
import { $deletedPhotoIds, fetchPhotoSession, removePhoto } from '@/stores/photoSessionStore';
import { showDeletedPhoto } from '@/components/PhotoContent/AlbumMessage';
// import { toast } from 'sonner';

interface NewlyCreated {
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

/** Photos deleted one after another leave the screen together. */
const TOGETHER_MS = 200;

/** Told on every photo added, whether it should wait instead of moving what is on screen. */
const useSessionSubscription = (sessionId: string, shouldHoldNew: () => boolean) => {
  const shouldHoldNewRef = useRef(shouldHoldNew);
  shouldHoldNewRef.current = shouldHoldNew;
  useEffect(() => {
    if (!sessionId) return;
    const refresh = () => fetchPhotoSession(sessionId, 1, { isHoldingNew: shouldHoldNewRef.current() });

    const events = new EventSource(`${BACKEND_API}/photosession/${sessionId}/live`);
    let hasConnected = false;
    let isClosed = false;
    let deletedIds: string[] = [];
    let isRemoving = false;

    const removeDeleted = async () => {
      if (isRemoving) {
        return;
      }
      isRemoving = true;
      while (deletedIds.length > 0 && !isClosed) {
        await new Promise((resolve) => setTimeout(resolve, TOGETHER_MS));
        const ids = deletedIds;
        deletedIds = [];
        await movePhotos(ids, () => ids.forEach(removePhoto));
        ids.forEach(showDeletedPhoto);
      }
      isRemoving = false;
      if (!isClosed) {
        void refresh();
      }
    };

    // Events sent while disconnected are lost, so a reconnect has to refetch
    events.addEventListener('connected', () => {
      // What is on screen can also be a copy from before the internet went away
      if (hasConnected || isShowingSaved()) {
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
        // toast.success(`Uploaded ${record.originalFilename}`)
        // window.showToast(`Uploaded ${record.originalFilename}`, 'success')
        // window.iziToast.success({
        //   title: 'Uploaded',
        //   message: `Uploaded ${record.originalFilename}`,
        //   position,
        // });
      }
      if (isEqual(e.action, 'delete') && e.record) {
        const record = e.record as NewlyCreated;
        const isHidden = $deletedPhotoIds.get().has(record.id);
        if (isHidden) {
          removePhoto(record.id);
        } else {
          deletedIds.push(record.id);
          void removeDeleted();
        }
        // toast.success(`Photo deleted ${record.originalFilename}`);
        // window.showToast(`Photo deleted ${record.originalFilename}`, 'success');
        // window.iziToast.success({
        //   title: 'Deleted',
        //   message: `Photo deleted ${record.originalFilename}`,
        //   position,
        // });
        if (!isHidden) {
          return;
        }
        showDeletedPhoto();
      }
      refresh();
    };

    window.addEventListener('online', refresh);

    return () => {
      isClosed = true;
      window.removeEventListener('online', refresh);
      events.close();
    };
  }, []);
};

export default useSessionSubscription;
