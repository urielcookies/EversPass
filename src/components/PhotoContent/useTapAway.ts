import { useEffect, useRef } from 'react';

/** A little off a photo's edge is still meant for the photo. */
const NEAR_PHOTO = 12;
const KEEPS_SELECTING = 'button, a, input, label, [data-selection-bar], [role="status"]';
const OPEN_WINDOW = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';

const isNearPhoto = (x: number, y: number): boolean =>
  Array.from(document.querySelectorAll('[data-photo-id]')).some((photo) => {
    const { left, right, top, bottom } = photo.getBoundingClientRect();
    return x > left - NEAR_PHOTO && x < right + NEAR_PHOTO && y > top - NEAR_PHOTO && y < bottom + NEAR_PHOTO;
  });

/** Leaves select mode when someone taps the cover or an empty spot. */
export const useTapAway = (isSelecting: boolean, onTapAway: () => void): void => {
  const onTapAwayRef = useRef(onTapAway);
  onTapAwayRef.current = onTapAway;

  useEffect(() => {
    if (!isSelecting) {
      return;
    }
    // Letting go of the photo that was held to start selecting isn't a tap, and closing a window only closes it
    let hasStartedHere = false;
    const handleDown = () => {
      hasStartedHere = document.querySelector(OPEN_WINDOW) === null;
    };
    const handleClick = ({ target, clientX, clientY }: MouseEvent) => {
      const isAway = target instanceof Element && !target.closest(KEEPS_SELECTING) && !isNearPhoto(clientX, clientY);
      if (hasStartedHere && isAway) {
        onTapAwayRef.current();
      }
      hasStartedHere = false;
    };
    document.addEventListener('pointerdown', handleDown, { capture: true });
    document.addEventListener('click', handleClick);
    return () => {
      document.removeEventListener('pointerdown', handleDown, { capture: true });
      document.removeEventListener('click', handleClick);
    };
  }, [isSelecting]);
};
