import { useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { usePageText } from '@/i18n/usePageText';
import { getBox, moveCrop, resizeCrop, type Dimensions, type Point } from '@/lib/editor/crop';
import type { Crop } from '@/lib/editor/types';
import { cn } from '@/lib/utils';

interface CropOverlayProps {
  crop: Crop;
  photo: Dimensions;
  container: Dimensions;
  /** Screen pixels per photo pixel. */
  scale: number;
  ratio: number | null;
  onChange: (crop: Crop) => void;
}

interface Handle extends Point {
  className: string;
}

interface Drag {
  pointerId: number;
  start: Point;
  crop: Crop;
  handle: Point | null;
}

const KEYBOARD_STEP = 0.01;
const THIRDS = ['33.333%', '66.667%'];

const HANDLES: Handle[] = [
  { x: 0, y: -1, className: 'inset-x-0 -top-5 h-10 cursor-ns-resize' },
  { x: 0, y: 1, className: 'inset-x-0 -bottom-5 h-10 cursor-ns-resize' },
  { x: -1, y: 0, className: 'inset-y-0 -left-5 w-10 cursor-ew-resize' },
  { x: 1, y: 0, className: 'inset-y-0 -right-5 w-10 cursor-ew-resize' },
  { x: -1, y: -1, className: '-left-5 -top-5 h-11 w-11 cursor-nwse-resize' },
  { x: 1, y: -1, className: '-right-5 -top-5 h-11 w-11 cursor-nesw-resize' },
  { x: -1, y: 1, className: '-bottom-5 -left-5 h-11 w-11 cursor-nesw-resize' },
  { x: 1, y: 1, className: '-bottom-5 -right-5 h-11 w-11 cursor-nwse-resize' },
];

const ARROWS: Record<string, Point> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};

const CropOverlay = ({ crop, photo, container, scale, ratio, onChange }: CropOverlayProps) => {
  const { t } = usePageText('editor');
  const dragRef = useRef<Drag | null>(null);
  const box = getBox(crop, photo);

  const startDrag = (event: PointerEvent<HTMLDivElement>, handle: Point | null) => {
    event.stopPropagation();
    if (event.button !== 0 || dragRef.current) {
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      start: { x: event.clientX, y: event.clientY },
      crop,
      handle,
    };
  };

  const drag = (event: PointerEvent<HTMLDivElement>) => {
    const current = dragRef.current;
    if (!current || current.pointerId !== event.pointerId) {
      return;
    }
    const delta = {
      x: (event.clientX - current.start.x) / scale,
      y: (event.clientY - current.start.y) / scale,
    };
    onChange(
      current.handle
        ? resizeCrop(current.crop, photo, current.handle, delta, ratio)
        : moveCrop(current.crop, photo, delta),
    );
  };

  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === event.pointerId) {
      dragRef.current = null;
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const arrow = ARROWS[event.key];
    if (!arrow) {
      return;
    }
    event.preventDefault();
    const step = Math.min(photo.width, photo.height) * KEYBOARD_STEP;
    const delta = { x: arrow.x * step, y: arrow.y * step };
    onChange(
      event.shiftKey
        ? resizeCrop(crop, photo, { x: Math.abs(arrow.x), y: Math.abs(arrow.y) }, delta, ratio)
        : moveCrop(crop, photo, delta),
    );
  };

  return (
    <div className="absolute inset-0 touch-none select-none overflow-hidden">
      <div
        role="group"
        tabIndex={0}
        aria-label={t('Crop area. Arrow keys move it, Shift with arrow keys resizes it.')}
        onKeyDown={handleKeyDown}
        onPointerDown={(event) => startDrag(event, null)}
        onPointerMove={drag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        className="absolute cursor-move shadow-[0_0_0_9999px_rgba(0,0,0,0.6)] outline outline-1 outline-white focus-visible:outline-2 focus-visible:outline-sky-400"
        style={{
          left: container.width / 2 + box.left * scale,
          top: container.height / 2 + box.top * scale,
          width: (box.right - box.left) * scale,
          height: (box.bottom - box.top) * scale,
        }}
      >
        {THIRDS.map((position) => (
          <div key={position} className="pointer-events-none">
            <div className="absolute inset-y-0 w-px bg-white/40" style={{ left: position }} />
            <div className="absolute inset-x-0 h-px bg-white/40" style={{ top: position }} />
          </div>
        ))}
        {HANDLES.map(({ x, y, className }) => (
          <div
            key={`${x},${y}`}
            data-crop-handle={`${x},${y}`}
            onPointerDown={(event) => startDrag(event, { x, y })}
            className={cn('absolute flex items-center justify-center', className)}
          >
            <span
              className={cn(
                'bg-white shadow-[0_0_3px_rgba(0,0,0,0.7)]',
                x !== 0 && y !== 0 && 'h-3.5 w-3.5 rounded-sm',
                x === 0 && 'h-1 w-7 rounded-full',
                y === 0 && 'h-7 w-1 rounded-full',
              )}
            />
          </div>
        ))}
      </div>
    </div>
  );
};

export default CropOverlay;
