import { useCallback, useEffect, useRef, useState } from 'react';
import type { useFullScreen } from '@/hooks/useFullScreen';

/** Only the video, without the tools. It takes the whole screen too when someone presses the button for it, where browsers can do that. */
export const useWatching = ({ isFull, canBeFull, toggle }: ReturnType<typeof useFullScreen>) => {
  const [isWatching, setIsWatching] = useState(false);
  /** Someone who worked on the whole screen before stays there afterwards. */
  const isOursRef = useRef(false);
  const wasFullRef = useRef(isFull);
  const toggleRef = useRef(toggle);
  toggleRef.current = toggle;

  // Browsers use Escape to leave the whole screen, and don't tell the page about the key
  useEffect(() => {
    if (wasFullRef.current && !isFull && isOursRef.current) {
      isOursRef.current = false;
      setIsWatching(false);
    }
    wasFullRef.current = isFull;
  }, [isFull]);

  const watch = () => setIsWatching(true);
  const watchFull = () => {
    if (canBeFull && !isFull) {
      isOursRef.current = true;
      toggle();
    }
    watch();
  };
  const stopWatching = useCallback(() => {
    setIsWatching(false);
    if (isOursRef.current && document.fullscreenElement) {
      toggleRef.current();
    }
    isOursRef.current = false;
  }, []);

  return { isWatching, watch, watchFull, stopWatching };
};
