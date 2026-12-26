import { flushSync } from 'react-dom';
import { arrive } from '@/lib/motion';
import { prefersLessMotion } from '@/lib/preferences';

const CLOSING = 'data-editor-closing';
const PHOTO_NAME = 'editor-photo';

const getMiddle = ({ left, top, width, height }: DOMRect) => ({ x: left + width / 2, y: top + height / 2 });

/** Makes the photo grow out of the middle of the screen, where the ghost was. Resolves once everything is in place. */
export const playEntrance = async (editor: HTMLElement): Promise<void> => {
  const area = editor.querySelector('[data-editor-area]');
  if (area) {
    const ghost = getMiddle(editor.getBoundingClientRect());
    const photo = getMiddle(area.getBoundingClientRect());
    editor.style.setProperty('--editor-from-x', `${ghost.x - photo.x}px`);
    editor.style.setProperty('--editor-from-y', `${ghost.y - photo.y}px`);
  }
  const animations = editor
    .getAnimations({ subtree: true })
    .filter(({ effect }) => effect?.getComputedTiming().endTime !== Infinity);
  await Promise.allSettled(animations.map(({ finished }) => finished));
};

/** Zoomed photos reach past the screen, so what is visible of them is used instead. */
const findOpenPhoto = (): HTMLElement | null => {
  const area = document.querySelector<HTMLElement>('[data-editor-area]');
  const frame = area?.querySelector<HTMLElement>('[data-editor-frame]');
  if (!area || !frame) {
    return area;
  }
  const outer = area.getBoundingClientRect();
  const inner = frame.getBoundingClientRect();
  const isInside = inner.left >= outer.left - 1 && inner.right <= outer.right + 1 && inner.top >= outer.top - 1 && inner.bottom <= outer.bottom + 1;
  return isInside ? frame : area;
};

/** Shrinks the open photo into its place in the list. Without support for that, it just closes. */
export const closeIntoList = (photoId: string, close: () => void): void => {
  const root = document.documentElement;
  if (typeof document.startViewTransition !== 'function' || prefersLessMotion() || root.hasAttribute(CLOSING)) {
    close();
    return;
  }
  const photo = findOpenPhoto();
  photo?.style.setProperty('view-transition-name', PHOTO_NAME);
  root.setAttribute(CLOSING, '');
  let tile: HTMLElement | null = null;

  const transition = document.startViewTransition(() => {
    flushSync(close);
    photo?.style.removeProperty('view-transition-name');
    tile = document.querySelector<HTMLElement>(`[data-photo-tile="${CSS.escape(photoId)}"]`);
    tile?.style.setProperty('view-transition-name', PHOTO_NAME);
  });
  const finish = () => {
    tile?.style.removeProperty('view-transition-name');
    root.removeAttribute(CLOSING);
  };
  // Skipped when the tab is hidden, which is fine: the photo still closes
  transition.ready.catch(() => undefined);
  transition.finished.then(finish, finish);
};

/** The controls of another tool come from the side its button is on: beside each other on phones, and above each other on computers. */
export const slideTools = (editor: HTMLElement, isForward: boolean): void => {
  const isWide = window.innerWidth >= 1024;
  const distance = `${isForward ? 24 : -24}px`;
  const parts = editor.querySelectorAll<HTMLElement>(':scope > [data-editor-panel] > *, :scope > [data-editor-strip] > *');
  parts.forEach((part) => {
    // The histogram stays the same, and so do the photos on computers
    if (part.offsetParent && !part.matches('button') && !(isWide && part.closest('[data-editor-strip]'))) {
      arrive(part, { opacity: 0, translate: isWide ? `0 ${distance}` : distance });
    }
  });
};
