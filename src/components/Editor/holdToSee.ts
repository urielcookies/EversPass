import type { KeyboardEvent, SyntheticEvent } from 'react';

/** For a button that shows something only as long as it's held down. */
export const holdToSee = (onShow: (isShowing: boolean) => void) => {
  const hide = () => onShow(false);
  return {
    onPointerDown: () => onShow(true),
    onPointerUp: hide,
    onPointerLeave: hide,
    onPointerCancel: hide,
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key === ' ' || event.key === 'Enter') {
        onShow(true);
      }
    },
    onKeyUp: hide,
    onBlur: hide,
    onContextMenu: (event: SyntheticEvent) => event.preventDefault(),
  };
};
