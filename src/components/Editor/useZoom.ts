import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
} from 'react';
import { isTyping } from './useEditHistory';

const MAX_ZOOM = 4;
const FIT_TOLERANCE = 0.005;
const WHEEL_SPEED = 0.002;
const PINCH_SPEED = 0.01;
const MAX_WHEEL_DELTA = 100;

export interface Size {
  width: number;
  height: number;
}

export interface Rect extends Size {
  left: number;
  top: number;
}

interface Point {
  x: number;
  y: number;
}

/** Scale is screen pixels per photo pixel; the center is the photo point (0 to 1) mid-screen. */
interface View {
  scale: number;
  centerX: number;
  centerY: number;
}

interface ZoomOptions {
  surfaceRef: RefObject<HTMLDivElement | null>;
  photo: Size;
  container: Size;
  /** When set, a one-finger drag reports its position here instead of moving the photo. */
  onDrag: ((clientX: number) => void) | null;
}

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

const getFitScale = (photo: Size, container: Size): number =>
  Math.min(container.width / photo.width, container.height / photo.height);

const place = (size: number, available: number, center: number): number =>
  size <= available
    ? (available - size) / 2
    : clamp(available / 2 - center * size, available - size, 0);

const getLayout = (view: View | null, photo: Size, container: Size): Rect => {
  const scale = view?.scale ?? getFitScale(photo, container);
  const width = photo.width * scale;
  const height = photo.height * scale;
  return {
    left: place(width, container.width, view?.centerX ?? 0.5),
    top: place(height, container.height, view?.centerY ?? 0.5),
    width,
    height,
  };
};

const moveView = (
  view: View | null,
  photo: Size,
  container: Size,
  anchor: Point,
  factor: number,
  shift: Point,
): View | null => {
  if (container.width === 0 || container.height === 0) {
    return view;
  }

  const actual = 1 / window.devicePixelRatio;
  const fit = getFitScale(photo, container);
  const current = getLayout(view, photo, container);
  const scale = clamp(
    (current.width / photo.width) * factor,
    Math.min(fit, actual),
    Math.max(fit, actual * MAX_ZOOM),
  );
  if (Math.abs(scale / fit - 1) < FIT_TOLERANCE) {
    return null;
  }

  const width = photo.width * scale;
  const height = photo.height * scale;
  const left = anchor.x + shift.x - ((anchor.x - current.left) / current.width) * width;
  const top = anchor.y + shift.y - ((anchor.y - current.top) / current.height) * height;
  const placed = getLayout(
    {
      scale,
      centerX: (container.width / 2 - left) / width,
      centerY: (container.height / 2 - top) / height,
    },
    photo,
    container,
  );

  // Read the center back after clamping, or dragging past an edge would build up hidden distance.
  return {
    scale,
    centerX: (container.width / 2 - placed.left) / width,
    centerY: (container.height / 2 - placed.top) / height,
  };
};

const NO_SHIFT: Point = { x: 0, y: 0 };

