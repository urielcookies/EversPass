import { navigate, type TransitionBeforePreparationEvent } from 'astro:transitions/client';
import { prefersLessMotion } from '@/lib/preferences';
import { loadStyles, MAX_PAGE_AGE_MS, parsePage } from '@/lib/readyPages';

/** Set while a tab's page slides in, with the side it goes to. See global.css. */
const MOVING = 'data-tab-moving';
/** The page that was just opened goes first. */
const LOAD_AFTER_MS = 800;
/** Longer than this and the page slides in with its ghost, instead of the tap seeming stuck. */
const MAX_WAIT_MS = 200;
/** Lists come from the internet or this device, so the place someone left can take a moment to exist. */
const MAX_PLACE_MS = 3000;

interface Place {
  page: number;
  /** The photo editor's list scrolls inside the page. */
  list: number;
}

interface Change {
  path: string;
  side: 'next' | 'back';
}

const readyPages = new Map<string, { html: string; loadedAt: number }>();
const places = new Map<string, Place>();
let change: Change | null = null;
let moving: ViewTransition | null = null;
let stopPlacing: (() => void) | undefined;

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const getBar = (): HTMLElement | null => document.getElementById('app-tabs');
const getList = (): HTMLElement | null => document.querySelector<HTMLElement>('main [data-photo-scroll]');

/** The Albums tab has two links, and only the one for this person shows. */
const getLinks = (): HTMLAnchorElement[] => {
  const bar = getBar();
  return bar && getComputedStyle(bar).display !== 'none'
    ? [...bar.querySelectorAll('a')].filter((link) => getComputedStyle(link).display !== 'none')
    : [];
};

/** Asks everything that would hold up closing the page, like a photo that is still being added. */
const isUnfinished = (): boolean => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));

const getReadyPage = (path: string): string | null => {
  const page = readyPages.get(path);
  return page && Date.now() - page.loadedAt < MAX_PAGE_AGE_MS ? page.html : null;
};

/** Only the page itself and its styles. The code of the editors is big, so it waits until someone goes there. */
const loadPage = async (path: string): Promise<void> => {
  try {
    const response = await fetch(path);
    const html = await response.text();
    const page = parsePage(html);
    if (response.ok && !response.redirected && !page.documentElement.hasAttribute('data-saved-copy')) {
      loadStyles(page);
      readyPages.set(path, { html, loadedAt: Date.now() });
    }
  } catch {
    // It loads on the tap instead
  }
};

const loadOthers = (): void => {
  const { connection } = navigator as Navigator & { connection?: { saveData?: boolean } };
  if (connection?.saveData || !navigator.onLine) {
    return;
  }
  getLinks()
    .map(({ pathname }) => pathname)
    .filter((path) => path !== window.location.pathname && !getReadyPage(path))
    .forEach((path) => void loadPage(path));
};

const scrollBack = ({ page, list }: Place): boolean => {
  window.scrollTo({ top: page, behavior: 'instant' });
  getList()?.scrollTo({ top: list, behavior: 'instant' });
  return Math.abs(window.scrollY - page) < 2 && Math.abs((getList()?.scrollTop ?? 0) - list) < 2;
};

/** Tries until the page is long enough again, or until someone scrolls. */
const returnTo = (place: Place): void => {
  stopPlacing?.();
  if (scrollBack(place)) {
    return;
  }
  const end = Date.now() + MAX_PLACE_MS;
  const events = ['pointerdown', 'wheel', 'keydown'];
  const timer = window.setInterval(() => {
    if (scrollBack(place) || Date.now() > end) {
      stopPlacing?.();
    }
  }, 50);
  stopPlacing = () => {
    window.clearInterval(timer);
    events.forEach((name) => window.removeEventListener(name, stop, true));
    stopPlacing = undefined;
  };
  const stop = stopPlacing;
  events.forEach((name) => window.addEventListener(name, stop, true));
};

const isWaiting = (): boolean => {
  const ghost = document.querySelector('.page-loading-ghost');
  return ghost !== null && getComputedStyle(ghost).display !== 'none';
};

/** Most pages are there within a few frames, and then the ghost never shows. */
const waitForPage = async (): Promise<void> => {
  const end = Date.now() + MAX_WAIT_MS;
  // Before the first React part of a visit, its code only starts after the change
  while (customElements.get('astro-island') && isWaiting() && Date.now() < end) {
    await pause(16);
  }
};

