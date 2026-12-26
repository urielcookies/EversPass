import { flushSync } from 'react-dom';
import type { TransitionBeforePreparationEvent } from 'astro:transitions/client';

/**
 * An album's cover grows out of its card and shrinks back into it, and a photo does the same with its place in the
 * grid. The next view is only shown once its pictures are ready, so nothing flashes in between.
 */

const MOVING = 'data-album-moving';
const PICTURE_NAME = 'album-picture';
/** Longer than this and the page shows its ghost instead of seeming stuck. */
const MAX_WAIT_MS = 450;
const MAX_IMAGE_WAIT_MS = 200;

/** Phones play an animation of their own when someone swipes back, and a second one after it looks like a glitch. */
let isGoingBack = false;
let moving: ViewTransition | null = null;

interface LeftPage {
  address: string;
  /** What it looked like, to show it right away until the page itself is there again. */
  content: Node[];
  top: number;
}

const leftPages = new Map<'list' | 'album', LeftPage>();

const canAnimate = (): boolean =>
  typeof document.startViewTransition === 'function' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const isOnScreen = (element: Element): boolean => {
  const { top, bottom, width } = element.getBoundingClientRect();
  return width > 0 && bottom > 0 && top < window.innerHeight;
};

const setName = (element: Element | null | undefined, name: string): void => {
  if (element instanceof HTMLElement) {
    element.style.setProperty('view-transition-name', name);
  }
};

const waitForImages = async (): Promise<void> => {
  const images = Array.from(document.querySelectorAll<HTMLImageElement>('main img')).filter(isOnScreen);
  const loads = images.map((image) => {
    // The page isn't drawn while it waits, and lazy pictures only start once they are
    image.loading = 'eager';
    return image.decode().catch(() => undefined);
  });
  await Promise.race([Promise.all(loads), pause(MAX_IMAGE_WAIT_MS)]);
};

const waitFor = async (selector: string): Promise<boolean> => {
  const end = Date.now() + MAX_WAIT_MS;
  while (!document.querySelector(selector)) {
    if (Date.now() > end) {
      return false;
    }
    await pause(8);
  }
  return true;
};

const findCard = (albumId: string | undefined): Element | null =>
  albumId ? document.querySelector(`[data-slide="${CSS.escape(albumId)}"] [data-album-pictures]`) : null;

const findCover = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-album-view] > header');

const finishWith = (transition: ViewTransition, elements: () => (Element | null | undefined)[]): void => {
  moving = transition;
  const finish = () => {
    moving = null;
    elements().forEach((element) => setName(element, ''));
    document.documentElement.removeAttribute(MOVING);
  };
  // Skipped when the tab is hidden, which is fine: the page still changes
  transition.ready.catch(() => undefined);
  transition.finished.then(finish, finish);
};

/** Changes between the grid and one photo at a time. */
export const movePhoto = (findOld: () => Element | null | undefined, change: () => void, findNew: () => Element | null | undefined): void => {
  if (!canAnimate() || isGoingBack || document.documentElement.hasAttribute(MOVING)) {
    change();
    return;
  }
  const before = findOld();
  const isMoving = before && isOnScreen(before);
  let after: Element | null | undefined;
  if (isMoving) {
    setName(before, PICTURE_NAME);
  }
  document.documentElement.setAttribute(MOVING, 'photo');
  const transition = document.startViewTransition(async () => {
    flushSync(change);
    setName(before, '');
    await waitForImages();
    after = findNew();
    if (isMoving && after && isOnScreen(after)) {
      setName(after, PICTURE_NAME);
    }
  });
  finishWith(transition, () => [before, after]);
};

const isList = ({ pathname }: URL): boolean => /^\/(?:(?:es\/)?albums|app)\/?$/.test(pathname);
const isAlbum = ({ pathname }: URL): boolean => /^\/(?:(?:es\/)?albums\/photos|app\/albums\/.+)\/?$/.test(pathname);

const getAddress = ({ pathname, search }: URL): string => pathname + search;

const getIsland = (): Element | null => document.querySelector('.page-loading > astro-island');

