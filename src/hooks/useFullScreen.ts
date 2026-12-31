import { useEffect, useRef, useSyncExternalStore } from 'react';

const subscribe = (onChange: () => void) => {
  document.addEventListener('fullscreenchange', onChange);
  return () => document.removeEventListener('fullscreenchange', onChange);
};
const getIsFull = () => document.fullscreenElement !== null && document.fullscreenElement !== undefined;
const getNever = () => false;

/** Missing on iPhones. The installed app has no tabs or address bar to hide. */
const canBeFull = () => document.fullscreenEnabled === true && !window.matchMedia('(display-mode: standalone)').matches;

/** The whole screen for the page, without the browser's tabs and address bar. It ends when what uses it is gone. */
export const useFullScreen = () => {
  const isFull = useSyncExternalStore(subscribe, getIsFull, getNever);
  const isOursRef = useRef(false);
  useEffect(
    () => () => {
      if (isOursRef.current && getIsFull()) {
        void document.exitFullscreen().catch(() => undefined);
      }
    },
    [],
  );
  const toggle = () => {
    isOursRef.current = !getIsFull();
    void (getIsFull() ? document.exitFullscreen() : document.documentElement.requestFullscreen({ navigationUI: 'hide' })).catch(() => undefined);
  };
  return { isFull, canBeFull: isFull || canBeFull(), toggle };
};
