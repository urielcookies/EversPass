import { flushSync } from 'react-dom';
import type { TransitionBeforePreparationEvent } from 'astro:transitions/client';
import { prefersLessMotion } from '@/lib/preferences';

/**
 * An album's cover grows out of its card and shrinks back into it, and a photo does the same with its place in the
 * grid. The next view is only shown once its pictures are ready, so nothing flashes in between.
 */

/** Also stops the list from sliding by itself. */
export const MOVING = 'data-album-moving';
const PICTURE_NAME = 'album-picture';
/** Longer than this and the page shows its ghost instead of seeming stuck. */
const MAX_WAIT_MS = 450;
const MAX_IMAGE_WAIT_MS = 200;
/** Slow phones take a while to start the page's code. */
const MAX_FIND_MS = 5000;
/** Anything smaller is the browser's own bar. */
const MIN_KEYBOARD = 120;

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
  typeof document.startViewTransition === 'function' && !prefersLessMotion();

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
  const images = Array.from(document.querySelectorAll<HTMLImageElement>('main img, [role="dialog"] img')).filter(isOnScreen);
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
export const movePhoto = (
  findOld: () => Element | null | undefined,
  change: () => void,
  findNew: () => Element | null | undefined,
  isOpening: boolean,
): void => {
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
  document.documentElement.setAttribute(MOVING, isOpening ? 'photo opens' : 'photo');
  const transition = document.startViewTransition(async () => {
    const top = window.scrollY;
    flushSync(change);
    setName(before, '');
    const images = waitForImages();
    const nextTop = window.scrollY;
    // Safari already scrolls what it still shows of the last view, so the page only moves once the pictures are ready
    window.scrollTo({ top, behavior: 'instant' });
    await images;
    window.scrollTo({ top: nextTop, behavior: 'instant' });
    after = findNew();
    if (isMoving && after && isOnScreen(after)) {
      setName(after, PICTURE_NAME);
    }
  });
  finishWith(transition, () => [before, after]);
};

const waitForClosed = async (): Promise<void> => {
  const end = Date.now() + MAX_WAIT_MS;
  while (document.querySelector('[role="alertdialog"], [role="menu"]') && Date.now() < end) {
    await pause(8);
  }
};

const isNearScreen = (element: Element): boolean => {
  const { top, bottom, width } = element.getBoundingClientRect();
  return width > 0 && bottom > -window.innerHeight && top < window.innerHeight * 2;
};

/**
 * Takes an album off the list, or puts one back. It drops away while everything else glides to its new place, as
 * pictures, so text doesn't wobble and the page getting shorter doesn't make it jump.
 */
export const moveAlbums = async (change: () => void, removedId?: string): Promise<void> => {
  // The question or menu it came from would be fading on top
  await waitForClosed();
  if (!canAnimate() || document.documentElement.hasAttribute(MOVING)) {
    change();
    return;
  }
  const named = new Map<Element, string>();
  document.querySelectorAll<HTMLElement>('[data-slide]:not([data-slide="shared"]), #shared-albums').forEach((item, index) => {
    if (isNearScreen(item)) {
      named.set(item, removedId && item.dataset.slide === removedId ? 'album-removed' : `album-item-${index}`);
    }
  });
  const footer = document.querySelector('body > footer');
  if (footer) {
    named.set(footer, 'album-footer');
  }
  // Last, so albums that are scrolled under it stay under it
  const nav = document.querySelector('#main-nav');
  if (nav) {
    named.set(nav, 'album-nav');
  }
  named.forEach((name, element) => setName(element, name));
  document.documentElement.setAttribute(MOVING, 'list');
  const transition = document.startViewTransition(() => {
    flushSync(change);
    if (!document.querySelector('#my-albums')) {
      // A different screen now, which starts at its top
      window.scrollTo({ top: 0, behavior: 'instant' });
      document.documentElement.setAttribute(MOVING, 'swap last');
    }
  });
  finishWith(transition, () => Array.from(named.keys()));
  await transition.finished.catch(() => undefined);
};

