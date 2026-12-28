import { useMemo, useRef, useState, type PointerEvent } from 'react';
import { clamp, range } from 'lodash-es';
import { Drum, MapPin, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { cleanRamp, CLOSEST_POINTS, FASTEST_RAMP, findRamp, getRampPoints, getRampSpeed, makeRamp, RAMP_IDS, SLOWEST_RAMP, type RampId, type RampPart } from '@/lib/videoEditor/speedRamp';
import { getMediaTime, getSpan, getSpeed } from '@/lib/videoEditor/timeline';
import type { Clip, RampPoint } from '@/lib/videoEditor/types';
import { Chips, Slider } from './controls';

const RAMP_NAMES: Record<RampId, string> = { slowMiddle: 'Slow middle', fastMiddle: 'Fast middle', fastStart: 'Fast start', fastEnd: 'Fast end', waves: 'Waves' };
const [WIDTH, HEIGHT] = [200, 100];
const STEPS = 100;
/** Speeds with a line and a number of their own. */
const MARKED = [0.25, 0.5, 1, 2, 4];
/** A tap this close to a point, in pixels, takes it instead of making another one. */
const NEAR = 24;
/** Normal speed is easy to hit. */
const STICKY = 0.05;

const LOWEST = Math.log(SLOWEST_RAMP);
const HIGHEST = Math.log(FASTEST_RAMP);
const toHeight = (speed: number): number => (Math.log(speed) - LOWEST) / (HIGHEST - LOWEST);
const toSpeed = (height: number): number => {
  const speed = Math.exp(LOWEST + clamp(height, 0, 1) * (HIGHEST - LOWEST));
  return Math.abs(Math.log(speed)) < STICKY ? 1 : Math.round(speed * 100) / 100;
};

const getPart = (clip: Clip): RampPart => ({ offset: clip.offset, span: getSpan(clip) });

export type ChangeRamp = (ramp: RampPoint[] | null, part?: RampPart) => void;

interface RampChipsProps {
  clip: Clip;
  isRow?: boolean;
  /** People can also draw their own. */
  hasOwn?: boolean;
  onChange: ChangeRamp;
}

/** The ready-made ramps. */
export const RampChips = ({ clip, isRow, hasOwn, onChange }: RampChipsProps) => {
  const { t } = usePageText();
  const { ramp, isReversed } = clip;
  const value = ramp ? (findRamp(ramp, isReversed) ?? 'own') : null;
  const choose = (next: RampId | 'own' | null) => {
    const part = getPart(clip);
    if (next === 'own') {
      const speed = getSpeed(clip);
      onChange(ramp ?? [{ at: part.offset, speed }, { at: part.offset + part.span, speed }]);
      return;
    }
    onChange(next && makeRamp(next, part, isReversed));
  };
  return (
    <Chips<RampId | 'own' | null>
      isRow={isRow}
      label={t('Speed ramps')}
      items={[{ value: null, name: t('None') }, ...RAMP_IDS.map((id) => ({ value: id, name: t(RAMP_NAMES[id]) })), ...(hasOwn || value === 'own' ? [{ value: 'own' as const, name: t('Your own') }] : [])]}
      value={value}
      onChange={choose}
    />
  );
};

interface SpeedCurveProps {
  clip: Clip;
  ramp: RampPoint[];
  onChange: ChangeRamp;
  onDone: () => void;
  /** Where the red line is. */
  getTime: () => number;
  /** Missing when no beat is in this clip. */
  onBeat?: () => void;
}

/** How fast a clip is from its start to its end, with points to drag. */
const SpeedCurve = ({ clip, ramp, onChange, onDone, getTime, onBeat }: SpeedCurveProps) => {
  const { t } = usePageText();
  const boxRef = useRef<SVGSVGElement>(null);
  /** The part of the file stays the same while a point moves, although the clip gets longer or shorter. */
  const dragRef = useRef<{ index: number; part: RampPart } | null>(null);
  const [chosen, setChosen] = useState<number | null>(null);
  const { offset, span } = dragRef.current?.part ?? getPart(clip);
  const points = useMemo(() => getRampPoints(ramp, { offset, span }), [offset, ramp, span]);
  const { isReversed } = clip;
  const toPlace = (at: number) => (isReversed ? 1 - (at - offset) / span : (at - offset) / span);
  const path = useMemo(
    () =>
      range(STEPS + 1)
        .map((step) => {
          const place = step / STEPS;
          const speed = getRampSpeed(ramp, offset + span * (isReversed ? 1 - place : place));
          return `${step === 0 ? 'M' : 'L'}${place * WIDTH} ${(1 - toHeight(speed)) * HEIGHT}`;
        })
        .join(''),
    [isReversed, offset, ramp, span],
  );

  const save = (next: RampPoint[]) => onChange(cleanRamp(next), { offset, span });
  const setSpeedOf = (index: number, speed: number) => save(points.map((point, other) => (other === index ? { ...point, speed } : point)));
  const add = (point: RampPoint): number => {
    const next = cleanRamp([...points, point]);
    save(next);
    const index = next.findIndex(({ at }) => at === Math.round(point.at));
    setChosen(index);
    return index;
  };
  const remove = (index: number) => {
    if (index > 0 && index < points.length - 1) {
      save(points.filter((_, other) => other !== index));
      setChosen(null);
      onDone();
    }
  };

  const locate = ({ clientX, clientY }: { clientX: number; clientY: number }): RampPoint => {
    const box = boxRef.current!.getBoundingClientRect();
    const place = clamp((clientX - box.x) / box.width, 0, 1);
    return { at: offset + span * (isReversed ? 1 - place : place), speed: toSpeed(1 - (clientY - box.y) / box.height) };
  };
  const findNear = ({ clientX, clientY }: { clientX: number; clientY: number }): number => {
    const box = boxRef.current!.getBoundingClientRect();
    const distances = points.map(({ at, speed }) => Math.hypot(box.x + toPlace(at) * box.width - clientX, box.y + (1 - toHeight(speed)) * box.height - clientY));
    const nearest = distances.indexOf(Math.min(...distances));
    return distances[nearest] < NEAR ? nearest : -1;
  };
  const press = (event: PointerEvent<SVGSVGElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    const near = findNear(event);
    const place = locate(event);
    const isAtEdge = place.at < offset + CLOSEST_POINTS || place.at > offset + span - CLOSEST_POINTS;
    if (near < 0 && isAtEdge) {
      return;
    }
    const index = near < 0 ? add(place) : near;
    setChosen(index);
    dragRef.current = { index, part: { offset, span } };
  };
  const move = (event: PointerEvent<SVGSVGElement>) => {
    if (!dragRef.current) {
      return;
    }
    const { index } = dragRef.current;
    const { at, speed } = locate(event);
    const isEdge = index === 0 || index === points.length - 1;
    const kept = isEdge ? points[index].at : clamp(at, points[index - 1].at + CLOSEST_POINTS, Math.max(points[index - 1].at + CLOSEST_POINTS, points[index + 1].at - CLOSEST_POINTS));
    save(points.map((point, other) => (other === index ? { at: kept, speed } : point)));
  };
  const release = () => {
    if (dragRef.current) {
      dragRef.current = null;
      onDone();
    }
  };

  const point = chosen === null ? undefined : points[chosen];
  const isInside = chosen !== null && chosen > 0 && chosen < points.length - 1;
  const addHere = () => {
    const at = getMediaTime(clip, clamp(getTime(), clip.start, clip.start + clip.duration - 1));
    const near = points.findIndex((other) => Math.abs(other.at - at) <= CLOSEST_POINTS);
    if (near >= 0) {
      setChosen(near);
      return;
    }
    add({ at, speed: getRampSpeed(ramp, at) });
    onDone();
  };

  return (
    // Holding a point with a finger would select the words around it
    <div className="select-none space-y-2.5 [-webkit-touch-callout:none]">
      <svg
        ref={boxRef}
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label={t('Speed from the start of the clip to its end')}
        onPointerDown={press}
        onPointerMove={move}
        onPointerUp={release}
        onPointerCancel={release}
        onDoubleClick={(event) => remove(findNear(event))}
        className="aspect-[2/1] w-full cursor-crosshair [[data-sideways]_&]:w-3/4 touch-none overflow-visible rounded border border-slate-300 bg-slate-50 dark:border-slate-700 dark:bg-slate-900"
      >
        {MARKED.map((speed) => {
          const y = (1 - toHeight(speed)) * HEIGHT;
          return (
            <g key={speed}>
              <path d={`M0 ${y}H${WIDTH}`} className={speed === 1 ? 'stroke-slate-500' : 'stroke-slate-300 dark:stroke-slate-700'} strokeWidth={0.5} />
              <text x={2.5} y={y - 1.5} className="select-none fill-slate-600 text-[9px] tabular-nums dark:fill-slate-400">
                {speed}x
              </text>
            </g>
          );
        })}
        <path d={path} className="stroke-sky-600 dark:stroke-sky-400" strokeWidth={1.6} fill="none" />
        {points.map(({ at, speed }, index) => (
          <circle key={index} cx={toPlace(at) * WIDTH} cy={(1 - toHeight(speed)) * HEIGHT} r={index === chosen ? 4 : 3} className={index === chosen ? 'fill-amber-400 stroke-slate-950' : 'fill-white stroke-slate-950'} strokeWidth={0.9} />
        ))}
      </svg>
      {point && chosen !== null ? (
        <Slider label={t('Speed at this point')} value={point.speed} min={SLOWEST_RAMP} max={FASTEST_RAMP} step={0.05} usual={1} format={(value) => `${value.toFixed(2)}x`} onChange={(speed) => setSpeedOf(chosen, speed)} onDone={onDone} />
      ) : (
        <p className="text-xs text-slate-600 dark:text-slate-400">{t('Drag a point up to go faster and down to go slower. Tap the line to add one.')}</p>
      )}
      <div className="flex flex-wrap gap-1.5">
        <Button variant="secondary-cta" className="h-9 px-3" onClick={addHere}>
          <MapPin />
          {t('Point at the red line')}
        </Button>
        {isInside && (
          <Button variant="secondary-cta" className="h-9 px-3" onClick={() => remove(chosen)}>
            <Trash2 />
            {t('Remove the point')}
          </Button>
        )}
        {onBeat && (
          <Button
            variant="secondary-cta"
            className="h-9 px-3"
            onClick={() => {
              setChosen(null);
              onBeat();
            }}
          >
            <Drum />
            {t('Match to the beat')}
          </Button>
        )}
      </div>
    </div>
  );
};

export default SpeedCurve;
