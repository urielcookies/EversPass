import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import { clamp } from 'lodash-es';
import { usePageText } from '@/i18n/usePageText';
import { cleanView, frame, getSmallestView, LARGEST_VIEW, moveView, USUAL_VIEW, type View } from '@/lib/videoEditor/framing';
import type { Clip, Media } from '@/lib/videoEditor/types';

interface FrameBoxProps {
  clip: Clip;
  media: Media;
  /** The frame's width divided by its height. */
  ratio: number;
  /** How close the clip is right now, by its own zoom. */
  getZoomNow: () => number;
  /** Someone begins to move it, so it has to show. */
  onStart: () => void;
  onChange: (view: View | undefined) => void;
  onDone: () => void;
  onTap: (event: MouseEvent<HTMLElement>) => void;
  /** It already shows as a whole, so there is nowhere to go. */
  onStuck: () => void;
  /** Something stays at its place in the frame, and a finger moves that place. The distances are parts of the frame. */
  onSpot?: (across: number, down: number) => void;
}

/** Less than this is a tap, in pixels. */
const TAP = 6;
/** Sticks to the middle within this part of the frame's height. */
const STICKY = 0.012;
const WHEEL_REST_MS = 350;

/** Over the preview, to move the picture of the selected clip with a finger and to pinch it larger. */
const FrameBox = ({ clip, media, ratio, getZoomNow, onStart, onChange, onDone, onTap, onStuck, onSpot }: FrameBoxProps) => {
  const { t } = usePageText();
  const boxRef = useRef<HTMLDivElement>(null);
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  /** Where the picture would be if it didn't stick to the middle. */
  const viewRef = useRef<View>(USUAL_VIEW);
  const gestureRef = useRef<{ distance: number; isMoving: boolean; wasStuck: boolean } | null>(null);
  const wheelRef = useRef<number | undefined>(undefined);
  const [isMoving, setIsMoving] = useState(false);
  const { fit, view } = clip;

  const getFramed = (current: View) => frame(media.width / media.height, ratio, fit, current, getZoomNow());

  const show = (next: View) => {
    viewRef.current = next;
    const { roomX, roomY } = getFramed(next);
    const stick = (value: number, room: number) => (Math.abs(value) * room < STICKY ? 0 : value);
    onChange(cleanView({ ...next, x: stick(next.x, roomX), y: stick(next.y, roomY) }));
  };
  const resize = (factor: number) => show({ ...viewRef.current, size: clamp(viewRef.current.size * factor, getSmallestView(fit), LARGEST_VIEW) });

  const spread = () => {
    const [first, second] = [...pointersRef.current.values()];
    return second ? Math.hypot(second.x - first.x, second.y - first.y) : 0;
  };

  const press = (event: PointerEvent<HTMLElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    if (pointersRef.current.size === 0) {
      viewRef.current = view ?? USUAL_VIEW;
      gestureRef.current = { distance: 0, isMoving: false, wasStuck: false };
    }
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
  };

  const move = (event: PointerEvent<HTMLElement>) => {
    const [gesture, last] = [gestureRef.current, pointersRef.current.get(event.pointerId)];
    if (!gesture || !last) {
      return;
    }
    const before = spread();
    const [across, down] = [event.clientX - last.x, event.clientY - last.y];
    gesture.distance += Math.hypot(across, down);
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (!gesture.isMoving) {
      if (gesture.distance < TAP) {
        return;
      }
      gesture.isMoving = true;
      setIsMoving(true);
      onStart();
    }
    const count = pointersRef.current.size;
    if (count > 1 && before > 0) {
      resize(spread() / before);
    }
    const height = event.currentTarget.clientHeight || 1;
    if (onSpot) {
      onSpot(across / count / (event.currentTarget.clientWidth || 1), down / count / height);
      return;
    }
    const framed = getFramed(viewRef.current);
    if (count === 1 && framed.roomX < STICKY && framed.roomY < STICKY) {
      gesture.wasStuck = true;
      return;
    }
    // Two fingers that both move would move it twice
    show(moveView(viewRef.current, framed, across / count / height, down / count / height));
  };

  const lift = (event: PointerEvent<HTMLElement>) => {
    pointersRef.current.delete(event.pointerId);
    const gesture = gestureRef.current;
    if (pointersRef.current.size > 0 || !gesture?.isMoving) {
      return;
    }
    setIsMoving(false);
    onDone();
    if (gesture.wasStuck && viewRef.current.size === (view?.size ?? 1)) {
      onStuck();
    }
  };

  const wheel = (event: WheelEvent) => {
    event.preventDefault();
    if (wheelRef.current === undefined) {
      viewRef.current = view ?? USUAL_VIEW;
      setIsMoving(true);
      onStart();
    }
    window.clearTimeout(wheelRef.current);
    // Pinching a trackpad sends the same event with much smaller steps
    resize(Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0015)));
    wheelRef.current = window.setTimeout(() => {
      wheelRef.current = undefined;
      setIsMoving(false);
      onDone();
    }, WHEEL_REST_MS);
  };
  const latestWheelRef = useRef(wheel);
  latestWheelRef.current = wheel;
  useEffect(() => {
    const box = boxRef.current;
    const turn = (event: WheelEvent) => latestWheelRef.current(event);
    // React listens in a way that can't stop the page from zooming
    box?.addEventListener('wheel', turn, { passive: false });
    return () => {
      box?.removeEventListener('wheel', turn);
      window.clearTimeout(wheelRef.current);
    };
  }, []);

  return (
    <div
      ref={boxRef}
      data-frame-box
      role="group"
      aria-label={t('Drag to move the picture, pinch or scroll to make it larger')}
      onPointerDown={press}
      onPointerMove={move}
      onPointerUp={lift}
      onPointerCancel={lift}
      onClick={(event) => !gestureRef.current?.isMoving && onTap(event)}
      className="absolute inset-0 cursor-move touch-none overflow-hidden"
    >
      <span aria-hidden className={`absolute inset-0 border-2 border-amber-400 motion-safe:transition-opacity ${isMoving ? 'opacity-100' : 'opacity-40'}`} />
      {isMoving &&
        ['inset-y-0 left-1/3 w-px', 'inset-y-0 left-2/3 w-px', 'inset-x-0 top-1/3 h-px', 'inset-x-0 top-2/3 h-px'].map((line) => <span key={line} aria-hidden className={`absolute bg-white/60 ${line}`} />)}
    </div>
  );
};

export default FrameBox;
