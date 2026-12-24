import { useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { usePageText } from '@/i18n/usePageText';
import type { Dimensions, Point } from '@/lib/editor/crop';
import { limitOffset } from '@/lib/editor/spots';
import type { Spot } from '@/lib/editor/types';
import { cn } from '@/lib/utils';

export interface RetouchHandlers {
  spots: Spot[];
  selectedId: string | null;
  /** The line being painted. */
  draft: Pick<Spot, 'points' | 'size'> | null;
  onSelect: (id: string | null) => void;
  onChange: (spot: Spot) => void;
  onRemove: (id: string) => void;
}

interface SpotOverlayProps extends RetouchHandlers {
  photo: Dimensions;
  /** Screen pixels for each pixel of the photo. */
  scale: number;
  /** Finds the spot on the photo, from 0 to 1, under a spot on screen. */
  toPoint: (clientX: number, clientY: number) => Point;
  onStepEnd: () => void;
}

const KEYBOARD_STEP = 0.005;
const MIN_HANDLE = 40;

const ARROWS: Record<string, Point> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};

const getMiddle = ({ points }: Pick<Spot, 'points'>): Point => points[Math.floor(points.length / 2)];

/** Marks what was removed, and shows where the open one copies from. */
const SpotOverlay = ({
  spots,
  selectedId,
  draft,
  photo,
  scale,
  toPoint,
  onSelect,
  onChange,
  onRemove,
  onStepEnd,
}: SpotOverlayProps) => {
  const { t } = usePageText('editor');
  const gripRef = useRef<{ pointerId: number; x: number; y: number } | null>(null);
  const longEdge = Math.max(photo.width, photo.height);
  const selected = spots.find(({ id }) => id === selectedId);
  const pixel = 1 / Math.max(scale, 1e-6);

  const getPath = (points: Point[], offset: Point = { x: 0, y: 0 }): string => {
    const [first, ...rest] = points.map(
      ({ x, y }) => `${(x + offset.x) * photo.width} ${(y + offset.y) * photo.height}`,
    );
    // A line without length still draws its round ends, which makes a tap a circle.
    return `M${first}L${(rest.length > 0 ? rest : [first]).join('L')}`;
  };

  const startDrag = (event: PointerEvent<HTMLButtonElement>, spot: Spot) => {
    event.stopPropagation();
    if (event.button !== 0 || gripRef.current) {
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = toPoint(event.clientX, event.clientY);
    gripRef.current = { pointerId: event.pointerId, x: spot.offset.x - point.x, y: spot.offset.y - point.y };
    onStepEnd();
  };

  const drag = (event: PointerEvent<HTMLButtonElement>, spot: Spot) => {
    event.stopPropagation();
    const grip = gripRef.current;
    if (grip?.pointerId === event.pointerId) {
      const point = toPoint(event.clientX, event.clientY);
      onChange({ ...spot, offset: limitOffset(spot, { x: point.x + grip.x, y: point.y + grip.y }) });
    }
  };

  const endDrag = (event: PointerEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (gripRef.current?.pointerId === event.pointerId) {
      gripRef.current = null;
      onStepEnd();
    }
  };

  const handleKeyDown = (event: KeyboardEvent, spot: Spot) => {
    const arrow = ARROWS[event.key];
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      onRemove(spot.id);
    } else if (arrow && spot.id === selectedId) {
      event.preventDefault();
      const { x, y } = spot.offset;
      onChange({
        ...spot,
        offset: limitOffset(spot, { x: x + arrow.x * KEYBOARD_STEP, y: y + arrow.y * KEYBOARD_STEP }),
      });
    }
  };

  const place = ({ x, y }: Point) => ({ left: `${x * 100}%`, top: `${y * 100}%` });
  const middle = selected && getMiddle(selected);
  const source = selected && middle && { x: middle.x + selected.offset.x, y: middle.y + selected.offset.y };
  const handleSize = selected ? Math.max(MIN_HANDLE, selected.size * 2 * longEdge * scale) : 0;
  const lineProps = { fill: 'none', strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

  return (
    <div className="absolute inset-0">
      <svg
        aria-hidden
        viewBox={`0 0 ${photo.width} ${photo.height}`}
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
      >
        {draft && (
          <path
            {...lineProps}
            d={getPath(draft.points)}
            stroke="rgb(255 255 255 / 0.55)"
            strokeWidth={draft.size * 2 * longEdge}
          />
        )}
        {selected && middle && source && (
          <>
            {[
              { id: 'spot-outline', offset: undefined, isSource: false },
              { id: 'spot-source-outline', offset: selected.offset, isSource: true },
            ].map(({ id, offset, isSource }) => {
              const width = selected.size * 2 * longEdge;
              const path = getPath(selected.points, offset);
              const frame = { x: -longEdge, y: -longEdge, width: longEdge * 3, height: longEdge * 3 };
              return (
                <g key={id}>
                  {/* Leaves only the edge of a thick line, whatever its shape. */}
                  <mask id={id} maskUnits="userSpaceOnUse" {...frame}>
                    <path {...lineProps} d={path} stroke="white" strokeWidth={width + pixel * 4} />
                    <path {...lineProps} d={path} stroke="black" strokeWidth={width} />
                  </mask>
                  <g mask={`url(#${id})`}>
                    <path {...lineProps} d={path} stroke="rgb(0 0 0 / 0.55)" strokeWidth={width + pixel * 4} />
                    <path
                      {...lineProps}
                      d={path}
                      className={isSource ? 'stroke-sky-300' : 'stroke-white'}
                      strokeWidth={width + pixel * 2.5}
                    />
                  </g>
                </g>
              );
            })}
            <path
              d={`M${source.x * photo.width} ${source.y * photo.height}L${middle.x * photo.width} ${middle.y * photo.height}`}
              stroke="white"
              strokeWidth={1.25}
              strokeDasharray="4 4"
              vectorEffect="non-scaling-stroke"
            />
          </>
        )}
      </svg>
      {spots.map((spot, index) => (
        <button
          key={spot.id}
          type="button"
          aria-label={t('Spot {number}. Delete removes it.', { number: index + 1 })}
          aria-pressed={spot.id === selectedId}
          data-spot={spot.id}
          onPointerDown={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onClick={() => onSelect(spot.id === selectedId ? null : spot.id)}
          onKeyDown={(event) => handleKeyDown(event, spot)}
          className="group absolute flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center focus:outline-none"
          style={place(getMiddle(spot))}
        >
          <span
            className={cn(
              'h-2.5 w-2.5 rounded-full border-2 border-white shadow-[0_0_4px_rgba(0,0,0,0.8)] group-focus-visible:ring-2 group-focus-visible:ring-sky-500',
              spot.id === selectedId ? 'bg-sky-600' : 'bg-slate-900',
            )}
          />
        </button>
      ))}
      {selected && source && (
        <button
          type="button"
          aria-label={t('Place it copies from. Arrow keys move it.')}
          data-spot-source
          onPointerDown={(event) => startDrag(event, selected)}
          onPointerMove={(event) => drag(event, selected)}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onDoubleClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => handleKeyDown(event, selected)}
          className="absolute -translate-x-1/2 -translate-y-1/2 cursor-move touch-none rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
          style={{ ...place(source), width: handleSize, height: handleSize }}
        />
      )}
    </div>
  );
};

export default SpotOverlay;
