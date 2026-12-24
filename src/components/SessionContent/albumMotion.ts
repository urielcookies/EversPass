import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

const EASE_OUT = 'cubic-bezier(0.16, 1, 0.3, 1)';
const EASE_IN = 'cubic-bezier(0.5, 0, 0.9, 0.4)';
const THROW_MS = 380;
const SLIDE_MS = 450;

const prefersReducedMotion = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Tosses an album off the page and leaves it hidden. Returns how to bring it back. */
export const throwAway = async (card: Element | null | undefined): Promise<() => void> => {
  if (!card || prefersReducedMotion()) {
    return () => {};
  }
  const animation = card.animate(
    [
      { opacity: 1, transform: 'none' },
      { opacity: 1, transform: 'translateY(-8px) rotate(-1.5deg)', offset: 0.25, easing: EASE_IN },
      { opacity: 0, transform: 'translateY(110px) rotate(9deg) scale(0.9)' },
    ],
    { duration: THROW_MS, easing: 'ease-out', fill: 'forwards' },
  );
  // Rejects if the card is removed first, which is fine: there is nothing left to show.
  await animation.finished.catch(() => undefined);
  return () => animation.cancel();
};

/** Slides everything marked with data-slide to its new place whenever the albums change. */
export const useSliding = (containerRef: RefObject<HTMLElement | null>, albumsKey: string): void => {
  const placesRef = useRef(new Map<string, { left: number; top: number }>());
  const lastKeyRef = useRef(albumsKey);

  const measure = () => {
    const places = new Map<string, { left: number; top: number }>();
    const items = containerRef.current?.querySelectorAll<HTMLElement>('[data-slide]') ?? [];
    items.forEach((item) => {
      // Hidden items have no place, and offsets ignore scrolling and running animations.
      if (item.offsetParent) {
        places.set(item.dataset.slide ?? '', { left: item.offsetLeft, top: item.offsetTop });
      }
    });
    return { items, places };
  };

  useLayoutEffect(() => {
    const { items, places } = measure();
    const previous = placesRef.current;
    placesRef.current = places;
    const hasChanged = lastKeyRef.current !== albumsKey;
    lastKeyRef.current = albumsKey;
    if (!hasChanged || prefersReducedMotion()) {
      return;
    }
    items.forEach((item) => {
      const before = previous.get(item.dataset.slide ?? '');
      const after = places.get(item.dataset.slide ?? '');
      if (!before || !after) {
        return;
      }
      const x = before.left - after.left;
      const y = before.top - after.top;
      if (x !== 0 || y !== 0) {
        item.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }], {
          duration: SLIDE_MS,
          easing: EASE_OUT,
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
