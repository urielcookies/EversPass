import { useEffect, useState, type CSSProperties } from 'react';
import { GLIDE } from '@/lib/motion';
import { prefersLessMotion } from '@/lib/preferences';

/** About as long as phones take to bring up their keyboard. */
const KEYBOARD_MS = 300;
/** In pixels. Less than this is only the address bar that comes or goes. */
const SMALLEST_KEYBOARD = 120;

/** The browser says at once how much room the keyboard leaves, so without this a window would jump there. */
export const glideWithKeyboard = (...properties: string[]): CSSProperties =>
  prefersLessMotion() ? {} : { transition: properties.map((property) => `${property} ${KEYBOARD_MS}ms ${GLIDE}`).join(', ') };

/** Where a window in the middle of the screen goes while the keyboard is open. Without one, it stays where it is. */
export const useKeyboardRoom = (): CSSProperties => {
  const [room, setRoom] = useState<{ middle: number; height: number } | null>(null);
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) {
      return;
    }
    const measure = () => {
      const { offsetTop, height, scale } = view;
      // Zooming in with two fingers leaves less room too
      const hasKeyboard = scale < 1.01 && document.documentElement.clientHeight - height > SMALLEST_KEYBOARD;
      const middle = Math.round(offsetTop + height / 2);
      setRoom((current) => (!hasKeyboard ? null : current?.middle === middle && current.height === height ? current : { middle, height }));
    };
    measure();
    view.addEventListener('resize', measure);
    view.addEventListener('scroll', measure);
    return () => {
      view.removeEventListener('resize', measure);
      view.removeEventListener('scroll', measure);
    };
  }, []);
  return { ...glideWithKeyboard('top'), ...(room && { top: room.middle, maxHeight: room.height - 16 }) };
};
