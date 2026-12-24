import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { clamp, minBy, range, upperFirst } from 'lodash-es';
import { usePageText } from '@/i18n/usePageText';
import { createCurve, MAX_POINTS, MIN_GAP } from '@/lib/editor/curve';
import { CURVE_CHANNELS, type CurveChannel, type CurvePoint, type Curves } from '@/lib/editor/types';
import { cn } from '@/lib/utils';
import { HistogramShape } from './Histogram';

interface CurveChannelsProps {
  curves: Curves;
  channel: CurveChannel;
  onChannelChange: (channel: CurveChannel) => void;
}

interface CurveEditorProps {
  curves: Curves;
  channel: CurveChannel;
  onChange: (curves: Curves) => void;
  onStepEnd: () => void;
  /** Drawn on top of the photo, so it needs to stand out from any picture. */
  isOverPhoto?: boolean;
}

interface Drag {
  index: number;
  offsetX: number;
  offsetY: number;
}

const CHANNEL_COLORS: Record<CurveChannel, string> = {
  all: 'bg-slate-900 dark:bg-slate-50',
  red: 'bg-red-500',
  green: 'bg-sky-500',
  blue: 'bg-[#4b83c0]',
};
const LINE_COLORS: Record<CurveChannel, string> = {
  all: '#f5f6f1',
  red: '#e88a7a',
  green: '#93c7a2',
  blue: '#7fb2df',
};

const SAMPLES = 96;
const MOUSE_REACH = 14;
const TOUCH_REACH = 26;
const DOUBLE_PRESS_MS = 400;
const KEYBOARD_STEP = 0.01;
const GRID = [25, 50, 75];

const clampShare = (value: number): number => clamp(value, 0, 1);

export const CurveChannels = ({ curves, channel, onChannelChange }: CurveChannelsProps) => {
  const { t } = usePageText('editor');
  return (
  <div role="group" aria-label={t('Curve to change')} className="flex gap-1">
    {CURVE_CHANNELS.map((item) => {
      const isChanged = curves[item].length > 2 || curves[item].some(({ x, y }) => x !== y);
      return (
        <button
          key={item}
          type="button"
          aria-pressed={item === channel}
          onClick={() => onChannelChange(item)}
          className={cn(
            'relative flex h-10 items-center gap-1.5 px-1.5 text-sm lg:h-8 lg:text-[13px]',
            item === channel
              ? 'font-medium text-slate-900 dark:text-white'
              : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white',
          )}
        >
          <span className={cn('h-2 w-2 rounded-full', CHANNEL_COLORS[item])} />
          {t(upperFirst(item))}
          {isChanged && <span className="sr-only">{t(', changed')}</span>}
          {item === channel && <span className="absolute inset-x-1.5 bottom-0.5 h-0.5 bg-sky-500" />}
        </button>
      );
    })}
  </div>
  );
};

