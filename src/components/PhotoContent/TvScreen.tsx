import { useEffect, useState } from 'react';
import findSession from '@/services/findSession';
import { drawQrCode } from '@/services/shortenUrl';
import SharingScreen from './SharingScreen';

interface TvScreenProps {
  sessionId: string;
  sessionName: string;
  expireAt: string;
  /** The link that only lets people look. */
  url: string;
}

/** The owner can keep the album for longer while it is already on the TV. */
const CHECK_MS = 5 * 60_000;

/** The same as "Show on a TV", but opened by the TV's own browser. */
const TvScreen = ({ sessionId, sessionName, expireAt, url }: TvScreenProps) => {
  const [qrImage, setQrImage] = useState<string | null>(null);
  const [album, setAlbum] = useState({ name: sessionName, expireAt });

  useEffect(() => {
    void drawQrCode(url).then(setQrImage);
  }, [url]);

  useEffect(() => {
    const check = async (): Promise<void> => {
      const found = await findSession(sessionId);
      if (found?.exists) {
        setAlbum({ name: found.record.name, expireAt: found.record.expires_at });
      }
    };
    void check();
    const timer = setInterval(() => void check(), CHECK_MS);
    return () => clearInterval(timer);
  }, [sessionId]);

  return <SharingScreen sessionId={sessionId} sessionName={album.name} expireAt={album.expireAt} qrImage={qrImage} access="VIEWER" />;
};

export default TvScreen;
