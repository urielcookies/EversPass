import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { prefersLessMotion } from '@/lib/preferences';

/** Quick at first, and then it settles. For things that arrive. */
export const ARRIVE = 'cubic-bezier(0.16, 1, 0.3, 1)';
/** For things that go from one place to another. */
export const GLIDE = 'cubic-bezier(0.3, 0, 0.1, 1)';
/** Like something that is pushed up with a finger: it starts right away, and slows down for a long time. */
export const RISE = 'cubic-bezier(0.32, 0.72, 0, 1)';
export const RISE_MS = 440;
const GLIDE_MS = 420;
const SHRINK_MS = 200;
/** The others start moving just before what was removed is gone. */
const CLOSE_GAP_AFTER_MS = 120;

/** The photo and video editors set this while they close, and move everything themselves. */
const CLOSING = 'data-editor-closing';
const FADING = 'data-screen-fading';

/** Then everything already moves as one picture. */
const isScreenMoving = (): boolean => document.documentElement.matches(`[${CLOSING}], [${FADING}]`);

interface Timing {
  duration?: number;
  delay?: number;
  easing?: string;
}

/** Brings something in from how it is described to how it looks normally. */
export const arrive = (element: Element | null | undefined, from: Keyframe, { duration = 320, delay = 0, easing = ARRIVE }: Timing = {}): void => {
  if (element && !prefersLessMotion()) {
    element.animate([from, {}], { duration, delay, easing, fill: 'backwards' });
  }
};

/** The buttons of a row come in one after another, from the side they are on. */
export const arriveInTurn = (elements: Iterable<Element>, from: Keyframe, timing: Omit<Timing, 'delay'> = {}): void => {
  [...elements].forEach((element, index) => arrive(element, from, { ...timing, delay: Math.min(index, 10) * 16 }));
};

/** Lets something glide up into its place whenever it shows something else. */
export const useRise = (ref: RefObject<HTMLElement | null>, shown: string): void => {
  const lastRef = useRef(shown);
  useLayoutEffect(() => {
    if (lastRef.current !== shown) {
      lastRef.current = shown;
      arrive(ref.current, { opacity: 0, transform: 'translateY(20px)' }, { duration: RISE_MS, easing: RISE });
    }
  }, [ref, shown]);
};

interface LeaveOptions {
  to: Keyframe;
  duration?: number;
  /** Where the copy goes. Without it, right where it was. */
  parent?: HTMLElement;
}

/** React takes things off the page at once, so a lifeless copy stays behind for a moment and leaves softly. */
export const leaveCopy = (element: HTMLElement, { to, duration = 180, parent }: LeaveOptions): void => {
  const home = parent ?? element.parentElement;
  if (!home || prefersLessMotion() || isScreenMoving()) {
    return;
  }
  const copy = element.cloneNode(true) as HTMLElement;
  copy.inert = true;
  copy.setAttribute('aria-hidden', 'true');
  copy.setAttribute('data-leaving', '');
  [copy, ...copy.querySelectorAll('*')].forEach((part) =>
    ['id', 'role', 'name', 'data-clip', 'data-handle', 'data-state', 'autofocus'].forEach((attribute) => part.removeAttribute(attribute)),
  );
  // Copies of these come out empty
  const drawings = element.querySelectorAll('canvas');
  copy.querySelectorAll('canvas').forEach((canvas, index) => {
    const drawing = drawings[index];
    if (drawing.width > 0 && drawing.height > 0) {
      canvas.getContext('2d')?.drawImage(drawing, 0, 0);
    }
  });
  const videos = element.querySelectorAll('video');
  copy.querySelectorAll('video').forEach((video, index) => {
    const { videoWidth, videoHeight, clientWidth, clientHeight } = videos[index];
    const picture = document.createElement('canvas');
    Object.assign(picture, { width: videoWidth, height: videoHeight, className: video.className });
    Object.assign(picture.style, { width: `${clientWidth}px`, height: `${clientHeight}px`, objectFit: 'contain' });
    if (videoWidth > 0) {
      picture.getContext('2d')?.drawImage(videos[index], 0, 0);
    }
    video.replaceWith(picture);
  });
  if (!parent && getComputedStyle(element).position !== 'absolute') {
    const { offsetLeft, offsetTop, offsetWidth, offsetHeight } = element;
    Object.assign(copy.style, { position: 'absolute', margin: '0', left: `${offsetLeft}px`, top: `${offsetTop}px`, width: `${offsetWidth}px`, height: `${offsetHeight}px` });
  }
  // After React is done, and only if the place where it was is still there
  queueMicrotask(() => {
    if (!home.isConnected) {
      return;
    }
    home.append(copy);
    const remove = () => copy.remove();
    copy.animate([{}, to], { duration, easing: 'ease-in', fill: 'forwards' }).finished.then(remove, remove);
  });
};