/** What stays in place while photos scroll under it, which has to stay above them here too. */
const findBars = (): Element[] =>
  Array.from(document.querySelectorAll('#main-nav, [data-album-view] > *')).filter((element) => {
    const { position, opacity } = getComputedStyle(element);
    return ['fixed', 'sticky'].includes(position) && opacity !== '0' && isOnScreen(element);
  });

/**
 * Takes photos out of an album, or puts them back. They fade away together while the others glide to their new place.
 * Pass the photos that go, so nothing moves when none of them are around.
 */
export const movePhotos = async (removedIds: string[], change: () => void): Promise<void> => {
  // The question or menu it came from would be fading on top
  await waitForClosed();
  const isViewer = document.querySelector('[role="dialog"]') !== null;
  const findPhotos = () => Array.from(document.querySelectorAll<HTMLElement>('[data-photo-id]')).filter(isNearScreen);
  const isAround = removedIds.length === 0 || findPhotos().some(({ dataset }) => removedIds.includes(dataset.photoId ?? ''));
  if (!canAnimate() || document.documentElement.hasAttribute(MOVING) || !(isViewer || isAround)) {
    change();
    return;
  }

  const names = new Map<string | Element, string>();
  const named = new Set<Element>();
  const nameAll = (canAdd: boolean) => {
    const give = (element: Element, key: string | Element, kind: string) => {
      if (canAdd && !names.has(key)) {
        names.set(key, `${kind}-${names.size}`);
      }
      const name = names.get(key);
      if (name && element instanceof HTMLElement) {
        setName(element, name);
        element.style.setProperty('view-transition-class', kind);
        named.add(element);
      }
    };
    // Computers put photos in other rows, so they are found again by their id
    findPhotos().forEach((photo) => give(photo, `photo ${photo.dataset.photoId}`, 'album-photo'));
    document.querySelectorAll('#photo-grid > section').forEach((group) => {
      const heading = group.firstElementChild;
      if (heading && isNearScreen(heading)) {
        give(heading, `group ${group.getAttribute('aria-label')}`, 'album-heading');
      }
    });
    const footer = document.querySelector('body > footer');
    if (footer && isNearScreen(footer)) {
      give(footer, footer, 'album-footer');
    }
  };
  const nameBars = () => {
    findBars().forEach((bar) => {
      const name = names.get(bar) ?? `album-bar-${names.size}`;
      names.set(bar, name);
      setName(bar, name);
      if (bar instanceof HTMLElement) {
        bar.style.setProperty('view-transition-class', 'album-bar');
      }
      named.add(bar);
    });
  };
  const clearNames = () => {
    named.forEach((element) => {
      setName(element, '');
      if (element instanceof HTMLElement) {
        element.style.removeProperty('view-transition-class');
      }
    });
    named.clear();
  };

  // The viewer covers the album, so only what is in it changes
  if (!isViewer) {
    nameAll(true);
    nameBars();
  }
  document.documentElement.setAttribute(MOVING, 'photos');
  const hadPhotos = document.querySelector('#photo-grid') !== null;
  const transition = document.startViewTransition(async () => {
    clearNames();
    flushSync(change);
    if (hadPhotos && !document.querySelector('#photo-grid')) {
      window.scrollTo({ top: 0, behavior: 'instant' });
      document.documentElement.setAttribute(MOVING, 'photos swap');
    }
    await waitForImages();
    if (!isViewer) {
      nameAll(false);
      nameBars();
    }
  });
  finishWith(transition, () => []);
  await transition.finished.catch(() => undefined);
  clearNames();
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

/** Seen by the time it's added to the page, so it can be hidden before it's ever drawn. */
const findNewAlbum = (): Promise<HTMLElement | null> =>
  new Promise((resolve) => {
    const find = () => document.querySelector<HTMLElement>('[data-album-view]');
    const finish = () => {
      observer.disconnect();
      clearTimeout(timer);
      resolve(find());
    };
    const observer = new MutationObserver(() => {
      if (find()) {
        finish();
      }
    });
    const timer = setTimeout(finish, MAX_FIND_MS);
    observer.observe(document.documentElement, { childList: true, subtree: true });
    if (find()) {
      finish();
    }
  });

/** The keyboard pushes the page up, and lets go of it a moment after it's gone. */
const waitForKeyboard = async (): Promise<void> => {
  const end = Date.now() + MAX_WAIT_MS;
  const isInTheWay = () => {
    const { offsetTop, height, scale } = window.visualViewport ?? { offsetTop: 0, height: window.innerHeight, scale: 1 };
    return scale === 1 && (offsetTop > 1 || window.innerHeight - height > MIN_KEYBOARD);
  };
  while (isInTheWay() && Date.now() < end) {
    await pause(16);
  }
};

/** Comes in softly on its own, without a picture of the page before it. */
const fadeInAlbum = async (): Promise<void> => {
  if (!canAnimate()) {
    return;
  }
  const album = await findNewAlbum();
  if (!album) {
    return;
  }
  album.style.opacity = '0';
  await waitForKeyboard();
  window.scrollTo({ top: 0, behavior: 'instant' });
  album.style.opacity = '';
  album.animate({ opacity: [0, 1] }, { duration: 220, easing: 'ease-out' });
};

const changeWithoutMoving = (update: () => unknown, leftPage: LeftPage | undefined, isNew = false): ViewTransition => {
  const done = Promise.resolve()
    .then(update)
    .then(() => {
      if (leftPage) {
        showLeftPage(leftPage);
      }
      if (isNew) {
        void fadeInAlbum();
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
  const albumId = isOpening
    ? sourceElement?.closest<HTMLElement>('[data-slide]')?.dataset.slide
    : document.querySelector<HTMLElement>('[data-album-view]')?.dataset.albumView;
  const isNew = isOpening && !albumId;
  // The keyboard is still closing then, and Android's picture of the page can come out white
  const isKeyboardClosing = isNew && window.matchMedia('(any-pointer: coarse)').matches;
  const isMovingPage = canAnimate() && !isGoingBack && !isKeyboardClosing;
  const start = document.startViewTransition;

  document.startViewTransition = (options) => {
    Reflect.deleteProperty(document, 'startViewTransition');
    const update = typeof options === 'function' ? options : () => undefined;
    const content = Array.from(getIsland()?.childNodes ?? [], (node) => node.cloneNode(true));
    if (isOpening && !albumId) {
      // A new album isn't in what the list looked like
      leftPages.delete('list');
    } else {
      leftPages.set(isOpening ? 'list' : 'album', { address: getAddress(from), content, top: window.scrollY });
    }
    const known = leftPages.get(isOpening ? 'album' : 'list');
    const leftPage = known?.address === getAddress(to) ? known : undefined;
    if (!isMovingPage) {
      return changeWithoutMoving(update, leftPage, isKeyboardClosing);
    }

    const before = isOpening ? findCard(albumId) : findCover();
    const isMoving = before && isOnScreen(before);
    if (isMoving) {
      setName(before, PICTURE_NAME);
    }
    let after: Element | null = null;
    const root = document.documentElement;
    const kind = isNew ? 'swap' : 'album';
    const navs: (Element | null)[] = [];
    const nameNav = () => {
      const nav = isNew ? document.querySelector('#main-nav') : null;
      setName(nav, 'album-nav');
      navs.push(nav);
    };
    nameNav();
    root.setAttribute(MOVING, kind);

    const transition = start.call(document, async () => {
      await update();
      // Changing the page also replaces this
      root.setAttribute(MOVING, kind);
      nameNav();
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
    finishWith(transition, () => [before, after, ...navs]);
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
    // Everything that step changes starts before this
    setTimeout(() => {
      isGoingBack = false;
    });
  });
  const keepFromPage = (event: PointerEvent) => {
    if (moving && event.target === document.documentElement) {
      // An open window would take it for a tap outside and close
      event.stopImmediatePropagation();
    }
  };
  window.addEventListener('click', (event) => void passOnTap(event), { capture: true });
  window.addEventListener('pointerdown', keepFromPage, { capture: true });
}
