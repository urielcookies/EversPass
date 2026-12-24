import { useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { clamp } from 'lodash-es';
import { usePageText } from '@/i18n/usePageText';
import type { Dimensions, Point } from '@/lib/editor/crop';
import type { LinearMask, Mask, RadialMask } from '@/lib/editor/types';

interface MaskOverlayProps {
  mask: LinearMask | RadialMask;
  photo: Dimensions;
  /** Finds the spot on the photo, from 0 to 1, under a spot on screen. */
  toPoint: (clientX: number, clientY: number) => Point;
  onChange: (mask: Mask) => void;
  onStepEnd: () => void;
}

interface HandleProps {
  label: string;
  position: Point;
  isLarge?: boolean;
  toPoint: MaskOverlayProps['toPoint'];
  onMove: (point: Point) => void;
  onStepEnd: () => void;
}

const KEYBOARD_STEP = 0.01;
const MIN_RADIUS = 0.02;

const ARROWS: Record<string, Point> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};

const Handle = ({ label, position, isLarge = false, toPoint, onMove, onStepEnd }: HandleProps) => {
  const { t } = usePageText('editor');
  /** Where the handle was grabbed, so it doesn't jump to the pointer. */
  const gripRef = useRef<{ pointerId: number; x: number; y: number } | null>(null);

  const startDrag = (event: PointerEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (event.button !== 0 || gripRef.current) {
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = toPoint(event.clientX, event.clientY);
    gripRef.current = { pointerId: event.pointerId, x: position.x - point.x, y: position.y - point.y };
    onStepEnd();
  };

  const drag = (event: PointerEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    const grip = gripRef.current;
    if (grip?.pointerId === event.pointerId) {
      const point = toPoint(event.clientX, event.clientY);
      onMove({ x: clamp(point.x + grip.x, 0, 1), y: clamp(point.y + grip.y, 0, 1) });
    }
  };

  const endDrag = (event: PointerEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (gripRef.current?.pointerId === event.pointerId) {
      gripRef.current = null;
      onStepEnd();
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const arrow = ARROWS[event.key];
    if (arrow) {
      event.preventDefault();
      onMove({
        x: clamp(position.x + arrow.x * KEYBOARD_STEP, 0, 1),
        y: clamp(position.y + arrow.y * KEYBOARD_STEP, 0, 1),
      });
    }
  };

  return (
    <button
      type="button"
      aria-label={t('{name}. Arrow keys move it.', { name: t(label) })}
      data-mask-handle={label}
      onPointerDown={startDrag}
      onPointerMove={drag}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={handleKeyDown}
      className="group absolute flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 cursor-move touch-none items-center justify-center focus:outline-none"
      style={{ left: `${position.x * 100}%`, top: `${position.y * 100}%` }}
    >
      <span
        className={`rounded-full border-2 border-white shadow-[0_0_4px_rgba(0,0,0,0.8)] group-focus-visible:ring-2 group-focus-visible:ring-sky-500 ${
          isLarge ? 'h-5 w-5 bg-sky-600' : 'h-3.5 w-3.5 bg-slate-900'
        }`}
      />
    </button>
  );
};

/** Lines and handles for moving a gradient or a circle, drawn over the photo. */
const MaskOverlay = ({ mask, photo, toPoint, onChange, onStepEnd }: MaskOverlayProps) => {
  const longEdge = Math.max(photo.width, photo.height);
  const toPixels = ({ x, y }: Point): Point => ({ x: x * photo.width, y: y * photo.height });
  const handleProps = { toPoint, onStepEnd };

  const renderLinear = ({ start, end }: LinearMask) => {
    const from = toPixels(start);
    const to = toPixels(end);
    const length = Math.max(1, Math.hypot(to.x - from.x, to.y - from.y));
    const side = { x: (-(to.y - from.y) / length) * longEdge * 2, y: ((to.x - from.x) / length) * longEdge * 2 };
    const middle = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
    const across = (point: Point): string =>
      `M${point.x - side.x} ${point.y - side.y}L${point.x + side.x} ${point.y + side.y}`;
    return {
      path: `${across(from)}${across(to)}M${from.x} ${from.y}L${to.x} ${to.y}`,
      handles: (
        <>
          <Handle
            {...handleProps}
            label="Move gradient"
            isLarge
            position={middle}
            onMove={(point) => {
              const shift = {
                x: clamp(point.x - middle.x, -Math.min(start.x, end.x), 1 - Math.max(start.x, end.x)),
                y: clamp(point.y - middle.y, -Math.min(start.y, end.y), 1 - Math.max(start.y, end.y)),
              };
              onChange({
                ...mask,
                start: { x: start.x + shift.x, y: start.y + shift.y },
                end: { x: end.x + shift.x, y: end.y + shift.y },
              } as LinearMask);
            }}
          />
          <Handle
            {...handleProps}
            label="Full strength edge"
            position={start}
            onMove={(point) => onChange({ ...mask, start: point } as LinearMask)}
          />
          <Handle
            {...handleProps}
            label="Faded edge"
            position={end}
            onMove={(point) => onChange({ ...mask, end: point } as LinearMask)}
          />
        </>
      ),
    };
  };

  const renderRadial = ({ center, radiusX, radiusY }: RadialMask) => {
    const middle = toPixels(center);
    const x = radiusX * longEdge;
    const y = radiusY * longEdge;
    // On the side with more room, so they stay within reach.
    const sideX = center.x > 0.5 ? -1 : 1;
    const sideY = center.y > 0.5 ? -1 : 1;
    return {
      path: `M${middle.x - x} ${middle.y}a${x} ${y} 0 1 0 ${x * 2} 0a${x} ${y} 0 1 0 ${-x * 2} 0`,
      handles: (
        <>
          <Handle
            {...handleProps}
            label="Move circle"
            isLarge
            position={center}
            onMove={(point) => onChange({ ...mask, center: point } as RadialMask)}
          />
          <Handle
            {...handleProps}
            label="Circle width"
            position={{ x: clamp(center.x + (sideX * x) / photo.width, 0, 1), y: center.y }}
            onMove={(point) =>
              onChange({
                ...mask,
                radiusX: Math.max(MIN_RADIUS, (Math.abs(point.x - center.x) * photo.width) / longEdge),
              } as RadialMask)
            }
          />
          <Handle
            {...handleProps}
            label="Circle height"
            position={{ x: center.x, y: clamp(center.y + (sideY * y) / photo.height, 0, 1) }}
            onMove={(point) =>
              onChange({
                ...mask,
                radiusY: Math.max(MIN_RADIUS, (Math.abs(point.y - center.y) * photo.height) / longEdge),
              } as RadialMask)
            }
          />
        </>
      ),
    };
  };

  const { path, handles } = mask.kind === 'linear' ? renderLinear(mask) : renderRadial(mask);

  return (
    <div className="absolute inset-0">
      <svg
        aria-hidden
        viewBox={`0 0 ${photo.width} ${photo.height}`}
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
        fill="none"
      >
        <path d={path} stroke="rgb(0 0 0 / 0.45)" strokeWidth={3} vectorEffect="non-scaling-stroke" />
        <path d={path} stroke="white" strokeWidth={1.25} vectorEffect="non-scaling-stroke" />
      </svg>
      {handles}
    </div>
  );
};

export default MaskOverlay;
