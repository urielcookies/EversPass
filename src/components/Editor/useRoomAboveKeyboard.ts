import { useEffect, useState, type CSSProperties } from 'react';

/** In pixels. Less than this is only the address bar that comes or goes. */
const SMALLEST_KEYBOARD = 120;

/** What the phone's keyboard leaves of the screen, for something that fills all of it. Nothing without a keyboard. */
export const useRoomAboveKeyboard = (isOn: boolean): CSSProperties | undefined => {
  const [room, setRoom] = useState<{ top: number; height: number } | null>(null);
  useEffect(() => {
    const view = window.visualViewport;
    if (!isOn || !view) {
      setRoom(null);
      return;
    }
    const measure = () => {
      const { offsetTop, height, scale } = view;
      // Zooming in with two fingers leaves less room too
      const hasKeyboard = scale < 1.01 && document.documentElement.clientHeight - height > SMALLEST_KEYBOARD;
      setRoom(hasKeyboard ? { top: offsetTop, height } : null);
    };
    measure();
    view.addEventListener('resize', measure);
    view.addEventListener('scroll', measure);
    return () => {
      view.removeEventListener('resize', measure);
      view.removeEventListener('scroll', measure);
    };
  }, [isOn]);
  return room ? { ...room, bottom: 'auto' } : undefined;
};
