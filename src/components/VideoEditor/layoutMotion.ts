import { useEffect, type RefObject } from 'react';
import { arrive, RISE, RISE_MS } from '@/lib/motion';
import { prefersLessMotion } from '@/lib/preferences';

const GLIDING = 'data-video-gliding';
/** A change that comes later than this wasn't made by the tap. */
const FRESH_MS = 900;
/** A finger that goes further than this drags something, which already moves by itself. In pixels. */
const DRAG = 8;
/** Smaller moves aren't worth it. In pixels. */
const LEAST = 3;

interface Before {
  time: number;
  x: number;
  y: number;
  frame: DOMRect;
  parts: Map<Element, DOMRect>;
}

/** The timeline and the tools under it, but not the tabs, which always stay. */
const PARTS = '[data-video-tools] > :not(nav)';
/** Where new things come from. Panels next to the video come from their side, and tools at the bottom from below. */
const COMES_FROM: [string, string][] = [
  ['[data-video-values]', 'translateX(28px)'],
  ['[data-video-media], nav', 'translateX(-28px)'],
  ['header', 'translateY(-20px)'],
  ['*', 'translateY(36px)'],
];

/**
 * Tools that open next to the video make it smaller, and move the timeline. All of that glides there at the same speed,
 * from where it was when someone tapped. It only moves pictures of them, so the page is laid out just once.
 */
export const useLayoutMotion = (rootRef: RefObject<HTMLElement | null>, frameRef: RefObject<HTMLElement | null>): void => {
  useEffect(() => {
    const root = rootRef.current;
    if (!root) {
      return undefined;
    }
    let before: Before | null = null;
    /** One tap can change sizes several times before anything is drawn. */
    let drawnAt: CSSNumberish | null = null;
    let running: Animation[] = [];

    const remember = ({ clientX, clientY, target }: MouseEvent) => {
      const frame = frameRef.current;
      // Whoever grabs something in the video or on the timeline needs it where it really is
      if (target instanceof Element && target.closest('[data-editor-frame], [data-video-tools] > :not([data-comes-up], nav)')) {
        running.forEach((animation) => animation.finish());
      }
      if (!frame || prefersLessMotion()) {
        return;
      }
      before = {
        time: performance.now(),
        x: clientX,
        y: clientY,
        frame: frame.getBoundingClientRect(),
        parts: new Map([...root.querySelectorAll(PARTS)].map((part) => [part, part.getBoundingClientRect()])),
      };
      drawnAt = null;
    };
    const rememberKey = (event: MouseEvent) => {
      // Clicks of a finger or a mouse were already seen when they began
      if (event.detail === 0) {
        remember(event);
      }
    };
    const forgetDrag = ({ clientX, clientY, buttons }: PointerEvent) => {
      if (before && buttons > 0 && Math.hypot(clientX - before.x, clientY - before.y) > DRAG) {
        before = null;
      }
    };

    const play = (element: Element, frames: Keyframe[]): Animation => {
      const animation = element.animate(frames, { duration: RISE_MS, easing: RISE });
      running.push(animation);
      return animation;
    };
    const moveFrame = (frame: HTMLElement, from: DOMRect) => {
      const to = frame.getBoundingClientRect();
      if (from.width === 0 || to.width === 0) {
        return;
      }
      const scale = from.width / to.width;
      const [x, y] = [from.left - to.left, from.top - to.top];
      // Another shape has a movement of its own
      const isSameShape = Math.abs(scale - from.height / to.height) < 0.03;
      if (isSameShape && (Math.abs(x) >= LEAST || Math.abs(y) >= LEAST || Math.abs(from.width - to.width) >= LEAST)) {
        // Its area is smaller already, and would cut it off
        root.setAttribute(GLIDING, '');
        const land = () => running.includes(flight) && root.removeAttribute(GLIDING);
        const flight = play(frame, [{ transform: `translate(${x}px, ${y}px) scale(${scale})`, transformOrigin: '0 0' }, { transform: 'none', transformOrigin: '0 0' }]);
        flight.finished.then(land, () => undefined);
      }
    };
    const movePart = (part: HTMLElement, from: DOMRect | undefined) => {
      const to = part.getBoundingClientRect();
      if (!from || to.height === 0) {
        return;
      }
      if (from.height === 0) {
        play(part, [{ opacity: 0, transform: 'translateY(36px)' }, {}]);
        return;
      }
      const y = from.top - to.top;
      if (Math.abs(y) < LEAST) {
        return;
      }
      // What comes up from below doesn't cover what is under it yet
      const hidden = part.hasAttribute('data-comes-up') && y > 0 ? y : 0;
      play(part, [{ transform: `translateY(${y}px)`, clipPath: `inset(0 0 ${hidden}px 0)` }, { transform: 'none', clipPath: 'inset(0 0 0 0)' }]);
    };

    const move = () => {
      const frame = frameRef.current;
      const now = document.timeline.currentTime;
      if (!before || !frame || (drawnAt === null ? performance.now() - before.time > FRESH_MS : drawnAt !== now)) {
        return;
      }
      drawnAt = now;
      running.forEach((animation) => animation.cancel());
      running = [];
      root.removeAttribute(GLIDING);
      moveFrame(frame, before.frame);
      for (const part of root.querySelectorAll<HTMLElement>(PARTS)) {
        movePart(part, before.parts.get(part));
      }
    };

    const sizes = new ResizeObserver(move);
    const watch = () => {
      if (frameRef.current) {
        sizes.observe(frameRef.current);
      }
      root.querySelectorAll(PARTS).forEach((part) => sizes.observe(part));
    };
    const added = new MutationObserver((changes) => {
      changes
        .flatMap(({ addedNodes }) => [...addedNodes])
        .forEach((node) => {
          if (!(node instanceof HTMLElement) || node.matches('input, [data-leaving]') || node.getAnimations().length > 0 || getComputedStyle(node).position === 'fixed' || getComputedStyle(node).pointerEvents === 'none') {
            return;
          }
          const [, transform] = COMES_FROM.find(([kind]) => node.matches(kind)) ?? [];
          arrive(node, { opacity: 0, transform }, { duration: RISE_MS, easing: RISE });
        });
      watch();
    });
    watch();
    added.observe(root, { childList: true });
    root.querySelectorAll('[data-video-area]').forEach((area) => added.observe(area, { childList: true }));
    root.addEventListener('pointerdown', remember, true);
    root.addEventListener('click', rememberKey, true);
    root.addEventListener('pointermove', forgetDrag, true);
    return () => {
      sizes.disconnect();
      added.disconnect();
      root.removeEventListener('pointerdown', remember, true);
      root.removeEventListener('click', rememberKey, true);
      root.removeEventListener('pointermove', forgetDrag, true);
    };
  }, [frameRef, rootRef]);
};