export const useZoom = ({ surfaceRef, photo, container, onDrag }: ZoomOptions) => {
  const [view, setView] = useState<View | null>(null);
  const [viewedPhoto, setViewedPhoto] = useState(photo);
  // Resets while rendering, so a new photo is never drawn at the previous photo's zoom.
  if (viewedPhoto !== photo) {
    setViewedPhoto(photo);
    setView(null);
  }

  const pointersRef = useRef(new Map<number, Point>());
  const isDraggingLineRef = useRef(false);
  const isHoveringRef = useRef(false);
  const isSpaceHeldRef = useRef(false);

  const { width: photoWidth, height: photoHeight } = photo;
  const { width: containerWidth, height: containerHeight } = container;

  const move = useCallback(
    (anchor: Point, factor: number, shift: Point) =>
      setView((current) =>
        moveView(
          current,
          { width: photoWidth, height: photoHeight },
          { width: containerWidth, height: containerHeight },
          anchor,
          factor,
          shift,
        ),
      ),
    [photoWidth, photoHeight, containerWidth, containerHeight],
  );

  const toLocal = useCallback(
    (clientX: number, clientY: number): Point => {
      const bounds = surfaceRef.current?.getBoundingClientRect();
      return { x: clientX - (bounds?.left ?? 0), y: clientY - (bounds?.top ?? 0) };
    },
    [surfaceRef],
  );

  // React attaches wheel listeners as passive, which cannot stop the browser's own page zoom.
  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) {
      return;
    }

    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      const delta = clamp(event.deltaY, -MAX_WHEEL_DELTA, MAX_WHEEL_DELTA);
      const speed = event.ctrlKey ? PINCH_SPEED : WHEEL_SPEED;
      move(toLocal(event.clientX, event.clientY), Math.exp(-delta * speed), NO_SHIFT);
    };

    surface.addEventListener('wheel', handleWheel, { passive: false });
    return () => surface.removeEventListener('wheel', handleWheel);
  }, [move, surfaceRef, toLocal]);

  // Only while the mouse is over the photo, so Space still presses whichever button has focus.
  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key !== ' ' || isTyping(event.target)) {
        return;
      }
      if (event.type === 'keydown' && isHoveringRef.current) {
        isSpaceHeldRef.current = true;
      }
      if (isSpaceHeldRef.current) {
        event.preventDefault();
      }
      if (event.type === 'keyup') {
        isSpaceHeldRef.current = false;
      }
    };

    window.addEventListener('keydown', handleKey);
    window.addEventListener('keyup', handleKey);
    return () => {
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('keyup', handleKey);
    };
  }, []);

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    const pointers = pointersRef.current;
    pointers.set(event.pointerId, toLocal(event.clientX, event.clientY));

    // A second finger turns the gesture into a pinch until every finger is lifted.
    isDraggingLineRef.current = onDrag !== null && !isSpaceHeldRef.current && pointers.size === 1;
    if (isDraggingLineRef.current && event.pointerType === 'mouse') {
      onDrag?.(event.clientX);
    }
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const pointers = pointersRef.current;
    const previous = pointers.get(event.pointerId);
    if (!previous) {
      return;
    }

    const next = toLocal(event.clientX, event.clientY);
    const other = [...pointers].find(([id]) => id !== event.pointerId)?.[1];
    pointers.set(event.pointerId, next);

    if (other) {
      const before = { x: (previous.x + other.x) / 2, y: (previous.y + other.y) / 2 };
      const after = { x: (next.x + other.x) / 2, y: (next.y + other.y) / 2 };
      const distance = Math.max(1, Math.hypot(previous.x - other.x, previous.y - other.y));
      move(before, Math.hypot(next.x - other.x, next.y - other.y) / distance, {
        x: after.x - before.x,
        y: after.y - before.y,
      });
    } else if (isDraggingLineRef.current) {
      onDrag?.(event.clientX);
    } else {
      move(previous, 1, { x: next.x - previous.x, y: next.y - previous.y });
    }
  };

  const handlePointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(event.pointerId);
  };

  const zoomToFit = useCallback(() => setView(null), []);

  const layout = getLayout(view, photo, container);
  const scale = layout.width / photo.width;
  const zoom = scale * window.devicePixelRatio;

  const zoomToActual = (anchor: Point = { x: containerWidth / 2, y: containerHeight / 2 }) =>
    move(anchor, 1 / zoom, NO_SHIFT);

  const handleDoubleClick = (event: MouseEvent<HTMLDivElement>) => {
    if (onDrag) {
      return;
    }
    if (view) {
      zoomToFit();
    } else {
      zoomToActual(toLocal(event.clientX, event.clientY));
    }
  };

  return {
    layout,
    /** 1 means one photo pixel per physical screen pixel. */
    zoom,
    isFit: view === null,
    zoomToFit,
    zoomToActual,
    surfaceHandlers: {
      onPointerDown: handlePointerDown,
      onPointerMove: handlePointerMove,
      onPointerUp: handlePointerEnd,
      onPointerCancel: handlePointerEnd,
      onPointerEnter: () => {
        isHoveringRef.current = true;
      },
      onPointerLeave: () => {
        isHoveringRef.current = false;
      },
      onDoubleClick: handleDoubleClick,
    },
  };
};