const slide = ({ path, side }: Change): void => {
  const root = document.documentElement;
  // Left over from a tap that another one stopped
  Reflect.deleteProperty(document, 'startViewTransition');
  const start = document.startViewTransition;
  const place = places.get(path);
  const finishPage = () => place && returnTo(place);
  if (typeof start !== 'function') {
    document.addEventListener('astro:after-swap', finishPage, { once: true });
    return;
  }
  document.startViewTransition = (options) => {
    Reflect.deleteProperty(document, 'startViewTransition');
    const update = typeof options === 'function' ? options : () => undefined;
    if (prefersLessMotion()) {
      const done = Promise.resolve().then(update).then(finishPage);
      return { updateCallbackDone: done, ready: done, finished: done, skipTransition: () => undefined, types: new Set() } as unknown as ViewTransition;
    }
    root.setAttribute(MOVING, side);
    const transition = start.call(document, async () => {
      await update();
      // Changing the page also replaces this
      root.setAttribute(MOVING, side);
      await waitForPage();
      finishPage();
    });
    moving = transition;
    const finish = () => {
      if (moving === transition) {
        moving = null;
        root.removeAttribute(MOVING);
      }
    };
    transition.finished.then(finish, finish);
    // Another tap skips the slide, which isn't a problem
    transition.ready.catch(() => {});
    return transition;
  };
};

const mark = (link: HTMLAnchorElement): void => {
  getBar()?.querySelectorAll('a').forEach((other) => other.removeAttribute('aria-current'));
  link.setAttribute('aria-current', 'page');
};

const handleTap = (event: MouseEvent): void => {
  const link = event.target instanceof Element ? event.target.closest('a') : null;
  if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
    return;
  }
  const { pathname } = window.location;
  if (link.pathname === pathname) {
    event.preventDefault();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    getList()?.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }
  const links = getLinks();
  const from = links.findIndex((other) => other.hasAttribute('aria-current'));
  const to = links.indexOf(link);
  // An open album shrinks back into the list by itself
  if (from === to) {
    return;
  }
  if (isUnfinished()) {
    link.setAttribute('data-astro-reload', '');
    return;
  }
  event.preventDefault();
  if (links[from]?.pathname === pathname) {
    places.set(pathname, { page: window.scrollY, list: getList()?.scrollTop ?? 0 });
  }
  stopPlacing?.();
  mark(link);
  void navigate(link.href, { sourceElement: link, info: { path: link.pathname, side: to > from ? 'next' : 'back' } satisfies Change });
};

/** The phone's back button used to load the page before, which asks first. Now that page can already be here. */
const watchBack = (): void => {
  const getStep = () => ({ path: window.location.pathname, index: Number(window.history.state?.index ?? 0) });
  let current = getStep();
  let asked: string | null = null;
  document.addEventListener('astro:page-load', () => {
    current = getStep();
  });
  document.addEventListener('everspass:back', (event) => {
    if (asked) {
      event.preventDefault();
      event.stopImmediatePropagation();
      window.location.assign(asked);
      asked = null;
      return;
    }
    const { path, index } = getStep();
    if (path !== current.path && index !== current.index && isUnfinished()) {
      event.preventDefault();
      event.stopImmediatePropagation();
      asked = window.location.href;
      window.history.go(current.index - index);
    }
  });
};

const nextFrame = (): Promise<number> => new Promise((resolve) => requestAnimationFrame(resolve));

/** While the pages move, browsers send taps to the page itself, so the bar would miss a fast second one. */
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

const attach = (): void => getBar()?.addEventListener('click', handleTap);

/** Runs once. The bar is a new one on every page. */
export const initTabs = (): void => {
  const page: Window & { hasTabs?: boolean } = window;
  if (page.hasTabs) {
    return;
  }
  page.hasTabs = true;
  const version = document.documentElement.dataset.appVersion;

  document.addEventListener('astro:before-preparation', (event) => {
    const next = event as TransitionBeforePreparationEvent;
    change = (next.info as Change | undefined)?.side ? (next.info as Change) : null;
    if (!change) {
      return;
    }
    const html = getReadyPage(change.path);
    const load = next.loader;
    next.loader = async () => {
      if (html) {
        next.newDocument = parsePage(html);
      } else {
        await load();
      }
      // After an update, a full load brings the new code
      if (!next.defaultPrevented && next.newDocument.documentElement.dataset.appVersion !== version) {
        next.preventDefault();
      }
    };
  });
  document.addEventListener('astro:after-preparation', () => {
    if (change) {
      slide(change);
    }
  });
  document.addEventListener('astro:after-swap', attach);
  document.addEventListener('astro:page-load', () => setTimeout(loadOthers, LOAD_AFTER_MS));
  window.addEventListener('click', (event) => void passOnTap(event), { capture: true });
  watchBack();
  attach();
};
