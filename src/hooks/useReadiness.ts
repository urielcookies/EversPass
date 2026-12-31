import { useEffect, useState } from 'react';
import type { Readiness } from '@/lib/videoEditor/readiness';
import { useOffline } from './useOffline';

/** Asks again whenever the internet goes or comes back. */
export const useReadiness = (check: () => Promise<Readiness>): Readiness => {
  const isAway = useOffline();
  const [readiness, setReadiness] = useState<Readiness>('never');
  useEffect(() => {
    let isCurrent = true;
    void check().then((next) => isCurrent && setReadiness(next));
    return () => {
      isCurrent = false;
    };
  }, [check, isAway]);
  return readiness;
};
