import { useEffect, useRef, type KeyboardEvent as KeyPress, type PointerEvent } from 'react';
import { usePageText } from '@/i18n/usePageText';
import { getSpot, toView, type FramePair, type FrameSide, type FrameSpot } from '@/lib/videoEditor/frameMove';
import type { View } from '@/lib/videoEditor/framing';
import type { Clip } from '@/lib/videoEditor/types';
import { cn } from '@/lib/utils';

export const FRAME_NAMES: Record<FrameSide, string> = { start: 'At the start', end: 'At the end' };
const SIDES: FrameSide[] = ['start', 'end'];
const CORNERS = ['-left-3 -top-3 cursor-nwse-resize', '-right-3 -top-3 cursor-nesw-resize', '-bottom-3 -left-3 cursor-nesw-resize', '-bottom-3 -right-3 cursor-nwse-resize'];
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const STEP = 0.01;

interface ZoomFramesProps {
  pair: FramePair;
  side: FrameSide;
  fit: Clip['fit'];
  /** Width divided by height, of the clip's picture and of the video. */
  picture: number;
  ratio: number;
  onSide: (side: FrameSide) => void;
  onChange: (side: FrameSide, view: View) => void;
  onCancel: () => void;
}

interface Point {
  x: number;
  y: number;
}

