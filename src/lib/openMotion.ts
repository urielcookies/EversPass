import { ARRIVE, GLIDE } from '@/lib/motion';
import { prefersLessMotion } from '@/lib/preferences';

/**
 * Photos and videos grow out of their place in a list and shrink back into it, the same way in albums and both editors.
 * Closing an editor and opening a photo on a phone are done in global.css, with the same numbers.
 */
export const OPEN_MS = 520;
const CLOSE_MS = 340;
const HAND_OVER_MS = 120;
const BACKDROP_MS = 220;
/** In pixels. Rows in a list are rounded, which nobody can see. */
const SMALLEST_CUT = 1.5;
const NO_CUT = 'inset(0px)';

type Picture = HTMLImageElement | HTMLVideoElement;

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface FlyOptions {
  isClosing?: boolean;
  /** For a flight that already started. */
  duration?: number;
}

export interface Flight {
  /** Width divided by height of the whole picture. */
  ratio: number;
  startedAt: number;
  fly: (to: Box, options?: FlyOptions) => Promise<void>;
  /** What's behind it is there now. */
  dropBackdrop: () => void;
  /** Lets the real picture take over. */
  handOver: () => void;
  remove: () => void;
}

interface FlightOptions {
  from: Box;
  /** Above or under the site's menu. */
  layer: 'top' | 'under-menu';
  /** Classes with a color for the whole screen, which comes in or goes away on the way. */
  backdrop?: { className: string; isLeaving?: boolean };
}

const getSize = (picture: Picture): { width: number; height: number } =>
  picture instanceof HTMLVideoElement
    ? { width: picture.videoWidth, height: picture.videoHeight }
    : { width: picture.naturalWidth, height: picture.naturalHeight };

export const hasPicture = (element: Element | null | undefined): element is Picture =>
  (element instanceof HTMLImageElement || element instanceof HTMLVideoElement) && getSize(element).width > 0;

/** The most room something of this shape can have in the middle of a box. */
export const fitInside = ({ left, top, width, height }: Box, ratio: number): Box => {
  const fitted = Math.min(width, height * ratio);
  return { left: left + (width - fitted) / 2, top: top + (height - fitted / ratio) / 2, width: fitted, height: fitted / ratio };
};

/**
 * A copy of a picture that flies from one place to another over the page, so it stays smooth while the page behind it
 * is busy. Returns null when nothing should move.
 */
export const startFlight = (picture: Picture, { from, layer, backdrop }: FlightOptions): Flight | null => {
  const { width, height } = getSize(picture);
  if (prefersLessMotion() || width === 0 || from.width === 0) {
    return null;
  }
  const ratio = width / height;
  const whole = fitInside({ left: 0, top: 0, width: window.innerWidth, height: window.innerHeight }, ratio);
  const canvas = document.createElement('canvas');
  const sharpness = Math.min(1, (whole.width * window.devicePixelRatio) / width);
  canvas.width = Math.round(width * sharpness);
  canvas.height = Math.round(height * sharpness);
  canvas.getContext('2d')?.drawImage(picture, 0, 0, canvas.width, canvas.height);

  /** Covers the box, and cuts off what a list doesn't show either. */
  const getLook = (box: Box): { transform: string; cut: string | null } => {
    const scale = Math.max(box.width / whole.width, box.height / whole.height);
    const cutX = Math.max(0, (whole.width - box.width / scale) / 2);
    const cutY = Math.max(0, (whole.height - box.height / scale) / 2);
    return {
      transform: `translate(${box.left - cutX * scale}px, ${box.top - cutY * scale}px) scale(${scale})`,
      cut: Math.max(cutX, cutY) * scale > SMALLEST_CUT ? `inset(${cutY}px ${cutX}px)` : null,
    };
  };

  const cover = document.createElement('div');
  cover.inert = true;
  cover.setAttribute('aria-hidden', 'true');
  cover.setAttribute('data-flight', '');
  cover.className = `pointer-events-none fixed inset-0 overflow-hidden ${layer === 'top' ? 'z-[60]' : 'z-[45]'}`;
  const back = document.createElement('div');
  if (backdrop) {
    back.className = `absolute inset-0 ${backdrop.className}`;
    const fade = [{ opacity: 0 }, { opacity: 1 }];
    back.animate(backdrop.isLeaving ? fade.reverse() : fade, { duration: BACKDROP_MS, easing: 'ease-out', fill: 'both' });
    cover.append(back);
  }
  Object.assign(canvas.style, { position: 'absolute', left: '0', top: '0', width: `${whole.width}px`, height: `${whole.height}px`, transformOrigin: '0 0' });
  const start = getLook(from);
  Object.assign(canvas.style, { transform: start.transform, clipPath: start.cut ?? 'none' });
  cover.append(canvas);
  document.body.append(cover);

  const remove = () => {
    window.removeEventListener('resize', remove);
    cover.remove();
  };
  // Then nothing is where it was
  window.addEventListener('resize', remove);

  let movement: Animation | null = null;
  return {
    ratio,
    startedAt: performance.now(),
    fly: async (to, { isClosing = false, duration = isClosing ? CLOSE_MS : OPEN_MS } = {}) => {
      const { transform, clipPath } = getComputedStyle(canvas);
      const end = getLook(to);
      const steps: Keyframe[] = [{ transform }, { transform: end.transform }];
      // Without a cut, it even stays smooth while the page is too busy to help
      if (clipPath !== 'none' || end.cut) {
        steps[0].clipPath = clipPath === 'none' ? NO_CUT : clipPath;
        steps[1].clipPath = end.cut ?? NO_CUT;
      }
      movement?.cancel();
      movement = canvas.animate(steps, { duration, easing: isClosing ? GLIDE : ARRIVE, fill: 'forwards' });
      await movement.finished.catch(() => undefined);
    },
    dropBackdrop: () => back.remove(),
    handOver: () => {
      cover.animate([{ opacity: 1 }, { opacity: 0 }], { duration: HAND_OVER_MS, fill: 'forwards' }).finished.then(remove, remove);
    },
    remove,
  };
};