const CurveEditor = ({ curves, channel, onChange, onStepEnd, isOverPhoto = false }: CurveEditorProps) => {
  const { t } = usePageText('editor');
  const areaRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const lastPressRef = useRef({ index: -1, time: 0 });
  const [selected, setSelected] = useState<number | null>(null);

  const points = curves[channel];
  const curve = createCurve(points);
  const lastIndex = points.length - 1;

  useEffect(() => setSelected(null), [channel]);

  const setPoints = (next: CurvePoint[]) => onChange({ ...curves, [channel]: next });

  const movePoint = (index: number, x: number, y: number) => {
    const isEnd = index === 0 || index === lastIndex;
    const nextX = isEnd
      ? points[index].x
      : clamp(x, points[index - 1].x + MIN_GAP, points[index + 1].x - MIN_GAP);
    setPoints(points.map((point, item) => (item === index ? { x: nextX, y: clampShare(y) } : point)));
  };

  const removePoint = (index: number) => {
    if (index > 0 && index < lastIndex) {
      setPoints(points.filter((_, item) => item !== index));
    } else {
      movePoint(index, points[index].x, points[index].x);
    }
    setSelected(null);
  };

  const getPosition = (event: PointerEvent): CurvePoint => {
    const { left, top, width, height } = event.currentTarget.getBoundingClientRect();
    return { x: (event.clientX - left) / width, y: 1 - (event.clientY - top) / height };
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    onStepEnd();

    const position = getPosition(event);
    const { width, height } = event.currentTarget.getBoundingClientRect();
    const reach = event.pointerType === 'mouse' ? MOUSE_REACH : TOUCH_REACH;
    const indexes = range(points.length);
    const getDistance = (index: number) =>
      Math.hypot((points[index].x - position.x) * width, (points[index].y - position.y) * height);
    const getGap = (index: number) => Math.abs(points[index].x - position.x);

    let index = minBy(indexes, getDistance) ?? 0;
    const isOnPoint = getDistance(index) <= reach;
    const lastPress = lastPressRef.current;
    lastPressRef.current = { index: isOnPoint ? index : -1, time: event.timeStamp };

    if (isOnPoint && lastPress.index === index && event.timeStamp - lastPress.time < DOUBLE_PRESS_MS) {
      lastPressRef.current.index = -1;
      dragRef.current = null;
      removePoint(index);
      return;
    }

    let point = points[index];
    if (!isOnPoint) {
      const x = clampShare(position.x);
      const closest = minBy(indexes, getGap) ?? 0;
      if (points.length >= MAX_POINTS || getGap(closest) < MIN_GAP) {
        index = closest;
        point = points[index];
      } else {
        // Starts on the line, so the photo only changes once the point is dragged.
        point = { x, y: curve(x) };
        index = points.findIndex((item) => item.x > x);
        setPoints([...points.slice(0, index), point, ...points.slice(index)]);
      }
    }
    dragRef.current = { index, offsetX: point.x - position.x, offsetY: point.y - position.y };
    setSelected(index);
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (drag && points[drag.index]) {
      const { x, y } = getPosition(event);
      movePoint(drag.index, x + drag.offsetX, y + drag.offsetY);
    }
  };

  const endDrag = () => {
    dragRef.current = null;
  };

  const handleKeyDown = (event: KeyboardEvent, index: number) => {
    const { x, y } = points[index];
    const step = event.shiftKey ? KEYBOARD_STEP * 5 : KEYBOARD_STEP;
    const moves: Record<string, [number, number]> = {
      ArrowUp: [0, step],
      ArrowDown: [0, -step],
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
    };
    const move = moves[event.key];
    if (move) {
      event.preventDefault();
      if (!event.repeat) {
        onStepEnd();
      }
      movePoint(index, x + move[0], y + move[1]);
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      onStepEnd();
      removePoint(index);
      areaRef.current?.focus();
    }
  };

  const path = range(SAMPLES + 1)
    .map((index) => {
      const x = index / SAMPLES;
      return `${index === 0 ? 'M' : 'L'}${(x * 100).toFixed(2)} ${((1 - curve(x)) * 100).toFixed(2)}`;
    })
    .join('');
  const gridPath = GRID.map((line) => `M${line} 0V100M0 ${line}H100`).join('');

  return (
    <div
      ref={areaRef}
      role="group"
      aria-label={t('{channel} curve. Click to add a point, double click a point to remove it', {
        channel: t(upperFirst(channel)),
      })}
      tabIndex={-1}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      className={cn(
        'relative cursor-crosshair touch-none select-none focus:outline-none',
        isOverPhoto
          ? 'h-full w-full'
          : 'h-52 w-full rounded bg-slate-900',
      )}
    >
      {!isOverPhoto && <HistogramShape className="absolute inset-x-0 bottom-0 h-3/5 w-full opacity-30" />}
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden className="absolute inset-0 h-full w-full overflow-visible">
        {/* A dark and a light line together show up on any photo without dimming it. */}
        {isOverPhoto && (
          <path d={`${gridPath}M0 0H100V100H0Z`} fill="none" stroke="rgb(19 22 19 / 0.22)" strokeWidth={2.5} vectorEffect="non-scaling-stroke" />
        )}
        <path
          d={isOverPhoto ? `${gridPath}M0 0H100V100H0Z` : gridPath}
          fill="none"
          stroke={isOverPhoto ? 'rgb(245 246 241 / 0.45)' : '#2a2f28'}
          vectorEffect="non-scaling-stroke"
        />
        <path d="M0 100L100 0" stroke={isOverPhoto ? 'rgb(19 22 19 / 0.6)' : '#6a7163'} strokeDasharray="3 5" vectorEffect="non-scaling-stroke" />
        <path d={path} fill="none" stroke="rgb(19 22 19 / 0.6)" strokeWidth={5} vectorEffect="non-scaling-stroke" />
        <path d={path} fill="none" stroke={LINE_COLORS[channel]} strokeWidth={2.25} vectorEffect="non-scaling-stroke" />
      </svg>
      {points.map(({ x, y }, index) => (
        <span
          // Points have no identity of their own; their order is what stays the same while dragging.
          key={index}
          role="slider"
          tabIndex={0}
          aria-label={t('Point {number} of {total}', { number: index + 1, total: points.length })}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(y * 100)}
          aria-valuetext={t('Brightness {before} becomes {after}', {
            before: Math.round(x * 100),
            after: Math.round(y * 100),
          })}
          onFocus={() => setSelected(index)}
          onKeyDown={(event) => handleKeyDown(event, index)}
          className={cn(
            'absolute -translate-x-1/2 -translate-y-1/2 cursor-grab rounded-full border-2 border-slate-950 focus:outline-none focus-visible:ring-2 focus-visible:ring-white',
            isOverPhoto ? 'h-6 w-6' : 'h-3.5 w-3.5',
            index === selected ? 'bg-amber-300' : 'bg-slate-50',
          )}
          style={{ left: `${x * 100}%`, top: `${(1 - y) * 100}%` }}
        />
      ))}
    </div>
  );
};

export default CurveEditor;