/** Two frames over the whole picture of a clip: where a move begins, and where it ends. */
const ZoomFrames = ({ pair, side, fit, picture, ratio, onSide, onChange, onCancel }: ZoomFramesProps) => {
  const { t } = usePageText();
  const boxRef = useRef<HTMLDivElement>(null);
  const pointersRef = useRef(new Map<number, Point>());
  const dragRef = useRef<{ side: FrameSide; kind: 'move' | 'size'; from: FrameSpot; middle: Point; distance: number } | null>(null);

  const cancelRef = useRef(onCancel);
  cancelRef.current = onCancel;
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !(event.target instanceof Element && event.target.closest('[role=dialog], [role=menu]'))) {
        event.preventDefault();
        cancelRef.current();
      }
    };
    // Before the editor, which would also forget the selected clip
    window.addEventListener('keydown', press, true);
    return () => window.removeEventListener('keydown', press, true);
  }, []);

  const getPoint = (event: PointerEvent): Point => {
    const { left, top, width, height } = boxRef.current?.getBoundingClientRect() ?? { left: 0, top: 0, width: 1, height: 1 };
    return { x: (event.clientX - left - width / 2) / height, y: (event.clientY - top - height / 2) / height };
  };
  const getSpotOf = (name: FrameSide) => getSpot(picture, ratio, fit, pair[name]);

  /** From here on, whatever the fingers do counts from where they are now. */
  const hold = (name: FrameSide, kind: 'move' | 'size') => {
    const [one, two] = [...pointersRef.current.values()];
    if (!one) {
      dragRef.current = null;
      return;
    }
    const from = getSpotOf(name);
    const middle = two ? { x: (one.x + two.x) / 2, y: (one.y + two.y) / 2 } : one;
    const distance = two ? Math.hypot(one.x - two.x, one.y - two.y) : Math.hypot(one.x - from.x, one.y - from.y);
    dragRef.current = { side: name, kind, from, middle, distance: Math.max(0.01, distance) };
  };
  const press = (event: PointerEvent<HTMLElement>, name: FrameSide, kind: 'move' | 'size') => {
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    pointersRef.current.set(event.pointerId, getPoint(event));
    const held = dragRef.current?.side ?? name;
    hold(held, pointersRef.current.size > 1 ? 'move' : kind);
    onSide(held);
  };
  const move = (event: PointerEvent) => {
    const drag = dragRef.current;
    if (!drag || !pointersRef.current.has(event.pointerId)) {
      return;
    }
    pointersRef.current.set(event.pointerId, getPoint(event));
    const [one, two] = [...pointersRef.current.values()];
    const { from, middle, distance } = drag;
    const change = (spot: Point & { scale: number }) => onChange(drag.side, toView(picture, ratio, fit, pair[drag.side], spot));
    if (two) {
      const scale = (from.scale * Math.hypot(one.x - two.x, one.y - two.y)) / distance;
      change({ x: from.x + (one.x + two.x) / 2 - middle.x, y: from.y + (one.y + two.y) / 2 - middle.y, scale });
      return;
    }
    if (drag.kind === 'size') {
      change({ ...from, scale: (from.scale * Math.max(0.01, Math.hypot(one.x - from.x, one.y - from.y))) / distance });
      return;
    }
    change({ x: from.x + one.x - middle.x, y: from.y + one.y - middle.y, scale: from.scale });
  };
  const lift = (event: PointerEvent) => {
    pointersRef.current.delete(event.pointerId);
    if (dragRef.current) {
      hold(dragRef.current.side, 'move');
    }
  };
  const pressKey = (event: KeyPress, name: FrameSide) => {
    const way = ARROWS[event.key];
    if (way) {
      event.preventDefault();
      event.stopPropagation();
      const spot = getSpotOf(name);
      onChange(name, toView(picture, ratio, fit, pair[name], { ...spot, x: spot.x + way[0] * STEP, y: spot.y + way[1] * STEP }));
    }
  };

  const spots: Record<FrameSide, FrameSpot> = { start: getSpotOf('start'), end: getSpotOf('end') };
  // The smaller one is on top, or nobody could reach it
  const isOnTop = (name: FrameSide) => {
    const difference = spots.start.scale - spots.end.scale;
    return Math.abs(difference) < 0.01 ? name === side : (difference > 0) === (name === 'end');
  };

  return (
    <div ref={boxRef} data-zoom-frames className="absolute inset-0 z-10 touch-none">
      {SIDES.map((name) => {
        const { x, y, scale, turn } = spots[name];
        const isActive = name === side;
        return (
          <div
            key={name}
            role="group"
            tabIndex={0}
            aria-label={t('Frame: {name}', { name: t(FRAME_NAMES[name]) })}
            aria-current={isActive}
            onPointerDown={(event) => press(event, name, 'move')}
            onPointerMove={move}
            onPointerUp={lift}
            onPointerCancel={lift}
            onFocus={() => dragRef.current === null && onSide(name)}
            onKeyDown={(event) => pressKey(event, name)}
            className={cn(
              'absolute cursor-move touch-none select-none border-2 shadow-[0_0_0_1px_rgb(19_22_19/0.6)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white',
              isActive ? 'border-amber-400' : 'border-dashed border-white',
              isOnTop(name) && 'z-10',
            )}
            style={{
              left: `${50 + (x / ratio) * 100}%`,
              top: `${50 + y * 100}%`,
              width: `${scale * 100}%`,
              height: `${scale * 100}%`,
              transform: `translate(-50%, -50%) rotate(${turn}deg)`,
            }}
          >
            <span
              className={cn(
                'pointer-events-none absolute rounded-sm px-1.5 py-0.5 text-[11px] font-semibold leading-none',
                name === 'start' ? 'left-1.5 top-1.5' : 'bottom-1.5 right-1.5',
                isActive ? 'bg-amber-400 text-slate-950' : 'bg-slate-950/85 text-white',
              )}
            >
              {t(FRAME_NAMES[name])}
            </span>
            {isActive &&
              CORNERS.map((corner) => (
                <span
                  key={corner}
                  data-corner
                  onPointerDown={(event) => press(event, name, 'size')}
                  className={`absolute h-6 w-6 touch-none after:absolute after:inset-[5px] after:rounded-full after:border-2 after:border-amber-400 after:bg-white ${corner}`}
                />
              ))}
          </div>
        );
      })}
    </div>
  );
};

export default ZoomFrames;
