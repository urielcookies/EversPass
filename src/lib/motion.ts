import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { prefersLessMotion } from '@/lib/preferences';

/** Quick at first, and then it settles. For things that arrive. */
export const ARRIVE = 'cubic-bezier(0.16, 1, 0.3, 1)';
/** For things that go from one place to another. */
export const GLIDE = 'cubic-bezier(0.3, 0, 0.1, 1)';
const GLIDE_MS = 420;

/** The photo and video editors set this while they close, and move everything themselves. */
const CLOSING = 'data-editor-closing';

interface Timing {
  duration?: number;
  delay?: number;
}

/** Brings something in from how it is described to how it looks normally. */
export const arrive = (element: Element | null | undefined, from: Keyframe, { duration = 320, delay = 0 }: Timing = {}): void => {
  if (element && !prefersLessMotion()) {
    element.animate([from, {}], { duration, delay, easing: ARRIVE, fill: 'backwards' });
  }
};

/** The buttons of a row come in one after another, from the side they are on. */
export const arriveInTurn = (elements: Iterable<Element>, from: Keyframe): void => {
  [...elements].forEach((element, index) => arrive(element, from, { delay: Math.min(index, 10) * 16 }));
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
  if (!home || prefersLessMotion() || document.documentElement.hasAttribute(CLOSING)) {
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

/** Slides everything marked with data-glide to its new place when the list changes. New ones grow into theirs. */
export const useGlide = (containerRef: RefObject<HTMLElement | null>, listKey: string): void => {
  const placesRef = useRef<Map<string, { left: number; top: number }> | null>(null);
  const lastKeyRef = useRef(listKey);

  const measure = () => {
    const items = [...(containerRef.current?.querySelectorAll<HTMLElement>('[data-glide]') ?? [])];
    // Offsets don't notice scrolling or what is moving right now
    return { items, places: new Map(items.map((item) => [item.dataset.glide ?? '', { left: item.offsetLeft, top: item.offsetTop }])) };
  };

  useLayoutEffect(() => {
    const { items, places } = measure();
    const previous = placesRef.current;
    placesRef.current = places;
    const hasChanged = lastKeyRef.current !== listKey;
    lastKeyRef.current = listKey;
    if (!previous || !hasChanged || prefersLessMotion() || document.documentElement.hasAttribute(CLOSING)) {
      return;
    }
    items.forEach((item) => {
      const before = previous.get(item.dataset.glide ?? '');
      const after = places.get(item.dataset.glide ?? '');
      if (!before) {
        if (!isOnScreen(item)) {
          return;
        }
        arrive(item, { opacity: 0, transform: 'scale(0.86)' }, { duration: GLIDE_MS });
      } else if (after && (before.left !== after.left || before.top !== after.top)) {
        const [x, y] = [before.left - after.left, before.top - after.top];
        if (!isOnScreen(item) && !isOnScreen(item, x, y)) {
          return;
        }
        item.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }], {
          duration: GLIDE_MS,
          easing: GLIDE,
        });
      }
    });
  });

  useEffect(() => {
    const handleResize = () => {
      placesRef.current = measure().places;
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
    // Measuring only reads refs, so it never goes stale.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
};

/** Takes something out of a list, and says when it's gone. */
export const shrinkAway = async (element: Element | null | undefined): Promise<void> => {
  if (!element || prefersLessMotion() || !isOnScreen(element)) {
    return;
  }
  await element
    .animate([{}, { opacity: 0, transform: 'scale(0.86)' }], { duration: 200, easing: 'ease-in', fill: 'forwards' })
    .finished.catch(() => undefined);
};
