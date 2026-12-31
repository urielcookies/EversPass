import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import { clamp } from 'lodash-es';
import { usePageText } from '@/i18n/usePageText';
import { cleanView, frame, getSmallestView, getViewTransform, LARGEST_VIEW, MOST_TURN, moveView, USUAL_VIEW, type View } from '@/lib/videoEditor/framing';
import type { Clip, Media } from '@/lib/videoEditor/types';
import MoveStage, { useStageNumbers } from './MoveStage';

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
/** Two fingers have to turn this far before it turns, in degrees. It also snaps to straight within them. */
const STRAIGHT = 4;
const WHEEL_REST_MS = 350;

/** Over the preview, to move the picture of the selected clip with a finger and to pinch it larger. */
const FrameBox = ({ clip, media, ratio, getZoomNow, onStart, onChange, onDone, onTap, onStuck, onSpot }: FrameBoxProps) => {
  const { t } = usePageText();
  const boxRef = useRef<HTMLDivElement>(null);
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  /** Where the picture would be if it didn't stick to the middle. */
  const viewRef = useRef<View>(USUAL_VIEW);
  const gestureRef = useRef<{ distance: number; isMoving: boolean; wasStuck: boolean; turnedBy: number; turn: number } | null>(null);
  const wheelRef = useRef<number | undefined>(undefined);
  const [isMoving, setIsMoving] = useState(false);
  /** What changes right now, for the numbers. */
  const [changing, setChanging] = useState<'place' | 'shape' | null>(null);
  const { getPlace, getShape } = useStageNumbers();
  const { fit, view } = clip;

  const getFramed = (current: View) => frame(media.width / media.height, ratio, fit, current, getZoomNow());

  const show = (next: View) => {
    viewRef.current = next;
    const { roomX, roomY } = getFramed(next);
    const stick = (value: number, room: number) => (Math.abs(value) * room < STICKY ? 0 : value);
    const [x, y] = [stick(next.x, roomX), stick(next.y, roomY)];
    const now = view ?? USUAL_VIEW;
    if ((x === 0 && now.x !== 0) || (y === 0 && now.y !== 0) || (next.turn === 0 && now.turn !== 0)) {
      navigator.vibrate?.(8);
    }
    onChange(cleanView({ ...next, x, y }));
  };
  const resize = (factor: number) => show({ ...viewRef.current, size: clamp(viewRef.current.size * factor, getSmallestView(fit), LARGEST_VIEW) });

  const spread = () => {
    const [first, second] = [...pointersRef.current.values()];
    return second ? Math.hypot(second.x - first.x, second.y - first.y) : 0;
  };
  const getSlope = () => {
    const [first, second] = [...pointersRef.current.values()];
    return second ? (Math.atan2(second.y - first.y, second.x - first.x) * 180) / Math.PI : 0;
  };

  const press = (event: PointerEvent<HTMLElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    if (pointersRef.current.size === 0) {
      viewRef.current = view ?? USUAL_VIEW;
      gestureRef.current = { distance: 0, isMoving: false, wasStuck: false, turnedBy: 0, turn: view?.turn ?? 0 };
    }
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
  };

  const move = (event: PointerEvent<HTMLElement>) => {
    const [gesture, last] = [gestureRef.current, pointersRef.current.get(event.pointerId)];
    if (!gesture || !last) {
      return;
    }
    const [before, slope] = [spread(), getSlope()];
    const [across, down] = [event.clientX - last.x, event.clientY - last.y];
    gesture.distance += Math.hypot(across, down);
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    // Never the long way around, and also what they turned before it counted as moving
    gesture.turnedBy += ((((getSlope() - slope + 180) % 360) + 360) % 360) - 180;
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
      setChanging('shape');
      if (!onSpot && Math.abs(gesture.turnedBy) >= STRAIGHT) {
        const around = MOST_TURN * 2;
        const turn = ((((Math.round(gesture.turn + gesture.turnedBy) + MOST_TURN) % around) + around) % around) - MOST_TURN;
        viewRef.current = { ...viewRef.current, turn: Math.abs(turn) < STRAIGHT ? 0 : turn };
      }
      resize(spread() / before);
    }
    const height = event.currentTarget.clientHeight || 1;
    if (onSpot) {
      if (count === 1) {
        setChanging('place');
      }
      onSpot(across / count / (event.currentTarget.clientWidth || 1), down / count / height);
      return;
    }
    const framed = getFramed(viewRef.current);
    if (count === 1 && framed.roomX < STICKY && framed.roomY < STICKY) {
      gesture.wasStuck = true;
      return;
    }
    if (count === 1) {
      setChanging('place');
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
    setChanging(null);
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
    setChanging('shape');
    // Pinching a trackpad sends the same event with much smaller steps
    resize(Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0015)));
    wheelRef.current = window.setTimeout(() => {
      wheelRef.current = undefined;
      setIsMoving(false);
      setChanging(null);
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

  const shown = view ?? USUAL_VIEW;
  const getCorners = () => {
    const m = getViewTransform(media.width / media.height, ratio, fit, shown, getZoomNow());
    return [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]].map(([x, y]) => ({ x: m[0] * x + m[3] * y + m[6], y: m[1] * x + m[4] * y + m[7] }));
  };
  const { roomX, roomY } = getFramed(shown);
  const spot = onSpot && clip.keep;
  const numbers = spot ? getPlace(spot.x - 0.5, spot.y - 0.5) : getPlace(shown.x, shown.y);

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
      {/* Following something moves the picture on its own, so its edges aren't known here */}
      <MoveStage isOn={changing !== null} frameRef={boxRef} corners={onSpot ? null : getCorners()} numbers={changing === 'shape' ? getShape(shown.size, shown.turn) : numbers} hasOutline />
      {changing === 'place' && !onSpot && shown.turn === 0 && shown.x === 0 && roomX >= STICKY && <span aria-hidden data-guide-line="x" className="absolute inset-y-0 left-1/2 z-10 w-0.5 -translate-x-1/2 bg-amber-400" />}
      {changing === 'place' && !onSpot && shown.turn === 0 && shown.y === 0 && roomY >= STICKY && <span aria-hidden data-guide-line="y" className="absolute inset-x-0 top-1/2 z-10 h-0.5 -translate-y-1/2 bg-amber-400" />}
      <span aria-hidden className={`absolute inset-0 border-2 border-amber-400 motion-safe:transition-opacity ${isMoving ? 'opacity-100' : 'opacity-40'}`} />
      {isMoving &&
        ['inset-y-0 left-1/3 w-px', 'inset-y-0 left-2/3 w-px', 'inset-x-0 top-1/3 h-px', 'inset-x-0 top-2/3 h-px'].map((line) => <span key={line} aria-hidden className={`absolute bg-white/60 ${line}`} />)}
    </div>
  );
};

export default FrameBox;