interface SoftOptions extends Timing {
  from: Keyframe;
  to?: Keyframe;
  leaveDuration?: number;
  parent?: () => HTMLElement;
}

/** Something that comes in softly when it shows up, and leaves the same way. */
export const useSoftly = (ref: RefObject<HTMLElement | null>, options: SoftOptions): void => {
  const optionsRef = useRef(options);
  useLayoutEffect(() => {
    const element = ref.current;
    const { from, to = from, leaveDuration, parent, ...timing } = optionsRef.current;
    if (!element) {
      return;
    }
    arrive(element, from, timing);
    return () => leaveCopy(element, { to, duration: leaveDuration, parent: parent?.() });
  }, [ref]);
};

const isOnScreen = (element: Element, x = 0, y = 0): boolean => {
  const { left, top, right, bottom } = element.getBoundingClientRect();
  return bottom + y > 0 && top + y < window.innerHeight && right + x > 0 && left + x < window.innerWidth;
};

interface Place {
  element: HTMLElement;
  list: HTMLElement | null;
  left: number;
  top: number;
  width: number;
  height: number;
}

/** What scrolls a list, which can move it too when the list gets shorter. */
const findScroller = (element: Element | null): Element | null => {
  for (let parent = element; parent; parent = parent.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(parent).overflow) && parent.scrollHeight > parent.clientHeight) {
      return parent;
    }
  }
  return document.scrollingElement;
};

/** React is done with it, so the thing itself shrinks away where it was. A copy could lose its picture. */
const shrinkAway = ({ element, list, left, top, width, height }: Place, container: HTMLElement): void => {
  const home = list?.isConnected ? list : container;
  element.inert = true;
  element.setAttribute('aria-hidden', 'true');
  [element, ...element.querySelectorAll('*')].forEach((part) =>
    ['id', 'data-glide', 'data-photo-tile'].forEach((attribute) => part.removeAttribute(attribute)),
  );
  Object.assign(element.style, {
    position: 'absolute',
    margin: '0',
    left: `${left}px`,
    top: `${top}px`,
    width: `${width}px`,
    height: `${height}px`,
    pointerEvents: 'none',
  });
  home.append(element);
  const remove = () => element.remove();
  element
    .animate([{}, { opacity: 0, transform: 'scale(0.86)' }], { duration: SHRINK_MS, easing: 'ease-in', fill: 'forwards' })
    .finished.then(remove, remove);
};

/**
 * Slides everything marked with data-glide to its new place when the list changes. New ones grow into theirs, and
 * removed ones shrink away first. The list has to be positioned, so they stay where they were.
 */
