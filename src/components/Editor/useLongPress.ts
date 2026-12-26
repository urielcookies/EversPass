import { useEffect, useRef, type MouseEvent, type PointerEvent } from 'react';

const HOLD_MS = 450;
/** Fingers are never perfectly still. */
const MAX_MOVE = 10;
/** How long after letting go a phone can still send a tap. */
const LATE_TAP_MS = 400;

const ignoreTap = (event: Event) => {
  event.preventDefault();
  event.stopPropagation();
};

/** On the window, since whatever a long press opens can end up under the finger. */
const stopIgnoring = () => window.removeEventListener('click', ignoreTap, { capture: true });
const ignoreNextTap = () => {
  window.addEventListener('click', ignoreTap, { capture: true, once: true });
  // The next touch is a new tap, on what the long press opened
  window.addEventListener('pointerdown', stopIgnoring, { capture: true, once: true });
};

/** Holding a finger on something, for lists. Scrolling, or a tap, doesn't count. */
export const useLongPress = (onLongPress: (id: string, element: Element) => void) => {
  const timerRef = useRef<number | undefined>(undefined);
  const startRef = useRef({ x: 0, y: 0 });
  const onLongPressRef = useRef(onLongPress);
  onLongPressRef.current = onLongPress;

  const stop = () => window.clearTimeout(timerRef.current);
  useEffect(() => stop, []);

  const letGo = () => {
    stop();
    window.setTimeout(stopIgnoring, LATE_TAP_MS);
  };

  return (id: string) => ({
    onPointerDown: (event: PointerEvent) => {
      stop();
      stopIgnoring();
      if (event.pointerType === 'mouse' || !event.isPrimary) {
        return;
      }
      const element = event.currentTarget;
      startRef.current = { x: event.clientX, y: event.clientY };
      timerRef.current = window.setTimeout(() => {
        ignoreNextTap();
        navigator.vibrate?.(12);
        onLongPressRef.current(id, element);
      }, HOLD_MS);
    },
    onPointerMove: ({ clientX, clientY }: PointerEvent) => {
      if (Math.hypot(clientX - startRef.current.x, clientY - startRef.current.y) > MAX_MOVE) {
        stop();
      }
    },
    onPointerUp: letGo,
    // The browser took over, to scroll
    onPointerCancel: letGo,
    onPointerLeave: stop,
    // Phones open their own menu for pictures. A mouse's right click still works.
    onContextMenu: (event: MouseEvent) => {
      if ('pointerType' in event.nativeEvent && event.nativeEvent.pointerType !== 'mouse') {
        event.preventDefault();
      }
    },
  });
};
