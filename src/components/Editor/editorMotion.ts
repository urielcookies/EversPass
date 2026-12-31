import { flushSync } from 'react-dom';
import { arrive } from '@/lib/motion';
import { fitInside, hasPicture, OPEN_MS, startFlight, type Flight } from '@/lib/openMotion';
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

const OPEN = 'data-photo-open';
const FLIGHT = 'data-flight-state';
/** What's left of the way still has to look like moving. */
const SHORTEST_LANDING_MS = 260;
/** Slow phones need seconds for a large photo. After this, something went wrong. */
const LONGEST_LAYOUT_MS = 15_000;
/** Until the editor is there, the photo only gets this much of the screen. */
const WAITING_SIZE = 0.72;

/** A photo leaves its place in the list right away, while the large one is still loading. */
export const liftFromList = (photoId: string): Flight | null => {
  const picture = document.querySelector(`[data-photo-tile="${CSS.escape(photoId)}"] img`);
  if (!hasPicture(picture)) {
    return null;
  }
  const flight = startFlight(picture, {
    from: picture.getBoundingClientRect(),
    layer: 'under-menu',
    backdrop: { className: 'bg-white dark:bg-slate-950' },
  });
  if (flight) {
    const { innerWidth, innerHeight } = window;
    const [width, height] = [innerWidth * WAITING_SIZE, innerHeight * WAITING_SIZE];
    // The menu makes room at the same time
    document.documentElement.setAttribute(OPEN, '');
    void flight.fly(fitInside({ left: (innerWidth - width) / 2, top: (innerHeight - height) / 2, width, height }, flight.ratio));
  }
  return flight;
};

/** The photo couldn't be opened, so it goes back. */
export const returnToList = async (flight: Flight, photoId: string): Promise<void> => {
  document.documentElement.removeAttribute(OPEN);
  flight.dropBackdrop();
  const tile = document.querySelector(`[data-photo-tile="${CSS.escape(photoId)}"]`);
  if (tile) {
    await flight.fly(tile.getBoundingClientRect(), { isClosing: true });
  }
  flight.remove();
};

/** The photo from the list lands exactly on the large one, which then takes its place. */
export const landInEditor = async (flight: Flight, editor: HTMLElement): Promise<void> => {
  editor.setAttribute(FLIGHT, 'flying');
  flight.dropBackdrop();
  const end = performance.now() + LONGEST_LAYOUT_MS;
  let place = editor.querySelector('[data-editor-frame]')?.getBoundingClientRect();
  // It only knows its size a moment after it shows up
  while (!place?.width && performance.now() < end) {
    await new Promise(requestAnimationFrame);
    place = editor.querySelector('[data-editor-frame]')?.getBoundingClientRect();
  }
  if (place?.width) {
    await flight.fly(place, { duration: Math.max(SHORTEST_LANDING_MS, OPEN_MS - (performance.now() - flight.startedAt)) });
  }
  editor.setAttribute(FLIGHT, 'landed');
  flight.handOver();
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
