import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

const EASE = 'cubic-bezier(0.45, 0, 0.35, 1)';
const THROW_MS = 650;
const SLIDE_MS = 700;

const prefersReducedMotion = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Drops an album while it fades away and leaves it hidden. Returns how to bring it back. */
export const throwAway = async (card: Element | null | undefined): Promise<() => void> => {
  if (!card || prefersReducedMotion()) {
    return () => {};
  }
  // The fade has its own timing, so the album is gone before it stops moving
  const animations = [
    card.animate(
      [
        { transform: 'none', zIndex: 1 },
        { transform: 'translateY(90px) rotate(4deg) scale(0.95)', zIndex: 1 },
      ],
      { duration: THROW_MS, easing: EASE, fill: 'forwards' },
    ),
    card.animate([{ opacity: 1 }, { opacity: 1, offset: 0.15 }, { opacity: 0, offset: 0.9 }, { opacity: 0 }], {
      duration: THROW_MS,
      fill: 'forwards',
    }),
  ];
  // Rejects if the card is removed first, which is fine: there is nothing left to show.
  await Promise.all(animations.map(({ finished }) => finished)).catch(() => undefined);
  return () => animations.forEach((animation) => animation.cancel());
};

/** Slides everything marked with data-slide to its new place whenever the albums change. */
export const useSliding = (containerRef: RefObject<HTMLElement | null>, albumsKey: string): void => {
  const placesRef = useRef(new Map<string, { left: number; top: number }>());
  const lastKeyRef = useRef(albumsKey);
  const heightRef = useRef(0);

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
    const height = containerRef.current?.offsetHeight ?? 0;
    const previousHeight = heightRef.current;
    heightRef.current = height;
    const hasChanged = lastKeyRef.current !== albumsKey;
    lastKeyRef.current = albumsKey;
    if (!hasChanged || prefersReducedMotion()) {
      return;
    }
    if (height !== previousHeight) {
      // Keeps what comes after the albums, like the footer, moving along with them
      containerRef.current?.animate([{ height: `${previousHeight}px` }, { height: `${height}px` }], {
        duration: SLIDE_MS,
        easing: EASE,
      });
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
          easing: EASE,
        });
      }
    });
  });

  useEffect(() => {
    const handleResize = () => {
      placesRef.current = measure().places;
      heightRef.current = containerRef.current?.offsetHeight ?? 0;
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
    // Measuring only reads refs, so it never goes stale.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
};
