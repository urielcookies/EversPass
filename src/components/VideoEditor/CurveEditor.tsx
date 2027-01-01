import { useMemo, useRef, useState, type PointerEvent } from 'react';
import { clamp, range } from 'lodash-es';
import { RotateCcw } from 'lucide-react';
import { usePageText } from '@/i18n/usePageText';
import { readCurve, STRAIGHT } from '@/lib/videoEditor/grade';
import { CURVES, type Curves } from '@/lib/videoEditor/types';
import { Chips } from './controls';

interface CurveEditorProps {
  curves: Curves | undefined;
  onChange: (curves: Curves | undefined) => void;
  onDone: () => void;
  /** Less tall, where more shows around it. */
  isWide?: boolean;
}

type Point = readonly [number, number];
type CurveName = (typeof CURVES)[number];

const NAMES: Record<CurveName, string> = { all: 'All', red: 'Red', green: 'Green', blue: 'Blue' };
const LINE_CLASSES: Record<CurveName, string> = { all: 'stroke-slate-900 dark:stroke-white', red: 'stroke-red-500', green: 'stroke-green-500', blue: 'stroke-blue-500' };
const SIZE = 100;
const WIDE = 150;
const STEPS = 64;
/** A tap this close to a point takes it instead of making another one. */
const NEAR = 0.07;
const GAP = 0.02;

const isStraight = (points: readonly Point[] | undefined): boolean => !points || points.every(([x, y]) => Math.abs(x - y) < 0.004);

/** Makes chosen parts brighter or darker. A tap adds a point, and a double tap takes it away. */
const CurveEditor = ({ curves = {}, onChange, onDone, isWide }: CurveEditorProps) => {
  const width = isWide ? WIDE : SIZE;
  const { t } = usePageText();
  const [name, setName] = useState<CurveName>('all');
  const boxRef = useRef<SVGSVGElement>(null);
  const draggedRef = useRef<number | null>(null);
  const points: readonly Point[] = curves[name] ?? STRAIGHT;
  const path = useMemo(() => {
    const read = readCurve(points);
    return range(STEPS + 1)
      .map((step) => `${step === 0 ? 'M' : 'L'}${(step / STEPS) * width} ${(1 - read(step / STEPS)) * SIZE}`)
      .join('');
  }, [points, width]);

  const save = (next: Point[]) => {
    const changed = { ...curves, [name]: isStraight(next) && next.length === 2 ? undefined : next };
    onChange(CURVES.some((item) => changed[item]) ? changed : undefined);
  };
  const locate = (event: { clientX: number; clientY: number }): Point => {
    const box = boxRef.current!.getBoundingClientRect();
    return [clamp((event.clientX - box.x) / box.width, 0, 1), clamp(1 - (event.clientY - box.y) / box.height, 0, 1)];
  };
  const findNear = ([x, y]: Point) => points.findIndex((point) => Math.hypot(point[0] - x, point[1] - y) < NEAR);

  const press = (event: PointerEvent<SVGSVGElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    const place = locate(event);
    const near = findNear(place);
    if (near >= 0) {
      draggedRef.current = near;
      return;
    }
    const next = [...points, place].sort((a, b) => a[0] - b[0]);
    draggedRef.current = next.indexOf(place);
    save(next);
  };
  const move = (event: PointerEvent<SVGSVGElement>) => {
    const index = draggedRef.current;
    if (index === null) {
      return;
    }
    const [x, y] = locate(event);
    const [low, high] = [index === 0 ? 0 : points[index - 1][0] + GAP, index === points.length - 1 ? 1 : points[index + 1][0] - GAP];
    save(points.map((point, other) => (other === index ? [clamp(x, low, Math.max(low, high)), y] : point)));
  };

  const straighten = () => {
    save([...STRAIGHT]);
    onDone();
  };

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-1.5">
        <Chips<CurveName> label={t('Curves')} items={CURVES.map((value) => ({ value, name: t(NAMES[value]) }))} value={name} onChange={setName} />
        {isWide && (
          <button
            type="button"
            disabled={!curves[name]}
            onClick={straighten}
            aria-label={t('Make it straight again')}
            title={t('Make it straight again')}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md hover:bg-slate-100 disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500 dark:hover:bg-slate-800"
          >
            <RotateCcw className="h-4 w-4" aria-hidden />
          </button>
        )}
      </div>
      <svg
        ref={boxRef}
        viewBox={`0 0 ${width} ${SIZE}`}
        role="img"
        aria-label={t('Curve from dark to bright')}
        onPointerDown={press}
        onPointerMove={move}
        onPointerUp={() => {
          draggedRef.current = null;
          onDone();
        }}
        onDoubleClick={(event) => {
          const near = findNear(locate(event));
          if (near > 0 && near < points.length - 1) {
            save(points.filter((_, index) => index !== near));
            onDone();
          }
        }}
        style={{ aspectRatio: width / SIZE }}
        className="w-full cursor-crosshair touch-none overflow-visible rounded border border-slate-300 bg-slate-50 dark:border-slate-700 dark:bg-slate-900"
      >
        <path d={`M${width / 4} 0V100M${width / 2} 0V100M${width * 0.75} 0V100M0 25H${width}M0 50H${width}M0 75H${width}M0 100L${width} 0`} className="stroke-slate-300 dark:stroke-slate-700" strokeWidth={0.5} fill="none" />
        <path d={path} className={LINE_CLASSES[name]} strokeWidth={1.4} fill="none" />
        {points.map(([x, y], index) => (
          <circle key={index} cx={x * width} cy={(1 - y) * SIZE} r={2.4} className="fill-white stroke-slate-950" strokeWidth={0.9} />
        ))}
      </svg>
      {!isWide && (
        <button type="button" disabled={!curves[name]} onClick={straighten} className="h-9 text-sm font-semibold text-sky-700 disabled:opacity-40 dark:text-sky-300">
          {t('Make it straight again')}
        </button>
      )}
    </div>
  );
};

export default CurveEditor;
