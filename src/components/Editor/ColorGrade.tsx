import { useRef, type PointerEvent } from 'react';
import { usePageText, type Translate } from '@/i18n/usePageText';
import {
  GRADE_ZONES,
  type AdjustmentKey,
  type Adjustments,
  type GradeKey,
  type GradeZone,
  type SliderConfig,
} from '@/lib/editor/types';
import { cn } from '@/lib/utils';
import AdjustmentSlider from './AdjustmentSlider';

const ZONE_LABELS: Record<GradeZone, string> = {
  shadows: 'Shadows',
  midtones: 'Midtones',
  highlights: 'Highlights',
};
/** How bright each zone's own swatch is. */
const ZONE_LIGHTNESS: Record<GradeZone, number> = { shadows: 0.5, midtones: 0.66, highlights: 0.82 };
export const HUE_STOPS = Array.from({ length: 13 }, (_, index) => `oklch(0.7 0.13 ${index * 30})`).join();

const getSwatch = (adjustments: Adjustments, zone: GradeZone): string =>
  `oklch(${ZONE_LIGHTNESS[zone]} ${(adjustments[`${zone}TintStrength`] / 100) * 0.15} ${adjustments[`${zone}TintHue`]})`;

export const isGraded = (adjustments: Adjustments): boolean =>
  GRADE_ZONES.some((zone) => adjustments[`${zone}TintStrength`] !== 0);

export const getGradeSliders = (adjustments: Adjustments, zone: GradeZone): SliderConfig[] => [
  {
    key: `${zone}TintStrength`,
    label: 'Strength',
    min: 0,
    max: 100,
    step: 1,
    track: `linear-gradient(90deg, #8a9086, oklch(0.7 0.15 ${adjustments[`${zone}TintHue`]}))`,
  },
  { key: `${zone}TintHue`, label: 'Hue', min: 0, max: 360, step: 1, track: `linear-gradient(90deg, ${HUE_STOPS})` },
];

/** For example "Shadows hue", for screen readers. */
export const getGradeName = (zone: GradeZone, { label }: SliderConfig, t: Translate): string =>
  t('{color} {setting}', { color: t(ZONE_LABELS[zone]), setting: t(label).toLowerCase() });

interface GradeZonesProps {
  adjustments: Adjustments;
  zone: GradeZone;
  onZoneChange: (zone: GradeZone) => void;
}

export const GradeZones = ({ adjustments, zone, onZoneChange }: GradeZonesProps) => {
  const { t } = usePageText('editor');
  return (
    <div role="group" aria-label={t('Tones to tint')} className="flex gap-1">
      {GRADE_ZONES.map((item) => (
        <button
          key={item}
          type="button"
          aria-pressed={item === zone}
          onClick={() => onZoneChange(item)}
          className={cn(
            'flex h-9 items-center gap-1.5 rounded-md px-2 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500',
            item === zone
              ? 'bg-slate-200 text-slate-950 dark:bg-slate-700 dark:text-white'
              : 'text-slate-600 dark:text-slate-300',
          )}
        >
          <span aria-hidden className="h-3 w-3 rounded-full" style={{ background: getSwatch(adjustments, item) }} />
          {t(ZONE_LABELS[item])}
        </button>
      ))}
    </div>
  );
};

interface WheelProps extends GradeZonesProps {
  onChange: (values: Partial<Record<GradeKey, number>>) => void;
}

/** Drag away from the middle for more color. The sliders below do the same for keyboards and screen readers. */
const Wheel = ({ adjustments, zone, onZoneChange, onChange, item }: WheelProps & { item: GradeZone }) => {
  const { t } = usePageText('editor');
  const isDraggingRef = useRef(false);
  const hue = adjustments[`${item}TintHue`];
  const strength = adjustments[`${item}TintStrength`];
  const angle = (hue * Math.PI) / 180;

  const pick = (event: PointerEvent<HTMLDivElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - bounds.left) / bounds.width) * 2 - 1;
    const y = ((event.clientY - bounds.top) / bounds.height) * 2 - 1;
    const nextStrength = Math.round(Math.min(1, Math.hypot(x, y)) * 100);
    const degrees = Math.round((Math.atan2(y, x) * 180) / Math.PI);
    onChange({
      [`${item}TintStrength`]: nextStrength,
      // The very middle has no direction, so the color from before is kept.
      ...(nextStrength > 0 && { [`${item}TintHue`]: (degrees + 360) % 360 }),
    });
  };

  return (
    <div className="flex min-w-0 flex-1 flex-col items-center gap-1.5">
      <div
        aria-hidden
        data-grade-wheel={item}
        title={t('Drag to tint. Double-click to reset.')}
        onPointerDown={(event) => {
          if (event.button !== 0) {
            return;
          }
          event.currentTarget.setPointerCapture(event.pointerId);
          isDraggingRef.current = true;
          onZoneChange(item);
          pick(event);
        }}
        onPointerMove={(event) => {
          if (isDraggingRef.current) {
            pick(event);
          }
        }}
        onPointerUp={() => {
          isDraggingRef.current = false;
        }}
        onPointerCancel={() => {
          isDraggingRef.current = false;
        }}
        onDoubleClick={() => onChange({ [`${item}TintStrength`]: 0, [`${item}TintHue`]: 0 })}
        className={cn(
          'relative aspect-square w-full max-w-[5.25rem] cursor-crosshair touch-none rounded-full',
          item === zone &&
            'ring-2 ring-slate-900 ring-offset-2 ring-offset-white dark:ring-slate-50 dark:ring-offset-slate-950',
        )}
        style={{
          background: `radial-gradient(closest-side, oklch(0.7 0.01 130), oklch(0.7 0.01 130 / 0)), conic-gradient(from 90deg, ${HUE_STOPS})`,
        }}
      >
        <span
          className="pointer-events-none absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_3px_rgba(0,0,0,0.7)]"
          style={{
            left: `${50 + (Math.cos(angle) * strength) / 2}%`,
            top: `${50 + (Math.sin(angle) * strength) / 2}%`,
            background: getSwatch(adjustments, item),
          }}
        />
      </div>
      <button
        type="button"
        aria-pressed={item === zone}
        onClick={() => onZoneChange(item)}
        className={cn(
          'max-w-full truncate rounded px-1 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500',
          item === zone
            ? 'font-medium text-slate-950 dark:text-white'
            : 'text-slate-600 hover:text-slate-950 dark:text-slate-400 dark:hover:text-white',
        )}
      >
        {t(ZONE_LABELS[item])}
      </button>
    </div>
  );
};

interface ColorGradeProps extends WheelProps {
  onSliderChange: (key: AdjustmentKey, value: number) => void;
}

const ColorGrade = ({ onSliderChange, ...wheelProps }: ColorGradeProps) => {
  const { t } = usePageText('editor');
  const { adjustments, zone } = wheelProps;
  return (
    <section aria-label={t('Color grading')}>
      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">{t('Color grading')}</h3>
      <div className="mb-3 mt-3 flex gap-3">
        {GRADE_ZONES.map((item) => (
          <Wheel key={item} {...wheelProps} item={item} />
        ))}
      </div>
      {getGradeSliders(adjustments, zone).map((config) => (
        <AdjustmentSlider
          key={config.key}
          config={config}
          name={getGradeName(zone, config, t)}
          value={adjustments[config.key]}
          isDisabled={config.label === 'Hue' && adjustments[`${zone}TintStrength`] === 0}
          onChange={(value) => onSliderChange(config.key, value)}
        />
      ))}
    </section>
  );
};

export default ColorGrade;