/** Fills the page with what it looked like, which React replaces as soon as it's ready. */
const showLeftPage = ({ content, top }: LeftPage): void => {
  const island = getIsland();
  if (island?.childElementCount === 0) {
    island.append(...content.map((node) => node.cloneNode(true)));
    window.scrollTo({ top, behavior: 'instant' });
  }
};

const changeWithoutMoving = (update: () => unknown, leftPage: LeftPage | undefined): ViewTransition => {
  const done = Promise.resolve()
    .then(update)
    .then(() => {
      if (leftPage) {
        showLeftPage(leftPage);
      }
    });
  return { updateCallbackDone: done, ready: done, finished: done, skipTransition: () => undefined, types: new Set() } as unknown as ViewTransition;
};

/** Astro starts the change by itself, so this only adds to the next one. */
const prepareChange = ({ from, to, sourceElement }: TransitionBeforePreparationEvent): void => {
  // Left over from a change that was stopped
  Reflect.deleteProperty(document, 'startViewTransition');
  const isOpening = isList(from) && isAlbum(to);
  if (typeof document.startViewTransition !== 'function' || !(isOpening || (isAlbum(from) && isList(to)))) {
    return;
  }
  const isMovingPage = canAnimate() && !isGoingBack;
  const albumId = isOpening
    ? sourceElement?.closest<HTMLElement>('[data-slide]')?.dataset.slide
    : document.querySelector<HTMLElement>('[data-album-view]')?.dataset.albumView;
  const start = document.startViewTransition;

  document.startViewTransition = (options) => {
    Reflect.deleteProperty(document, 'startViewTransition');
    const update = typeof options === 'function' ? options : () => undefined;
    const content = Array.from(getIsland()?.childNodes ?? [], (node) => node.cloneNode(true));
    leftPages.set(isOpening ? 'list' : 'album', { address: getAddress(from), content, top: window.scrollY });
    const known = leftPages.get(isOpening ? 'album' : 'list');
    const leftPage = known?.address === getAddress(to) ? known : undefined;
    if (!isMovingPage) {
      return changeWithoutMoving(update, leftPage);
    }

    const before = isOpening ? findCard(albumId) : findCover();
    const isMoving = before && isOnScreen(before);
    if (isMoving) {
      setName(before, PICTURE_NAME);
    }
    let after: Element | null = null;
    const root = document.documentElement;
    root.setAttribute(MOVING, 'album');

    const transition = start.call(document, async () => {
      await update();
      // Changing the page also replaces this
      root.setAttribute(MOVING, 'album');
      if (!(await waitFor(isOpening ? '[data-album-view]' : '[data-slide]'))) {
        return;
      }
      if (!isOpening && leftPage) {
        window.scrollTo({ top: leftPage.top, behavior: 'instant' });
      }
      await waitForImages();
      after = isOpening ? findCover() : findCard(albumId);
      if (isMoving && after && isOnScreen(after)) {
        setName(after, PICTURE_NAME);
      }
    });
    finishWith(transition, () => [before, after]);
    return transition;
  };
};

const nextFrame = (): Promise<number> => new Promise((resolve) => requestAnimationFrame(resolve));

/** Browsers send taps during an animation to the page itself, so they are passed on to what was tapped. */
const passOnTap = async (event: MouseEvent): Promise<void> => {
  if (!moving || event.target !== document.documentElement) {
    return;
  }
  event.stopImmediatePropagation();
  moving.skipTransition();
  await nextFrame();
  await nextFrame();
  document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('a, button, label')?.click();
};

if (typeof document !== 'undefined') {
  document.addEventListener('astro:before-preparation', (event) => prepareChange(event as TransitionBeforePreparationEvent));
  // Sent for every step back, before Astro changes the page
  document.addEventListener('everspass:back', () => {
    isGoingBack = true;
  });
  const startMoving = (event: Event) => {
    isGoingBack = false;
    if (moving && event.type === 'pointerdown' && event.target === document.documentElement) {
      // An open window would take it for a tap outside and close
      event.stopImmediatePropagation();
    }
  };
  window.addEventListener('click', (event) => void passOnTap(event), { capture: true });
  window.addEventListener('pointerdown', startMoving, { capture: true });
  window.addEventListener('keydown', startMoving, { capture: true });
}