export const useGlide = (containerRef: RefObject<HTMLElement | null>, listKey: string): void => {
  const placesRef = useRef<Map<string, Place> | null>(null);
  const lastKeyRef = useRef(listKey);
  const scrollRef = useRef({ left: 0, top: 0 });

  const measure = (): Map<string, Place> =>
    new Map(
      [...(containerRef.current?.querySelectorAll<HTMLElement>('[data-glide]') ?? [])].map((element) => [
        element.dataset.glide ?? '',
        {
          element,
          list: element.parentElement,
          // Offsets don't notice scrolling or what is moving right now
          left: element.offsetLeft,
          top: element.offsetTop,
          width: element.offsetWidth,
          height: element.offsetHeight,
        },
      ]),
    );

  useLayoutEffect(() => {
    const container = containerRef.current;
    const places = measure();
    const previous = placesRef.current;
    const scrolled = scrollRef.current;
    const scroller = findScroller(container);
    placesRef.current = container ? places : null;
    scrollRef.current = { left: scroller?.scrollLeft ?? 0, top: scroller?.scrollTop ?? 0 };
    const hasChanged = lastKeyRef.current !== listKey;
    lastKeyRef.current = listKey;
    if (!container || !previous || !hasChanged || prefersLessMotion() || isScreenMoving()) {
      return;
    }
    const removed = [...previous].filter(([id, { element, width }]) => !places.has(id) && !element.isConnected && width > 0);
    removed.forEach(([, place]) => shrinkAway(place, container));
    const delay = removed.length > 0 ? CLOSE_GAP_AFTER_MS : 0;
    // A shorter list can't stay scrolled as far down
    const pulledX = scrollRef.current.left - scrolled.left;
    const pulledY = scrollRef.current.top - scrolled.top;

    places.forEach((after, id) => {
      const { element } = after;
      const before = previous.get(id);
      if (!before) {
        if (isOnScreen(element)) {
          arrive(element, { opacity: 0, transform: 'scale(0.86)' }, { duration: GLIDE_MS, delay });
        }
        return;
      }
      const x = before.left - after.left + pulledX;
      const y = before.top - after.top + pulledY;
      const scale = before.width / after.width;
      const isResized = Math.abs(scale - before.height / after.height) < 0.05 && Math.abs(scale - 1) > 0.005;
      if ((x === 0 && y === 0 && !isResized) || (!isOnScreen(element) && !isOnScreen(element, x, y))) {
        return;
      }
      element.animate(
        [
          { transform: `translate(${x}px, ${y}px) scale(${isResized ? scale : 1})`, transformOrigin: '0 0' },
          { transform: 'none', transformOrigin: '0 0' },
        ],
        { duration: GLIDE_MS, delay, easing: GLIDE, fill: 'backwards' },
      );
    });
  });

  useEffect(() => {
    // Lists in a window only show up after it does
    const frame = requestAnimationFrame(() => {
      placesRef.current ??= containerRef.current && measure();
    });
    const handleResize = () => {
      placesRef.current = measure();
    };
    const handleScroll = ({ target }: Event) => {
      const scroller = findScroller(containerRef.current);
      if (scroller && target === (scroller === document.scrollingElement ? document : scroller)) {
        scrollRef.current = { left: scroller.scrollLeft, top: scroller.scrollTop };
      }
    };
    window.addEventListener('resize', handleResize);
    document.addEventListener('scroll', handleScroll, { capture: true, passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', handleResize);
      document.removeEventListener('scroll', handleScroll, { capture: true });
    };
    // Measuring only reads refs, so it never goes stale.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
};

const MAX_COVERED_MS = 450;

/** The question something was removed from would still be fading on top of it. */
export const waitForClosed = async (): Promise<void> => {
  const end = Date.now() + MAX_COVERED_MS;
  while (document.querySelector('[role="dialog"], [role="menu"], body > [data-leaving]') && Date.now() < end) {
    await new Promise((resolve) => setTimeout(resolve, 8));
  }
};

/** Changes one whole screen for another, for example when the last photo is gone. */
export const fadeBetween = async (change: () => void): Promise<void> => {
  const root = document.documentElement;
  if (typeof document.startViewTransition !== 'function' || prefersLessMotion() || isScreenMoving()) {
    change();
    return;
  }
  root.setAttribute(FADING, '');
  const transition = document.startViewTransition(() => flushSync(change));
  const finish = () => root.removeAttribute(FADING);
  // Skipped when the tab is hidden, which is fine: the page still changes
  transition.ready.catch(() => undefined);
  transition.finished.then(finish, finish);
  await transition.updateCallbackDone.catch(() => undefined);
};
